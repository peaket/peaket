// SCR-045 알림 미도달 건 배선 시험(F-06-9). 화면이 생성 호출 둘만 쓰고, 쓰기 머리(멱등·재인증·X-Requested-With)와
// 성공 뒤 목록 다시 읽기, ?state= 미리보기 유지를 소스로 확인한다(d5 §7.6, docs/frontend.md §2.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const panel = read('./NotificationDeliveriesPanel.tsx');
const model = read('../model/deliveries.ts');
const connected = read('./ConnectedPage.tsx');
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
  assert.match(panel, /const \{ listOpsNotificationDeliveries \} = await ops\(\)/);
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
  assert.match(panel, /await load\(filter\);/);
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
