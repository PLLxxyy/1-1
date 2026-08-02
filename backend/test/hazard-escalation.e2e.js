/**
 * 超期隐患升级联动 — 端到端回归测试（本实例配置下可直接运行）
 *
 * 运行方式：
 *   cd backend && npm run test:e2e
 *
 * 执行流程：
 *   1. 拉起 MySQL（docker compose db，已在运行则跳过；无 docker 时要求 127.0.0.1:23306 可达）
 *   2. root 重置独立测试库 safety_platform_e2e 并授权 safety_user（不污染开发库）
 *   3. 构建并以测试库启动后端（端口 19209）
 *   4. 执行 T1-T6 断言，输出逐项结果与失败清单，按结果退出（0=全过，1=有失败）
 *
 * 覆盖范围：
 *   T1 检查未通过项→隐患→超期升级→关联事件：等级/工地/区域/期限/时间线/事件编号两侧一致
 *   T2 超长标题（检查项 160 字）截断至 150，不得导致事件创建失败
 *   T3 重复触发：同一隐患只生成一个事件
 *   T4 并发触发：6 并发请求同一隐患只生成一个事件
 *   T5 单条失败（CHECK 约束注入）不影响其它隐患，失败方无残留、恢复后可再升级
 *   T6 未达条件（超期<3天 / 已关闭）不升级、无残留升级标记；全局一一对应无孤儿
 */
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const BACKEND_DIR = path.resolve(__dirname, '..');
const CFG = {
  db: { host: '127.0.0.1', port: 23306, user: 'safety_user', password: 'safety_password' },
  root: { host: '127.0.0.1', port: 23306, user: 'root', password: 'safety_root_password' },
  dbName: 'safety_platform_e2e',
  port: 19209,
};
const BASE = `http://127.0.0.1:${CFG.port}`;

const fmt = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => fmt(new Date());
const plusDays = (n) => fmt(new Date(Date.now() + n * 86400000));

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, pass: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}${detail ? ` | ${detail}` : ''}`);
}

async function api(method, p, { role, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(role ? { 'x-user-role': role } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, raw: json };
}

let admin;
const sql = async (q) => {
  const [rows] = await admin.query(q);
  return rows;
};
const sqlOne = async (q) => Object.values((await sql(q))[0] ?? {})[0];

const hazardByItem = async (itemName) => {
  const { data } = await api('GET', '/api/hazards?pageSize=100');
  return data.items.find((item) => item.itemName === itemName);
};

async function createFailedInspection(name, area, itemNames) {
  await api('POST', '/api/inspections', {
    role: 'Inspector',
    body: { name, type: 'Routine', area, inspectionDate: today(), inspectorId: 3, items: [] },
  });
  const { data: inspections } = await api('GET', '/api/inspections');
  const inspection = inspections.find((item) => item.name === name);
  await api('PATCH', `/api/inspections/${inspection.id}/execute`, {
    role: 'Inspector',
    body: { items: itemNames.map((n) => ({ name: n, passed: false, remark: 'e2e', photoUrls: [] })) },
  });
  return inspection;
}

async function main() {
  console.log('== 准备环境 ==');
  try {
    execSync('docker compose -f ../docker-compose.yml up -d db', {
      cwd: BACKEND_DIR,
      stdio: 'pipe',
      env: { ...process.env, PATH: `${process.env.HOME}/.orbstack/bin:${process.env.PATH}` },
    });
  } catch {
    console.log('docker compose 不可用，假定 MySQL 已在 127.0.0.1:23306 运行');
  }

  // 等待 MySQL 可用并重置独立测试库
  let connected = false;
  for (let i = 0; i < 30 && !connected; i += 1) {
    try {
      admin = await mysql.createConnection(CFG.root);
      connected = true;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (!connected) throw new Error('无法连接 MySQL（127.0.0.1:23306）');
  await admin.query(`DROP DATABASE IF EXISTS ${CFG.dbName}`);
  await admin.query(`CREATE DATABASE ${CFG.dbName} CHARACTER SET utf8mb4`);
  await admin.query(`GRANT ALL PRIVILEGES ON ${CFG.dbName}.* TO 'safety_user'@'%'`);
  await admin.query('FLUSH PRIVILEGES');
  console.log(`测试库 ${CFG.dbName} 已重置`);

  if (!fs.existsSync(path.join(BACKEND_DIR, 'dist/main.js'))) {
    console.log('构建后端...');
    execSync('npm run build', { cwd: BACKEND_DIR, stdio: 'inherit' });
  }

  const backend = spawn(process.execPath, ['dist/main.js'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      DB_HOST: String(CFG.db.host),
      DB_PORT: String(CFG.db.port),
      DB_USER: CFG.db.user,
      DB_PASSWORD: CFG.db.password,
      DB_NAME: CFG.dbName,
      PORT: String(CFG.port),
    },
    stdio: 'pipe',
  });
  process.on('exit', () => backend.kill('SIGTERM'));

  let healthy = false;
  for (let i = 0; i < 60 && !healthy; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      healthy = res.ok;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!healthy) throw new Error('后端启动超时');
  console.log(`后端已启动（${BASE}）\n`);

  try {
    // ---------- T1 全链路字段一致性 ----------
    console.log('== T1 检查→隐患→超期升级→事件 两侧一致 ==');
    await createFailedInspection('E2E-临电专项检查', 'E2 加工区', ['漏保失效']);
    let hazard = await hazardByItem('漏保失效');
    check('T1.1 未通过项自动生成隐患', Boolean(hazard));
    check('T1.2 初始状态=待指派', hazard.status === 'PendingAssign');
    check('T1.3 期限口径=7个自然日', hazard.deadlineDays === 7 && hazard.deadline === plusDays(7), hazard.deadline);
    check('T1.4 来源检查记录正确', hazard.inspectionName === 'E2E-临电专项检查');
    check('T1.5 初始无升级标记', hazard.escalatedIncidentId === null);

    await admin.query(`UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 3 DAY WHERE id = ${hazard.id}`);
    const esc1 = await api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' });
    check('T1.6 触发升级返回成功', esc1.data.items.some((item) => item.id === hazard.id));

    hazard = (await api('GET', `/api/hazards/${hazard.id}`)).data;
    const iid = hazard.escalatedIncidentId;
    check('T1.7 隐患记录事件编号', Number.isInteger(iid));
    const incident = (await api('GET', `/api/incidents/${iid}`)).data;
    check('T1.8 事件编号两侧一致', incident.id === iid);
    check('T1.9 等级沿用隐患', incident.severity === hazard.level, hazard.level);
    check('T1.10 工地=未登记', incident.site === '未登记');
    check('T1.11 区域沿用来源检查', incident.area === 'E2 加工区', incident.area);
    check('T1.12 期限两侧一致', incident.correctiveDeadline === hazard.deadline, hazard.deadline);
    check('T1.13 事件状态=已上报', incident.status === 'Reported');
    check('T1.14 发生时间=触发时间', Math.abs(Date.now() - new Date(incident.occurredAt).getTime()) < 10 * 60 * 1000, incident.occurredAt);
    check('T1.15 事件时间线记来源隐患', incident.timeline.some((t) => t.label.includes(`隐患 #${hazard.id}`)));
    check('T1.16 隐患时间线记事件编号', hazard.timeline.some((t) => t.label.includes(`事件 #${iid}`)));

    // ---------- T2 超长标题 ----------
    console.log('\n== T2 超长标题不导致创建失败 ==');
    const longName = '临边防护栏杆缺失需立即整改'.repeat(12) + '甲乙丙丁'; // 160 字
    await createFailedInspection('E2E-长标题检查', '长标题区', [longName]);
    const longHazard = await hazardByItem(longName);
    await admin.query(`UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 3 DAY WHERE id = ${longHazard.id}`);
    const esc2 = await api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' });
    check('T2.1 超长检查项升级成功', esc2.data.items.some((item) => item.id === longHazard.id) && esc2.data.failed.length === 0);
    const longIncident = (await api('GET', `/api/incidents/${(await hazardByItem(longName)).escalatedIncidentId}`)).data;
    check('T2.2 标题截断至 150 字', [...longIncident.title].length === 150, `实际 ${[...longIncident.title].length}`);

    // ---------- T3 重复触发 ----------
    console.log('\n== T3 重复触发同一隐患只生成一个事件 ==');
    await createFailedInspection('E2E-重复触发检查', '重复区', ['重复触发项']);
    const dupHazard = await hazardByItem('重复触发项');
    await admin.query(`UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 4 DAY WHERE id = ${dupHazard.id}`);
    const counts = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' });
      counts.push(r.data.escalated);
    }
    check('T3.1 三次触发仅首次升级', counts.join(',') === '1,0,0', counts.join(','));
    const dupIncidents = await sqlOne(
      `SELECT COUNT(*) FROM ${CFG.dbName}.safety_incident WHERE title = '隐患升级：重复触发项'`,
    );
    check('T3.2 关联事件仅一条', Number(dupIncidents) === 1, `实际 ${dupIncidents}`);

    // ---------- T4 并发触发 ----------
    console.log('\n== T4 并发触发同一隐患只生成一个事件 ==');
    await createFailedInspection('E2E-并发触发检查', '并发区', ['并发触发项']);
    const conHazard = await hazardByItem('并发触发项');
    await admin.query(`UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 4 DAY WHERE id = ${conHazard.id}`);
    const concurrent = await Promise.all(
      Array.from({ length: 6 }, () => api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' })),
    );
    const sum = concurrent.reduce((acc, r) => acc + r.data.escalated, 0);
    check('T4.1 6 并发合计仅升级 1 次', sum === 1, `合计 ${sum}`);
    const conIncidents = await sqlOne(
      `SELECT COUNT(*) FROM ${CFG.dbName}.safety_incident WHERE title = '隐患升级：并发触发项'`,
    );
    check('T4.2 关联事件仅一条', Number(conIncidents) === 1, `实际 ${conIncidents}`);
    const conFresh = (await api('GET', `/api/hazards/${conHazard.id}`)).data;
    check(
      'T4.3 隐患时间线仅一条升级记录',
      conFresh.timeline.filter((t) => t.label.includes('升级')).length === 1,
    );

    // ---------- T5 单条失败隔离 ----------
    console.log('\n== T5 单条失败不影响其它隐患 ==');
    await createFailedInspection('E2E-隔离检查', '隔离区', ['隔离甲', '隔离乙']);
    const hA = await hazardByItem('隔离甲');
    const hB = await hazardByItem('隔离乙');
    await admin.query(
      `UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 4 DAY, level = CASE id WHEN ${hA.id} THEN 'Fatal' ELSE 'Minor' END WHERE id IN (${hA.id}, ${hB.id})`,
    );
    await admin.query(`ALTER TABLE ${CFG.dbName}.safety_incident ADD CONSTRAINT chk_e2e_no_fatal CHECK (severity != 'Fatal')`);
    const esc5 = await api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' });
    check('T5.1 失败方进入 failed 清单', esc5.data.failed.some((f) => f.id === hA.id));
    check('T5.2 其它隐患正常升级', esc5.data.items.some((item) => item.id === hB.id));
    const hAAfter = (await api('GET', `/api/hazards/${hA.id}`)).data;
    check(
      'T5.3 失败方无残留(标记/状态/时间线不变)',
      hAAfter.escalatedIncidentId === null && hAAfter.status === 'PendingAssign' && hAAfter.timeline.length === 1,
    );
    await admin.query(`ALTER TABLE ${CFG.dbName}.safety_incident DROP CHECK chk_e2e_no_fatal`);
    const esc5b = await api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' });
    check('T5.4 故障解除后可重新升级', esc5b.data.items.some((item) => item.id === hA.id) && esc5b.data.failed.length === 0);

    // ---------- T6 未达条件与全局残留 ----------
    console.log('\n== T6 未达条件不升级、无残留升级标记 ==');
    await createFailedInspection('E2E-未达检查', '未达区', ['超期两天项', '已关闭项']);
    const h2d = await hazardByItem('超期两天项');
    const hClosed = await hazardByItem('已关闭项');
    await admin.query(`UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 2 DAY WHERE id = ${h2d.id}`);
    await api('PATCH', `/api/hazards/${hClosed.id}/assign`, { role: 'Inspector', body: { assigneeId: 4 } });
    await api('PATCH', `/api/hazards/${hClosed.id}/rectify`, { role: 'Inspector', body: { note: '已整改' } });
    await api('PATCH', `/api/hazards/${hClosed.id}/review`, { role: 'Admin', body: { approved: true } });
    await admin.query(`UPDATE ${CFG.dbName}.safety_hazard SET deadline = CURDATE() - INTERVAL 5 DAY WHERE id = ${hClosed.id}`);
    const esc6 = await api('POST', '/api/hazards/escalate-overdue', { role: 'SafetyManager' });
    check('T6.1 超期2天不升级', !esc6.data.items.some((item) => item.id === h2d.id));
    check('T6.2 已关闭超期不升级', !esc6.data.items.some((item) => item.id === hClosed.id));
    check(
      'T6.3 两者均无升级标记',
      (await hazardByItem('超期两天项')).escalatedIncidentId === null &&
        (await hazardByItem('已关闭项')).escalatedIncidentId === null,
    );
    const sentinel = await sqlOne(`SELECT COUNT(*) FROM ${CFG.dbName}.safety_hazard WHERE escalatedIncidentId < 0`);
    check('T6.4 无占位标记残留', Number(sentinel) === 0, `残留 ${sentinel}`);
    const orphan = await sqlOne(
      `SELECT COUNT(*) FROM ${CFG.dbName}.safety_hazard h LEFT JOIN ${CFG.dbName}.safety_incident i ON i.id = h.escalatedIncidentId WHERE h.escalatedIncidentId IS NOT NULL AND i.id IS NULL`,
    );
    check('T6.5 升级标记均有真实事件', Number(orphan) === 0, `孤儿 ${orphan}`);
    const mismatch = await sqlOne(
      `SELECT COUNT(*) FROM ${CFG.dbName}.safety_incident i WHERE i.title LIKE '隐患升级：%' AND (SELECT COUNT(*) FROM ${CFG.dbName}.safety_hazard h WHERE h.escalatedIncidentId = i.id) != 1`,
    );
    check('T6.6 事件与隐患一一对应', Number(mismatch) === 0, `异常 ${mismatch}`);
  } finally {
    try {
      await admin.query(`ALTER TABLE ${CFG.dbName}.safety_incident DROP CHECK chk_e2e_no_fatal`);
    } catch {
      /* 约束不存在则忽略 */
    }
    backend.kill('SIGTERM');
    await admin.end();
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n== 结果: ${results.length - failed.length}/${results.length} 通过 ==`);
  if (failed.length) {
    console.log('失败用例:');
    failed.forEach((f) => console.log(`  - ${f.name}${f.detail ? ` | ${f.detail}` : ''}`));
    process.exit(1);
  }
  console.log('全部用例通过');
}

main().catch((error) => {
  console.error('E2E 执行异常:', error.message);
  process.exit(1);
});
