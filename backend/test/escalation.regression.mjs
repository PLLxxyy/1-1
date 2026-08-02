/**
 * 超期升级联动 - 回归测试（HTTP 长链路）
 *
 * 覆盖：
 *  1) 检查未通过项 → 隐患 → 超期升级 → 关联事件 的字段一致性（等级/工地-区域/期限/时间线/事件编号两侧一致）
 *  2) 升级事件标题接近字段上限时不得导致创建失败（含超长隐患标题）
 *  3) 重复触发同一隐患不生成第二个事件（整体唯一）
 *  4) 并发触发同一隐患不生成第二个事件（整体唯一）
 *  5) 单条隐患升级失败不影响其它隐患升级
 *  6) 无残留升级标记：未达升级条件的隐患不应被标记 escalated
 *
 * 运行（本实例默认后端端口 BACKEND_PORT=19202）：
 *   node test/escalation.regression.mjs
 * 或显式覆盖：
 *   BASE_URL=http://127.0.0.1:19202 node test/escalation.regression.mjs
 *   BACKEND_PORT=19202 node test/escalation.regression.mjs
 */

// 默认对齐本实例 .env 的 BACKEND_PORT=19202；支持 BASE_URL / BACKEND_PORT 覆盖
const BASE =
  process.env.BASE_URL || `http://127.0.0.1:${process.env.BACKEND_PORT || 19202}`;
const ROLE = 'SafetyManager';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log(`  \u2713 ${name}`);
  } else {
    failed += 1;
    failures.push(name + (detail ? ` -> ${detail}` : ''));
    console.log(`  \u2717 ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-user-role': ROLE },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

// 造一个超期隐患：新建检查计划 -> 执行(未通过) -> 指派设定过期期限
async function makeOverdueHazard({ inspectionName, area, itemName, severity, overdueDays }) {
  const create = await api('POST', '/api/inspections', {
    name: inspectionName,
    type: 'Routine',
    area,
    inspectionDate: daysAgo(overdueDays + 5),
    inspectorId: 3,
    items: [],
  });
  const inspectionId = create.body.data.id;

  await api('PATCH', `/api/inspections/${inspectionId}/execute`, {
    items: [{ name: itemName, passed: false, remark: '未通过', photoUrls: [] }],
  });

  const list = await api('GET', '/api/hazards');
  const hazard = list.body.data.find(
    (h) => h.inspectionId === inspectionId && h.inspectionItemName === itemName,
  );

  // 指派并设定已过期的整改期限（同时把等级设为目标等级）
  await api('PATCH', `/api/hazards/${hazard.id}/assign`, {
    assigneeId: 4,
    deadline: daysAgo(overdueDays),
    severity,
  });

  const refreshed = await api('GET', `/api/hazards/${hazard.id}`);
  return { inspectionId, hazard: refreshed.body.data };
}

async function main() {
  console.log(`\n== 超期升级联动回归测试 @ ${BASE} ==\n`);

  // -------- 场景 A：长链路一致性 + 正常升级 --------
  console.log('[A] 长链路一致性：检查→隐患→超期升级→关联事件');
  const a = await makeOverdueHazard({
    inspectionName: '回归-脚手架专项检查',
    area: '主体结构 5-7 层',
    itemName: '连墙件间距',
    severity: 'Major',
    overdueDays: 4,
  });
  check('隐患初始未升级', a.hazard.escalated === false, `escalated=${a.hazard.escalated}`);
  check('隐患超期天数>=3', a.hazard.overdueDays >= 3, `overdueDays=${a.hazard.overdueDays}`);

  const trigA = await api('POST', '/api/hazards/escalate-overdue');
  const escA = trigA.body.data.escalated.find((e) => e.hazardId === a.hazard.id);
  check('隐患被升级', Boolean(escA), JSON.stringify(trigA.body.data));

  const hazA = (await api('GET', `/api/hazards/${a.hazard.id}`)).body.data;
  const incA = (await api('GET', `/api/incidents/${escA.incidentId}`)).body.data;

  check('事件编号两侧一致', hazA.escalatedIncidentId === incA.id, `${hazA.escalatedIncidentId} vs ${incA.id}`);
  check('等级一致(隐患↔事件)', hazA.severity === incA.severity, `${hazA.severity} vs ${incA.severity}`);
  check('工地填未登记', incA.site === '未登记', `site=${incA.site}`);
  check('区域沿用来源检查', incA.area === '主体结构 5-7 层', `area=${incA.area}`);
  check('事件期限沿用隐患期限', incA.correctiveDeadline === hazA.deadline, `${incA.correctiveDeadline} vs ${hazA.deadline}`);
  check('事件状态=已上报', incA.status === 'Reported', `status=${incA.status}`);
  check('事件发生时间存在', Boolean(incA.occurredAt), `occurredAt=${incA.occurredAt}`);
  check(
    '事件时间线记来源隐患',
    (incA.timeline || []).some((t) => t.label.includes(`由隐患 #${hazA.id}`)),
    JSON.stringify(incA.timeline),
  );
  check(
    '隐患时间线记升级+事件编号',
    (hazA.timeline || []).some((t) => t.label.includes(`已升级为安全事件 #${incA.id}`)),
    JSON.stringify(hazA.timeline),
  );
  check('升级后隐患状态不变(仍为整改中)', hazA.status === 'Rectifying', `status=${hazA.status}`);

  // -------- 场景 B：超长标题不导致升级失败 --------
  console.log('\n[B] 超长隐患标题：升级事件标题超列上限时应截断而非失败');
  // 隐患标题 = area - itemName（列上限 200）；itemName 列上限 160。
  // 取 itemName≈150 使 hazard.title≈156(合法)，而升级标题(前缀7+156≈163)>160，触发截断逻辑。
  const longItem = '超长检查项'.repeat(30); // 150 字符，合法且能撑爆升级事件标题(160)
  const b = await makeOverdueHazard({
    inspectionName: '回归-超长标题检查',
    area: '区域X',
    itemName: longItem,
    severity: 'Moderate',
    overdueDays: 5,
  });
  check('超长标题隐患创建成功', Boolean(b.hazard && b.hazard.id), JSON.stringify(b.hazard));
  const trigB = await api('POST', '/api/hazards/escalate-overdue');
  const escB = trigB.body.data.escalated.find((e) => e.hazardId === b.hazard.id);
  check('超长标题隐患升级成功', Boolean(escB), JSON.stringify(trigB.body.data));
  if (escB) {
    const incB = (await api('GET', `/api/incidents/${escB.incidentId}`)).body.data;
    check('升级事件标题<=160', incB.title.length <= 160, `len=${incB.title.length}`);
    check('升级事件标题保留前缀', incB.title.startsWith('隐患超期升级：'), `title=${incB.title.slice(0, 20)}...`);
    const hazB = (await api('GET', `/api/hazards/${b.hazard.id}`)).body.data;
    check('超长标题隐患已标记升级', hazB.escalated === true && hazB.escalatedIncidentId === incB.id);
  }

  // -------- 场景 C：重复触发不产生第二个事件 --------
  console.log('\n[C] 重复触发：同一隐患不生成第二个事件');
  const c = await makeOverdueHazard({
    inspectionName: '回归-重复触发检查',
    area: '区域C',
    itemName: '重复触发项',
    severity: 'Minor',
    overdueDays: 6,
  });
  const trigC1 = await api('POST', '/api/hazards/escalate-overdue');
  const escC1 = trigC1.body.data.escalated.find((e) => e.hazardId === c.hazard.id);
  check('首次触发升级成功', Boolean(escC1));
  const trigC2 = await api('POST', '/api/hazards/escalate-overdue');
  const escC2 = trigC2.body.data.escalated.find((e) => e.hazardId === c.hazard.id);
  check('二次触发同隐患不再升级', !escC2, JSON.stringify(trigC2.body.data));
  // 校验该隐患仅关联一个事件
  const incidentsForC = (await api('GET', '/api/incidents')).body.data.items.filter((i) =>
    i.description && i.description.includes(`隐患 #${c.hazard.id} `),
  );
  check('该隐患仅生成一个关联事件', incidentsForC.length === 1, `count=${incidentsForC.length}`);

  // -------- 场景 D：并发触发不产生第二个事件 --------
  console.log('\n[D] 并发触发：同一隐患不生成第二个事件（整体唯一）');
  const d = await makeOverdueHazard({
    inspectionName: '回归-并发触发检查',
    area: '区域D',
    itemName: '并发触发项',
    severity: 'Moderate',
    overdueDays: 7,
  });
  const before = (await api('GET', '/api/incidents')).body.data.total;
  // 并发发起多次触发
  const results = await Promise.all(
    Array.from({ length: 5 }, () => api('POST', '/api/hazards/escalate-overdue')),
  );
  const escCountForD = results.reduce(
    (acc, r) => acc + (r.body.data.escalated || []).filter((e) => e.hazardId === d.hazard.id).length,
    0,
  );
  check('并发触发中该隐患仅被升级一次', escCountForD === 1, `escCountForD=${escCountForD}`);
  const incidentsForD = (await api('GET', '/api/incidents')).body.data.items.filter((i) =>
    i.description && i.description.includes(`隐患 #${d.hazard.id} `),
  );
  check('并发后该隐患仅一个关联事件', incidentsForD.length === 1, `count=${incidentsForD.length}`);
  const hazD = (await api('GET', `/api/hazards/${d.hazard.id}`)).body.data;
  check('并发后隐患升级标记一致', hazD.escalated === true && incidentsForD[0] && hazD.escalatedIncidentId === incidentsForD[0].id);

  // -------- 场景 E：无残留升级标记 --------
  console.log('\n[E] 无残留升级标记：未达条件的隐患不应被标记');
  const e = await makeOverdueHazard({
    inspectionName: '回归-未超期检查',
    area: '区域E',
    itemName: '未超期项',
    severity: 'Minor',
    overdueDays: -3, // 期限在未来，未超期
  });
  await api('POST', '/api/hazards/escalate-overdue');
  const hazE = (await api('GET', `/api/hazards/${e.hazard.id}`)).body.data;
  check('未超期隐患未被升级', hazE.escalated === false, `escalated=${hazE.escalated}`);
  check('未超期隐患无关联事件编号', hazE.escalatedIncidentId === null, `incId=${hazE.escalatedIncidentId}`);

  // -------- 场景 F：单条失败不影响其它隐患 --------
  console.log('\n[F] 单条失败隔离：全库触发后所有到期隐患均被处理，无遗漏');
  const allHazards = (await api('GET', '/api/hazards')).body.data;
  await api('POST', '/api/hazards/escalate-overdue');
  const afterHazards = (await api('GET', '/api/hazards')).body.data;
  const dueNotEscalated = afterHazards.filter((h) => h.overdueDays >= 3 && !h.escalated);
  check('触发后无到期(>=3天)却未升级的隐患', dueNotEscalated.length === 0, `remain=${dueNotEscalated.map((h) => h.id).join(',')}`);
  const escalatedConsistent = afterHazards
    .filter((h) => h.escalated)
    .every((h) => Number.isInteger(h.escalatedIncidentId) && Boolean(h.escalatedAt));
  check('所有已升级隐患均有事件编号与升级时间', escalatedConsistent);

  // -------- 汇总 --------
  console.log(`\n== 结果：通过 ${passed} / 失败 ${failed} ==`);
  if (failed > 0) {
    console.log('失败用例：');
    failures.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('全部通过 ✅');
}

main().catch((err) => {
  console.error('测试运行异常：', err);
  process.exit(1);
});
