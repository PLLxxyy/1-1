#!/bin/bash
# 超期升级联动 - 缺陷治理与长链路一致性回归测试
BASE="http://127.0.0.1:19202/api"
CT="Content-Type: application/json"
HI="x-user-role: Inspector"
HM="x-user-role: SafetyManager"
HW="x-user-role: Worker"
HA="x-user-role: Admin"
PASS=0; FAIL=0
ok(){ echo "  [PASS] $1"; PASS=$((PASS+1)); }
no(){ echo "  [FAIL] $1"; FAIL=$((FAIL+1)); }
assert(){ if [ "$1" = "$2" ]; then ok "$3"; else no "$3 (expected '$2' got '$1')"; fi; }
jget(){ node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(eval('j'+process.argv[1]))}catch(e){console.log('')}})" "$1"; }

# 设置隐患 deadline 为 N 天前（兼容 macOS/BSD 与 GNU date）
set_days_ago(){ local hid=$1 days=$2 d; if date -v-${days}d +%Y-%m-%d >/dev/null 2>&1; then d=$(date -v-${days}d +%Y-%m-%d); else d=$(date -d "$days days ago" +%Y-%m-%d); fi; export PATH="/usr/local/bin:$PATH"; docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -e "UPDATE safety_hazard SET deadline='$d' WHERE id=$hid;" 2>/dev/null; echo $d; }

echo "========== A. 长链路一致性：检查未通过→隐患→超期升级→关联事件 =========="
INSP=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d '{"name":"长链路检查","type":"Routine","area":"主体结构A区","inspectionDate":"2026-08-02","inspectorId":3}')
INSP_ID=$(echo "$INSP" | jget '.data.id')
echo "  检查 #$INSP_ID 创建"
EXEC=$(curl -s -X PATCH "$BASE/inspections/$INSP_ID/execute" -H "$CT" -H "$HI" -d '{"items":[{"name":"高风险临边防护","passed":false,"remark":"东侧缺失","level":"High","photoUrls":[]},{"name":"低风险杂物堆放","passed":true,"level":"Low","photoUrls":[]}]}')
GEN=$(echo "$EXEC" | jget '.data.generatedHazards')
assert "$GEN" "1" "未通过项生成 1 个隐患（合格项不生成）"

HID=$(curl -s "$BASE/hazards?page=1&pageSize=50" -H "$HI" | INSP_ID="$INSP_ID" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.INSP_ID)&&x.title==='高风险临边防护');console.log(h?h.id:'')})")
echo "  隐患 #$HID 生成"
H=$(curl -s "$BASE/hazards/$HID" -H "$HI")
assert "$(echo "$H" | jget '.data.level')" "High" "隐患等级=High（沿用检查项）"
assert "$(echo "$H" | jget '.data.status')" "PendingAssignment" "隐患初始状态=待指派"
assert "$(echo "$H" | jget '.data.sourceInspectionId')" "$INSP_ID" "隐患来源检查 #$INSP_ID"

# 指派并构造超期 4 天
curl -s -X PATCH "$BASE/hazards/$HID/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
D=$(set_days_ago $HID 4)
echo "  指派后 deadline=$D（超期 4 天）"

ESC=$(curl -s -X POST "$BASE/hazards/$HID/escalate" -H "$CT" -H "$HI")
EID=$(echo "$ESC" | jget '.data.escalationIncidentId')
assert "$(echo "$ESC" | jget '.code')" "0" "手动升级成功"
echo "  关联事件 #$EID"

# 隐患侧一致性
H2=$(curl -s "$BASE/hazards/$HID" -H "$HI")
assert "$(echo "$H2" | jget '.data.escalated')" "true" "隐患 escalated=true"
assert "$(echo "$H2" | jget '.data.escalationIncidentId')" "$EID" "隐患 escalationIncidentId=事件#$EID"
assert "$(echo "$H2" | jget '.data.status')" "Rectifying" "升级不改变隐患原状态（指派后为整改中 Rectifying）"
HLEVEL=$(echo "$H2" | jget '.data.level')
HDEADLINE=$(echo "$H2" | jget '.data.deadline')
HTL_LEN=$(echo "$H2" | jget '.data.timeline.length')
HTL_LAST=$(echo "$H2" | jget '.data.timeline.slice(-1)[0].label')

# 事件侧一致性
I=$(curl -s "$BASE/incidents/$EID" -H "$HM")
assert "$(echo "$I" | jget '.data.status')" "Reported" "事件状态=已上报(Reported)"
assert "$(echo "$I" | jget '.data.severity')" "Major" "高(High)→重大(Major) 等级映射"
assert "$(echo "$I" | jget '.data.sourceHazardId')" "$HID" "事件 sourceHazardId=隐患#$HID"
assert "$(echo "$I" | jget '.data.sourceInspectionId')" "$INSP_ID" "事件 sourceInspectionId=检查#$INSP_ID"
assert "$(echo "$I" | jget '.data.site')" "未登记" "事件工地=未登记"
assert "$(echo "$I" | jget '.data.area')" "主体结构A区" "事件区域沿用来源检查"
assert "$(echo "$I" | jget '.data.category')" "Other" "事件分类=Other"
case "$(echo "$I" | jget '.data.title')" in 超期隐患升级：*) ok "事件标题含升级前缀";; *) no "事件标题含升级前缀";; esac
ITL_FIRST=$(echo "$I" | jget '.data.timeline[0].label')
case "$ITL_FIRST" in *"隐患 #$HID"*) ok "事件时间线首条关联隐患#$HID";; *) no "事件时间线首条关联隐患（got: $ITL_FIRST）";; esac

# 两侧时间线与等级、期限一致
case "$HTL_LAST" in *"安全事件 #$EID"*) ok "隐患时间线末条关联事件#$EID";; *) no "隐患时间线末条关联事件（got: $HTL_LAST）";; esac
[ "$HTL_LEN" -ge "2" ] && ok "隐患时间线含生成+升级记录" || no "隐患时间线含生成+升级记录（len=$HTL_LEN）"

echo ""
echo "========== B. 等级映射逐项校验 =========="
test_mapping(){
  local hlevel=$1 expect=$2 area=$3
  local insp=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d "{\"name\":\"映射-$hlevel-$RANDOM\",\"type\":\"Routine\",\"area\":\"$area\",\"inspectionDate\":\"2026-08-02\",\"inspectorId\":3}")
  local iid=$(echo "$insp" | jget '.data.id')
  curl -s -X PATCH "$BASE/inspections/$iid/execute" -H "$CT" -H "$HI" -d "{\"items\":[{\"name\":\"项$hlevel\",\"passed\":false,\"level\":\"$hlevel\",\"photoUrls\":[]}]}" >/dev/null
  local hid=$(curl -s "$BASE/hazards?page=1&pageSize=100" -H "$HI" | IID="$iid" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.IID));console.log(h?h.id:'')})")
  curl -s -X PATCH "$BASE/hazards/$hid/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
  set_days_ago $hid 4 >/dev/null
  local eid=$(curl -s -X POST "$BASE/hazards/$hid/escalate" -H "$CT" -H "$HI" | jget '.data.escalationIncidentId')
  local sev=$(curl -s "$BASE/incidents/$eid" -H "$HM" | jget '.data.severity')
  assert "$sev" "$expect" "$hlevel -> $expect"
}
test_mapping "Low" "Minor" "A区"
test_mapping "Medium" "Moderate" "B区"
test_mapping "High" "Major" "C区"
test_mapping "Critical" "Fatal" "D区"

echo ""
echo "========== C. 标题超长边界（接近字段上限）不导致失败 =========="
LONG_TITLE=$(node -e "console.log('超长隐患标题'.repeat(20))")
INSPL=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d "{\"name\":\"超长检查\",\"type\":\"Routine\",\"area\":\"E区\",\"inspectionDate\":\"2026-08-02\",\"inspectorId\":3}")
IIDL=$(echo "$INSPL" | jget '.data.id')
curl -s -X PATCH "$BASE/inspections/$IIDL/execute" -H "$CT" -H "$HI" -d "{\"items\":[{\"name\":\"$LONG_TITLE\",\"passed\":false,\"level\":\"Medium\",\"photoUrls\":[]}]}" >/dev/null
HIDL=$(curl -s "$BASE/hazards?page=1&pageSize=100" -H "$HI" | IIDL="$IIDL" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.IIDL));console.log(h?h.id:'')})")
curl -s -X PATCH "$BASE/hazards/$HIDL/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
set_days_ago $HIDL 4 >/dev/null
ESCL=$(curl -s -X POST "$BASE/hazards/$HIDL/escalate" -H "$CT" -H "$HI")
assert "$(echo "$ESCL" | jget '.code')" "0" "超长标题隐患升级成功（不失败）"
EIDL=$(echo "$ESCL" | jget '.data.escalationIncidentId')
TLEN=$(curl -s "$BASE/incidents/$EIDL" -H "$HM" | jget '.data.title.length')
echo "  事件标题长度=$TLEN（上限 160）"
[ "$TLEN" -le "160" ] && ok "事件标题未超过 160 字符上限" || no "事件标题超过上限（$TLEN）"

echo ""
echo "========== D. 并发/重复触发：同一隐患只生成一个事件 =========="
# 取一个未升级的超期隐患（构造新的）
INSPP=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d '{"name":"并发检查","type":"Routine","area":"F区","inspectionDate":"2026-08-02","inspectorId":3}')
IIDP=$(echo "$INSPP" | jget '.data.id')
curl -s -X PATCH "$BASE/inspections/$IIDP/execute" -H "$CT" -H "$HI" -d '{"items":[{"name":"并发隐患项","passed":false,"level":"High","photoUrls":[]}]}' >/dev/null
HIDP=$(curl -s "$BASE/hazards?page=1&pageSize=100" -H "$HI" | IIDP="$IIDP" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.IIDP));console.log(h?h.id:'')})")
curl -s -X PATCH "$BASE/hazards/$HIDP/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
set_days_ago $HIDP 5 >/dev/null
# 并发发起 3 个升级请求
curl -s -X POST "$BASE/hazards/$HIDP/escalate" -H "$CT" -H "$HI" -o /tmp/esc1.json &
curl -s -X POST "$BASE/hazards/$HIDP/escalate" -H "$CT" -H "$HI" -o /tmp/esc2.json &
curl -s -X POST "$BASE/hazards/$HIDP/escalate" -H "$CT" -H "$HI" -o /tmp/esc3.json &
wait
EID1=$(cat /tmp/esc1.json | jget '.data.escalationIncidentId')
EID2=$(cat /tmp/esc2.json | jget '.data.escalationIncidentId')
EID3=$(cat /tmp/esc3.json | jget '.data.escalationIncidentId')
CODES=$(node -e "const fs=require('fs');const codes=['/tmp/esc1.json','/tmp/esc2.json','/tmp/esc3.json'].map(f=>{try{return JSON.parse(fs.readFileSync(f,'utf8')).code}catch(e){return 'PARSE_ERR'}});console.log(codes.join(','))")
echo "  并发结果事件id: '$EID1' / '$EID2' / '$EID3' ; codes=$CODES"
# 悲观锁串行化：恰好一个请求成功（返回同一事件号），其余返回可见冲突错误（data 为空），不得静默成功
SUCC_CNT=0; for e in "$EID1" "$EID2" "$EID3"; do [ -n "$e" ] && SUCC_CNT=$((SUCC_CNT+1)); done
if [ "$SUCC_CNT" -eq "1" ]; then ok "并发 3 请求恰好 1 个成功创建事件（其余被拒，不静默）"; else no "并发成功数应为 1（got $SUCC_CNT）"; fi
# 成功者事件号一致（只有一个，天然唯一），并与失败响应中的错误信息指向同一事件
SUCC_EID="$EID1$EID2$EID3"
CONFLICT_HIT=0; for f in /tmp/esc1.json /tmp/esc2.json /tmp/esc3.json; do grep -q "不得再次升级" "$f" && CONFLICT_HIT=$((CONFLICT_HIT+1)); done
if [ "$CONFLICT_HIT" -eq "2" ]; then ok "并发中 2 个请求返回可见冲突错误（不得再次升级）"; else no "并发冲突可见错误数应为 2（got $CONFLICT_HIT）"; fi
# 数据库中该隐患的事件数（应只有 1 条 sourceHazardId=HIDP 的事件）
export PATH="/usr/local/bin:$PATH"
CNT=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_incident WHERE sourceHazardId=$HIDP;" 2>/dev/null)
assert "$CNT" "1" "数据库中该隐患只有 1 条升级事件（无重复）"

echo ""
echo "========== E. 幂等：重复批量升级不新增 =========="
B1=$(curl -s -X POST "$BASE/hazards/escalate-overdue" -H "$HI")
B2=$(curl -s -X POST "$BASE/hazards/escalate-overdue" -H "$HI")
C1=$(echo "$B1" | jget '.data.escalatedCount')
C2=$(echo "$B2" | jget '.data.escalatedCount')
echo "  第一次批量升级=$C1，第二次=$C2（已全部升级，第二次应为0）"
assert "$C2" "0" "第二次批量升级数量为 0（幂等）"

echo ""
echo "========== F. 单条失败隔离：未超期隐患升级失败不影响其它 =========="
# 构造一个未超期（deadline 今天）的隐患
INSPF=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d '{"name":"失败隔离检查","type":"Routine","area":"G区","inspectionDate":"2026-08-02","inspectorId":3}')
IIDF=$(echo "$INSPF" | jget '.data.id')
curl -s -X PATCH "$BASE/inspections/$IIDF/execute" -H "$CT" -H "$HI" -d '{"items":[{"name":"未超期项","passed":false,"level":"Medium","photoUrls":[]}]}' >/dev/null
HIDF=$(curl -s "$BASE/hazards?page=1&pageSize=100" -H "$HI" | IIDF="$IIDF" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.IIDF));console.log(h?h.id:'')})")
curl -s -X PATCH "$BASE/hazards/$HIDF/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
# deadline=今天，不超期；同时确保另一个超期隐患存在（前面的已全部升级，再构造一个超期的）
INSPF2=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d '{"name":"隔离-超期项","type":"Routine","area":"H区","inspectionDate":"2026-08-02","inspectorId":3}')
IIDF2=$(echo "$INSPF2" | jget '.data.id')
curl -s -X PATCH "$BASE/inspections/$IIDF2/execute" -H "$CT" -H "$HI" -d '{"items":[{"name":"可升级超期项","passed":false,"level":"High","photoUrls":[]}]}' >/dev/null
HIDF2=$(curl -s "$BASE/hazards?page=1&pageSize=100" -H "$HI" | IIDF2="$IIDF2" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.IIDF2));console.log(h?h.id:'')})")
curl -s -X PATCH "$BASE/hazards/$HIDF2/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
set_days_ago $HIDF2 3 >/dev/null
# 直接对未超期隐患手动升级应返回 400
CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/hazards/$HIDF/escalate" -H "$CT" -H "$HI")
assert "$CODE" "400" "未超期隐患手动升级返回 400（被拒）"
# 批量升级：应成功升级 HIDF2，HIDF 不影响
BF=$(curl -s -X POST "$BASE/hazards/escalate-overdue" -H "$HI")
FCNT=$(echo "$BF" | jget '.data.escalatedCount')
echo "  批量升级数量=$FCNT（应>=1，失败项被隔离）"
[ "${FCNT:-0}" -ge "1" ] && ok "失败项不影响其它隐患升级" || no "失败项不影响其它隐患升级（count=$FCNT）"

echo ""
echo "========== G. 升级→关闭→复查重开→再次超期：保留关联、重复升级可见拒绝、双向一致无残留 =========="
# 构造完整闭环：隐患→指派→整改→升级→复核关闭→复查不合格重开→再次超期
INSPG=$(curl -s -X POST "$BASE/inspections" -H "$CT" -H "$HI" -d '{"name":"重开回归检查","type":"Routine","area":"重开测试区","inspectionDate":"2026-08-02","inspectorId":3}')
IIDG=$(echo "$INSPG" | jget '.data.id')
curl -s -X PATCH "$BASE/inspections/$IIDG/execute" -H "$CT" -H "$HI" -d '{"items":[{"name":"重开隐患项","passed":false,"remark":"首检不合格","level":"High","photoUrls":[]}]}' >/dev/null
HIDG=$(curl -s "$BASE/hazards?page=1&pageSize=100" -H "$HI" | IIDG="$IIDG" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const h=JSON.parse(d).data.items.find(x=>x.sourceInspectionId===Number(process.env.IIDG));console.log(h?h.id:'')})")
# 指派 -> 提交整改说明 -> 推进到待复核（状态机必需）
curl -s -X PATCH "$BASE/hazards/$HIDG/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
curl -s -X PATCH "$BASE/hazards/$HIDG/rectify" -H "$CT" -H "$HI" -d '{"rectificationNote":"已整改完成"}' >/dev/null
set_days_ago $HIDG 4 >/dev/null
# 升级
ESC0=$(curl -s -X POST "$BASE/hazards/$HIDG/escalate" -H "$CT" -H "$HI")
EIDG=$(echo "$ESC0" | jget '.data.escalationIncidentId')
assert "$(echo "$ESC0" | jget '.code')" "0" "G-首次升级成功"
echo "  隐患 #$HIDG 升级为事件 #$EIDG"
# 记录升级时间，用于断言重开后未被清空
ESC_AT_BEFORE=$(curl -s "$BASE/hazards/$HIDG" -H "$HI" | jget '.data.escalatedAt')
# 复核关闭
curl -s -X PATCH "$BASE/hazards/$HIDG/review" -H "$CT" -H "$HM" -d '{"approved":true,"reason":"整改到位"}' >/dev/null
HCLOSED=$(curl -s "$BASE/hazards/$HIDG" -H "$HI")
assert "$(echo "$HCLOSED" | jget '.data.status')" "Closed" "G-复核通过后隐患关闭"
assert "$(echo "$HCLOSED" | jget '.data.escalationIncidentId')" "$EIDG" "G-关闭时保留历史升级关联"

echo "  --- 复查不合格，隐患重新打开 ---"
# 复查不合格重新打开（检查项仍未通过，等级改为 Critical）
curl -s -X PATCH "$BASE/inspections/$IIDG/execute" -H "$CT" -H "$HI" -d '{"items":[{"name":"重开隐患项","passed":false,"remark":"复查仍不合格","level":"Critical","photoUrls":[]}]}' >/dev/null
HREOPEN=$(curl -s "$BASE/hazards/$HIDG" -H "$HI")
assert "$(echo "$HREOPEN" | jget '.data.status')" "PendingAssignment" "G-复查不合格重新打开为待指派"
assert "$(echo "$HREOPEN" | jget '.data.level')" "Critical" "G-重开后等级按复查结果更新为 Critical"
# 核心规则：重开保留升级关联与标记（不清除、不置空）
assert "$(echo "$HREOPEN" | jget '.data.escalationIncidentId')" "$EIDG" "G-重开后保留升级关联（escalationIncidentId=#$EIDG，不置空）"
assert "$(echo "$HREOPEN" | jget '.data.escalated')" "true" "G-重开后 escalated=true（标记保留）"
ESC_AT_AFTER=$(echo "$HREOPEN" | jget '.data.escalatedAt')
[ -n "$ESC_AT_AFTER" ] && [ "$ESC_AT_AFTER" = "$ESC_AT_BEFORE" ] && ok "G-重开后 escalatedAt 保留不变（$ESC_AT_AFTER）" || no "G-重开后 escalatedAt 保留不变（before=$ESC_AT_BEFORE after=$ESC_AT_AFTER）"
# 时间线应记录保留原升级关联
TL_KEEP=$(echo "$HREOPEN" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const t=JSON.parse(d).data.timeline||[];console.log(t.some(x=>(x.label||'').indexOf('保留原升级关联')>=0))})")
assert "$TL_KEEP" "true" "G-重开时间线记录保留原升级关联"
TL_REOPEN=$(echo "$HREOPEN" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const t=JSON.parse(d).data.timeline||[];console.log(t.some(x=>(x.label||'').indexOf('复查不合格')>=0))})")
assert "$TL_REOPEN" "true" "G-重开时间线记录复查不合格"

echo "  --- 重开后再次超期：重复升级必须返回可见冲突，不得静默 ---"
# 重新指派并再次构造超期 4 天
curl -s -X PATCH "$BASE/hazards/$HIDG/assign" -H "$CT" -H "$HI" -d '{"assigneeId":4,"deadlineDays":0}' >/dev/null
set_days_ago $HIDG 4 >/dev/null
HOVER=$(curl -s "$BASE/hazards/$HIDG" -H "$HI")
assert "$(echo "$HOVER" | jget '.data.overdue')" "true" "G-重开后再次超期 overdue=true"
assert "$(echo "$HOVER" | jget '.data.escalated')" "true" "G-再次超期后 escalated 仍为 true（不重复升级）"
# 手动重复升级 -> HTTP 409（可见错误，不是静默成功）
DUP_CODE=$(curl -s -o /tmp/g_dup.json -w "%{http_code}" -X POST "$BASE/hazards/$HIDG/escalate" -H "$CT" -H "$HI")
assert "$DUP_CODE" "409" "G-手动重复升级返回 409 Conflict（可见错误，不静默）"
DUP_BODY=$(cat /tmp/g_dup.json)
case "$DUP_BODY" in *"不得再次升级"*) ok "G-409 错误信息明确提示不得再次升级";; *) no "G-409 错误信息明确（got: $DUP_BODY）";; esac
# 重复升级后隐患仍指向原事件，未生成新事件
assert "$(curl -s "$BASE/hazards/$HIDG" -H "$HI" | jget '.data.escalationIncidentId')" "$EIDG" "G-重复升级被拒后仍指向原事件 #$EIDG（无新事件）"

echo "  --- 批量升级：已升级超期隐患须可见记入 skipped，不静默吞掉 ---"
BATCHG=$(curl -s -X POST "$BASE/hazards/escalate-overdue" -H "$CT" -H "$HI")
assert "$(echo "$BATCHG" | jget '.code')" "0" "G-批量升级接口成功返回"
assert "$(echo "$BATCHG" | jget '.data.escalatedCount')" "0" "G-批量升级新增数=0（已升级不重复）"
SKIP_LEN=$(echo "$BATCHG" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);const s=(j.data&&j.data.skipped)||[];console.log(s.length)})")
[ "${SKIP_LEN:-0}" -ge "1" ] && ok "G-批量升级将已升级隐患记入 skipped（可见，len=$SKIP_LEN）" || no "G-批量升级记录 skipped（len=$SKIP_LEN，不应静默丢弃）"
SKIP_HIT=$(echo "$BATCHG" | HIDG="$HIDG" node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);const s=(j.data&&j.data.skipped)||[];console.log(s.some(x=>x.hazardId===Number(process.env.HIDG)))})")
assert "$SKIP_HIT" "true" "G-skipped 中包含本隐患 #$HIDG"

echo "  --- 双向关联一致性：无单向残留/孤儿/重复事件 ---"
# 该隐患仅关联 1 条事件，且双向互指
G_INC_CNT=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_incident WHERE sourceHazardId=$HIDG;" 2>/dev/null)
assert "$G_INC_CNT" "1" "G-该隐患仅有 1 条关联事件（无第二个事件）"
G_FWD=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT escalationIncidentId FROM safety_hazard WHERE id=$HIDG;" 2>/dev/null)
G_BCK=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT sourceHazardId FROM safety_incident WHERE id=$EIDG;" 2>/dev/null)
assert "$G_FWD" "$EIDG" "G-隐患.escalationIncidentId -> 事件 #$EIDG"
assert "$G_BCK" "$HIDG" "G-事件.sourceHazardId -> 隐患 #$HIDG"
# 事件仍为升级时的状态/严重等级（不随重开改变）
IG=$(curl -s "$BASE/incidents/$EIDG" -H "$HM")
assert "$(echo "$IG" | jget '.data.status')" "Reported" "G-关联事件状态仍=已上报"
assert "$(echo "$IG" | jget '.data.severity')" "Major" "G-关联事件严重等级=Major（High 映射，重开改 Critical 不影响已生成事件）"

echo ""
echo "========== G2. 全局一致性：无孤儿标记/单向残留/重复升级事件 =========="
# 孤儿：隐患指向不存在或不回指的事件
ORPHAN=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_hazard h LEFT JOIN safety_incident i ON h.escalationIncidentId=i.id WHERE h.escalationIncidentId IS NOT NULL AND (i.id IS NULL OR i.sourceHazardId<>h.id);" 2>/dev/null)
assert "$ORPHAN" "0" "G2-无孤儿标记（隐患指向不存在/不回指的事件）"
# 单向残留：事件指向未标记该事件的隐患
ONEWAY=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_incident i LEFT JOIN safety_hazard h ON i.sourceHazardId=h.id WHERE i.sourceHazardId IS NOT NULL AND (h.id IS NULL OR h.escalationIncidentId<>i.id);" 2>/dev/null)
assert "$ONEWAY" "0" "G2-无单向残留（事件指向未标记该事件的隐患）"
# 重复事件：同一 sourceHazardId 出现多条
DUPINC=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM (SELECT sourceHazardId FROM safety_incident WHERE sourceHazardId IS NOT NULL GROUP BY sourceHazardId HAVING COUNT(*)>1) t;" 2>/dev/null)
assert "$DUPINC" "0" "G2-同一隐患无重复升级事件"
# 隐患侧唯一：同一 escalationIncidentId 不可能重复（唯一索引兜底），逻辑上每个升级事件唯一对应一个隐患
PAIR_CNT=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_hazard h JOIN safety_incident i ON h.escalationIncidentId=i.id WHERE i.sourceHazardId=h.id;" 2>/dev/null)
ESC_H_CNT=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_hazard WHERE escalationIncidentId IS NOT NULL;" 2>/dev/null)
assert "$PAIR_CNT" "$ESC_H_CNT" "G2-所有升级标记均双向配对一致（配对数=$PAIR_CNT 升级隐患数=$ESC_H_CNT）"

echo ""
echo "========== H. Dashboard 隐患统计一致 =========="
DASH=$(curl -s "$BASE/dashboard" -H "$HA")
TOTAL=$(echo "$DASH" | jget '.data.hazards.total')
OVR=$(echo "$DASH" | jget '.data.hazards.overdueCount')
ESC_CNT=$(echo "$DASH" | jget '.data.hazards.escalatedCount')
echo "  total=$TOTAL overdue=$OVR escalated=$ESC_CNT"
# 数据库中已升级事件数应与 dashboard 一致（sourceHazardId 非空）
DBESC=$(docker exec safety-platform-db mysql -usafety_user -psafety_password safety_platform -N -e "SELECT COUNT(*) FROM safety_incident WHERE sourceHazardId IS NOT NULL;" 2>/dev/null)
assert "$ESC_CNT" "$DBESC" "Dashboard 已升级数与数据库一致（$DBESC）"

echo ""
echo "=================================================="
echo "  REGRESSION RESULT: PASS=$PASS FAIL=$FAIL"
echo "=================================================="
exit $FAIL
