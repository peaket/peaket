// F-04-15 SCR-042 소명 화면 배선 시험(동결 로컬, LCH-310, ADR-0213 결정 3).
// 실제 경로는 API(제한·소명)로 잇고, apl- 예시와 ?state=만 목업 보드로 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('UI-05 SCR-042 부정 예매 실제 화면은 listFraudAppealRequests·createAppeal만 부르고 목업을 가져오지 않는다', () => {
  const page = read('./FraudAppealLive.tsx');
  const api = read('./appeal-api.ts');
  assert.match(page, /useQuery\(fraudAppealQuery\(caseId\)\)/);
  for (const name of ['listFraudAppealRequests', 'createAppeal']) {
    assert.match(page + api, new RegExp(`\\b${name}\\s*\\(`), `${name} 호출식이 없다`);
  }
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/support'\)/);
  assert.match(api, /mapFraudLive\(/);
  assert.match(page, /createFraudAppealBody\(/);
  assert.doesNotMatch(page, /from ['"][^'"]*entities\/appeal/);
  // IR-15: 잠금 최대 기한·제외 표·이의 상태를 보이고, 우선 구매 기한은 서버 시각으로 판정한다.
  assert.match(page, /lockExpiresAtMs/);
  assert.match(page, /excludedTicketIds/);
  // F-06-4(aa2ac2914)부터 이의 상태는 날값(objectionStatus) 대신 모델의 objectionText가 상태·기한을 문구로 바꿔 보인다.
  // 상태별 문구는 model/fraud-live.test.mjs 'UI-04 소명·이의 기한과 결과 문구…'가 본다. 여기서는 화면이 그 문구를 그릴 때의 시각으로 부르는지만 본다
  assert.match(page, /const objection = objectionText\(view,\s*nowMs\)/);
  assert.match(page, /\{objection \? <p>\{objection\}<\/p> : null\}/);
  assert.match(page, /priorityPurchaseRows\(view,\s*nowMs\)/);
  // IR-15: 기한 판정은 마운트 때 한 번이 아니라 그릴 때마다 다시 잡는다.
  assert.match(page, /const nowMs = Date\.now\(\)/);
  assert.doesNotMatch(page, /useState\(\(\) => Date\.now\(\)\)/);
});

test('ADR-0558 SCR-042 확인 요청을 화면에 보인 뒤에만 열람을 남기고, 다른 화면은 남기지 않으며, 사유 코드와 표 ID를 그대로 보이지 않는다', () => {
  const page = read('./FraudAppealLive.tsx');
  assert.match(page, /if \(isShown\) void recordFraudAppealSeen\(caseId\)/, '보이기 전에 열람을 남긴다');
  assert.match(page, /const isShown = Boolean\(view\)/);
  assert.equal(page.match(/recordFraudAppealSeen\(/g).length, 1);
  assert.equal(read('./appeal-api.ts').match(/createFraudAppealRequestReceipt\(/g).length, 1);
  assert.doesNotMatch(read('../../checkout/model/fraud-lock.ts'), /createFraudAppealRequestReceipt/);
  assert.doesNotMatch(page, /reasonCategories\.join|TicketIds\.join/);
  // 확인 중인 사람을 부정 예매자로 부르는 말을 쓰지 않는다(소유자 결정 D24-20)
  assert.doesNotMatch(page.replace(/^\s*(\/\/|\*).*$/gm, ''), /부정/);
});

test('UI-05 SCR-042 실제 경로는 제한·소명 API로 잇고, 목업 보드는 apl- id와 ?state=에만 남는다', () => {
  const route = read('./AppealPage.tsx');
  const live = read('./AppealLive.tsx');
  const restriction = read('./RestrictionAppealLive.tsx');
  const api = read('./appeal-api.ts');

  // 서버 페이지: 알려진 예시 id면 보드, 그 밖의 실제 id면 AppealLive
  assert.match(route, /const base = getAppeal\(id\)/);
  assert.match(route, /if \(!base\)/);
  assert.match(route, /<AppealLiveLoader id=\{id\}/);
  assert.match(route, /SCR042_STATES/);
  assert.match(route, /PreviewSwitcher/);
  assert.doesNotMatch(route, /FraudAppealLive/);
  assert.doesNotMatch(route, /notFound\(/);

  // 실제 갈래: 제한/양도 회수 소명이면 RestrictionAppealLive, 아니면 FraudAppealLive
  assert.match(live, /resolveAppealTarget\(id,/);
  assert.match(live, /<RestrictionAppealLive/);
  assert.match(live, /<FraudAppealLive/);
  assert.match(live, /loginHrefAfterRefresh/);

  // 제한·소명 API 네 길
  for (const name of ['getMyBookingRestriction', 'listAppeals', 'createAppeal', 'getAppeal']) {
    assert.match(api, new RegExp(`\\b${name}\\s*\\(`), `${name} 호출식이 없다`);
  }
  assert.match(api, /@peaket\/api-client\/endpoints\/support/);
  assert.match(api, /readFan\(/);
  assert.match(api, /createAppealBody\(/);
  const submit = read('./use-appeal-submit.ts');
  assert.match(restriction, /useAppealSubmit\(/);
  assert.match(submit, /submitAppeal\(/);
  assert.match(restriction, /resolveRestrictionScreen\(/);
  assert.match(restriction, /restrictionScheduleText\(/);
  // 기한이 지난 뒤 제출을 막는다(화면을 오래 열어 둔 경우)
  assert.match(submit, /Date\.now\(\) > target\.dueAtMs/);
  // 실제 화면은 목업 자료를 가져오지 않는다
  assert.doesNotMatch(live + restriction, /APPEALS|findAppealByKind|getAppeal\(id\)/);
  assert.doesNotMatch(live + restriction + api, /entities\/appeal\/model/);
});
