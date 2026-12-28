// SCR-045 알림 미도달 건 배선 시험(F-06-9). 화면이 생성 호출 둘만 쓰고, 쓰기 머리(멱등·재인증·X-Requested-With)와
// 성공 뒤 목록 다시 읽기, ?state= 미리보기 유지를 소스로 확인한다(d5 §7.6, docs/frontend.md §2.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 패널을 이루는 원본: 목록·표·사유 대화상자와 두 보내기 */
const panel = ['./NotificationDeliveriesPanel.tsx', './DeliveryTable.tsx', './ResendDialog.tsx', '../model/use-delivery-resend.ts', '../model/use-cs-case-retry.ts'].map(read).join('\n');
const model = read('../model/deliveries.ts');
const connected = pageSource(new URL('../', import.meta.url));
const page = read('./Page.tsx');
const ops = read('../../../../../../packages/api-client/src/gen/endpoints/ops/ops.ts');
const methodOf = (name) => {
  const at = ops.indexOf(`export const ${name} = async`);
  assert.ok(at >= 0, `${name} 생성 함수가 없다`);
  return /\bmethod: '([A-Z]+)'/.exec(ops.slice(at, at + 2_000))?.[1];
};

test('N-T30 ⑩ 패널은 목록·다시 보내기 생성 호출만 쓰고 fetch·브라우저 저장소를 쓰지 않는다', () => {
  assert.equal(methodOf('listOpsNotificationDeliveries'), 'GET');
  assert.equal(methodOf('createOpsNotificationResend'), 'POST');
  assert.match(panel, /useInfiniteQuery\(\{ \.\.\.deliveriesQuery\(filter\)/);
  assert.match(read('../model/case-queries.ts'), /ops\.listOpsNotificationDeliveries\(/);
  assert.match(panel, /const load = \(\) => deliveriesChanged\(client\);/);
  assert.match(panel, /const \{ createOpsNotificationResend \} = await ops\(\)/);
  assert.doesNotMatch(panel, /\bfetch\s*\(/);
  assert.doesNotMatch(panel, /localStorage|sessionStorage/);
  assert.match(connected, /<NotificationDeliveriesPanel role=\{role\} \/>/);
});

test('N-T30 ⑩ 다시 보내기는 사유 대화상자 → 재인증(OPS_COMMAND) → 멱등 키·X-Requested-With·X-Reauth-Token 순서다', () => {
  assert.match(panel, /<ReauthDialog[\s\S]*?act="OPS_COMMAND"/);
  assert.match(panel, /'Idempotency-Key': requestKey/);
  assert.match(panel, /'X-Requested-With': 'XMLHttpRequest'/);
  assert.match(panel, /'X-Reauth-Token': reauthToken/);
  assert.match(panel, /rows=\{3\}/);
  assert.match(panel, /사유는 1~200자로 적어 주세요/);
  assert.match(panel, /await load\(\);/);
});

test('N-T30 ⑩ 화면은 cs_lead가 아니거나 조건이 맞지 않으면 [다시 보내기]를 aria-disabled로 두고 이유를 보인다', () => {
  assert.match(panel, /aria-disabled=\{!action\.enabled \|\| undefined\}/);
  assert.match(panel, /aria-describedby=\{action\.reason \? reasonId : undefined\}/);
  assert.match(model, /다시 보내기는 CS 책임자\(cs_lead\)만 합니다/);
  assert.match(model, /반송된 주소로는 다시 보내지 않습니다/);
});

test('N-T30 ⑩ 409·429·503 문구가 있고 ?state= 미리보기는 그대로다', () => {
  assert.match(model, /지금은 다시 보낼 수 없습니다/);
  assert.match(model, /다시 보내기 요청이 많습니다/);
  assert.match(model, /알림 발송기에 닿지 못했습니다/);
  assert.match(page, /__PREVIEW__ && sp\.get\('state'\)/);
});

// ── F-06-9-queue: [CS 건 다시 열기](notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기', d5 §7.6 '알림 미도달 건') ──
// 생성 클라이언트는 구현이 openapi에 경로를 더하고 gen을 돌린 뒤 생긴다(그 전에는 이 시험이 실패하는 것이 의도다).
const operations = read('../../../../../../packages/api-client/src/gen/operations.ts');
const openapi = read('../../../../../../docs/api/openapi.yaml');
/** 패널에서 생성 호출 한 번이 있는 자리부터 n글자 */
const around = (src, needle, n) => {
  const at = src.indexOf(needle);
  assert.ok(at >= 0, `${needle}이 없다`);
  return src.slice(at, at + n);
};

test('N-T30 ⑬-d 다시 열기는 생성 클라이언트의 createOpsNotificationCsCaseRetry를 부르고 202·409·404에 정한 글을 보인 뒤 목록을 다시 읽는다', async () => {
  // 생성 함수(POST)와 계약의 경로·성공 답(202)
  assert.equal(methodOf('createOpsNotificationCsCaseRetry'), 'POST');
  assert.match(operations, /createOpsNotificationCsCaseRetry: \{[^}]*path: "\/v1\/ops\/notification-deliveries\/\{deliveryId\}\/cs-case-retries"/);
  const [contract] = around(openapi, '\n  /v1/ops/notification-deliveries/{deliveryId}/cs-case-retries:', 6_000).slice(1).split(/\n  \//);
  assert.match(contract, /\n        '202':/);

  // 패널은 생성 호출만 쓰고, 본문 없이 X-Requested-With만 단다(재인증·Idempotency-Key 없음, notify §4.10.1)
  assert.match(panel, /const \{ createOpsNotificationCsCaseRetry \} = await ops\(\)/);
  const call = around(panel, 'createOpsNotificationCsCaseRetry(', 400);
  assert.match(call, /'X-Requested-With': 'XMLHttpRequest'/);
  assert.doesNotMatch(call, /Idempotency-Key|X-Reauth-Token|reason/);
  assert.doesNotMatch(panel, /\bfetch\s*\(/);
  // 202 뒤 목록을 다시 읽는다
  assert.match(around(panel, 'createOpsNotificationCsCaseRetry(', 1_500), /await load\(\);/);

  // 응답별 글(d5 §7.6): 202 요청함·목록 다시 읽기, 409 already-open, 404 대기열 기록 없음
  const m = await import('../model/deliveries.ts');
  assert.equal(typeof m.csCaseRetryResultOf, 'function', 'F-06-9-queue 구현: csCaseRetryResultOf가 없다');
  const ok = m.csCaseRetryResultOf({ status: 202 });
  assert.match(ok.text, /다시 열기를 요청했습니다/);
  assert.equal(ok.reload, true);
  assert.match(m.csCaseRetryResultOf({ status: 409, type: 'https://peaket.example/problems/notification-cs-case-already-open' }).text, /이미 CS 건이 열렸습니다/);
  assert.match(m.csCaseRetryResultOf({ status: 404, type: 'not-found' }).text, /대기열 기록이 없습니다/);
  // 그 밖(403·503·연결 실패)은 위 세 글과 다르다
  for (const status of [0, 403, 503]) {
    const r = m.csCaseRetryResultOf({ status });
    assert.ok(typeof r.text === 'string' && r.text.length > 0, String(status));
    assert.doesNotMatch(r.text, /다시 열기를 요청했습니다|이미 CS 건이 열렸습니다|대기열 기록이 없습니다/, String(status));
  }
});

test('N-T30 ⑬-d 줄마다 CS 건 열기 상태 글과 [CS 건 다시 열기]를 그리고, 권한이 없으면 aria-disabled와 이유를 잇는다', () => {
  assert.match(panel, /csCaseQueueNoteOf\(v\)/);
  assert.match(panel, /csCaseRetryActionFor\(v, role\)/);
  // 버튼 이름(d5 §7.6)
  assert.match(panel, /CS 건 다시 열기/);
  // 새 버튼도 기존 [다시 보내기]와 같은 꼴로 aria-disabled·aria-describedby를 단다
  const disabled = [...panel.matchAll(/aria-disabled=\{!(\w+)\.enabled \|\| undefined\}/g)].map((x) => x[1]);
  assert.ok(disabled.length >= 2, `aria-disabled가 버튼 둘에 있어야 한다: ${disabled.join(',')}`);
  // RV-02(시험 리뷰 1회차): 새 버튼 자리에서 csCaseRetryActionFor 결과의 reason을 그리고, 그 요소 ID를 aria-describedby로 잇는다(d5 §7.6)
  const action = /const (\w+) = csCaseRetryActionFor\(v, role\)/.exec(panel)?.[1];
  assert.ok(action, 'csCaseRetryActionFor(v, role) 결과를 담는 이름이 없다');
  assert.match(panel, new RegExp(String.raw`aria-disabled=\{!${action}\??\.enabled \|\| undefined\}`), `${action}: 새 버튼의 aria-disabled`);
  const describedBy = new RegExp(String.raw`aria-describedby=\{${action}\??\.reason \? (\w+) : undefined\}`).exec(panel);
  assert.ok(describedBy, `새 버튼이 ${action}.reason이 있을 때 aria-describedby로 이유를 잇지 않는다`);
  const idName = describedBy[1];
  // 이유 글: 그 ID를 단 요소가 ${action}.reason을 그린다
  assert.match(panel, new RegExp(String.raw`\{${action}\??\.reason \? \(\s*<(\w+)[^>]*\bid=\{${idName}\}[^>]*>\s*\{${action}\??\.reason\}`), `${idName}를 단 요소가 ${action}.reason을 그리지 않는다`);
  // ID는 배송마다 다르고 [다시 보내기]의 이유 ID(resend-reason-…)와 겹치지 않는다
  const idDef = new RegExp(String.raw`const ${idName} = \x60([^\x60]*)\x60`).exec(panel)?.[1] ?? '';
  assert.match(idDef, /\$\{v\.deliveryId\}/, `${idName}가 배송 ID로 만들어지지 않는다`);
  assert.doesNotMatch(idDef, /^resend-reason-/, `${idName}가 [다시 보내기] 이유 ID와 겹친다`);
  // 문구 정본(d5 §7.6)이 모델에 있다
  for (const text of ['CS 건을 열지 못했습니다', 'CS 건을 여는 중입니다', '다시 열기를 요청했습니다', '이미 CS 건이 열렸습니다', '대기열 기록이 없습니다']) assert.match(model, new RegExp(text), text);
  assert.match(connected, /<NotificationDeliveriesPanel role=\{role\} \/>/);
});

// ── FIX-scr045-768-2026-12-08: 태블릿 768에서 '동작' 칸이 잘리지 않게 표는 키트의 태블릿 가로 스크롤 상자 안에 둔다 ──
// d5 §3.3 `md 768` 관제 셸 '표는 가로 스크롤 상자', 키트의 `.table-wrap.table-scroll`(packages/ds kit.css "가로 스크롤 표(태블릿)").
// 실제 브라우저 재현은 tools/web-checks/reflow/reflow.spec.mjs의 FIX045 ①(CI ci-web / reflow)이고, 이 시험은 PR마다 상자 꼴이 빠지지 않는지 본다.
test("FE-T31 FIX045 ② 알림 미도달 표 바로 바깥 상자는 table-wrap과 table-scroll을 함께 가진다(N-T30, 768 '동작' 칸 잘림)", () => {
  const tables = [...panel.matchAll(/<table className="table dense">/g)];
  assert.equal(tables.length, 1, `패널의 알림 미도달 표(<table className="table dense">) 수: ${tables.length}`);
  // 표 여는 태그 바로 앞(공백만 사이에 둔) 여는 div 태그의 클래스
  const wrap = /<div className="([^"]*)">\s*<table className="table dense">/.exec(panel);
  assert.ok(wrap, '표 바로 바깥 상자(<div className="…">)를 찾지 못했다');
  const classes = wrap[1].split(/\s+/).filter(Boolean);
  assert.ok(classes.includes('table-wrap'), `표 상자 클래스에 table-wrap이 없다: ${wrap[1]}`);
  assert.ok(classes.includes('table-scroll'), `표 상자 클래스에 table-scroll이 없다(768에서 '동작' 칸이 잘린다): ${wrap[1]}`);
});
