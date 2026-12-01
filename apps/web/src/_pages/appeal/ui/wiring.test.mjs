// F-04-15 SCR-042 소명 화면 배선 시험(동결 로컬, LCH-310, ADR-0213 결정 3).
// 실제 경로는 API(제한·소명)로 잇고, apl- 예시와 ?state=만 목업 보드로 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('UI-05 SCR-042 부정 예매 실제 화면은 listFraudAppealRequests·createAppeal만 부르고 목업을 가져오지 않는다', () => {
  const page = read('./FraudAppealLive.tsx');
  for (const name of ['listFraudAppealRequests', 'createAppeal']) {
    assert.match(page, new RegExp(`\\b${name}\\s*\\(`), `${name} 호출식이 없다`);
  }
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/support'\)/);
  assert.match(page, /ensureBrowserApi\(/);
  assert.match(page, /mapFraudLive\(/);
  assert.match(page, /createFraudAppealBody\(/);
  assert.doesNotMatch(page, /from ['"][^'"]*entities\/appeal/);
  // IR-15: 잠금 최대 기한·제외 표·이의 상태를 보이고, 우선 구매 기한은 서버 시각으로 판정한다.
  assert.match(page, /lockExpiresAtMs/);
  assert.match(page, /excludedTicketIds/);
  assert.match(page, /objectionStatus/);
  assert.match(page, /priorityPurchaseRows\(view,\s*nowMs\)/);
  // IR-15: 기한 판정은 마운트 때 한 번이 아니라 그릴 때마다 다시 잡는다.
  assert.match(page, /const nowMs = Date\.now\(\)/);
  assert.doesNotMatch(page, /useState\(\(\) => Date\.now\(\)\)/);
});

test('UI-05 SCR-042 실제 경로는 제한·소명 API로 잇고, 목업 보드는 apl- id와 ?state=에만 남는다', () => {
  const route = read('./AppealPage.tsx');
  const live = read('./AppealLive.tsx');
  const restriction = read('./RestrictionAppealLive.tsx');
  const api = read('./appeal-api.ts');

  // 서버 페이지: 알려진 예시 id면 보드, 그 밖의 실제 id면 AppealLive
  assert.match(route, /const base = getAppeal\(id\)/);
  assert.match(route, /if \(!base\)/);
  assert.match(route, /<AppealLive id=\{id\}/);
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
  assert.match(api, /import\('@peaket\/api-client\/endpoints\/support'\)/);
  assert.match(api, /withFanRefresh\(/);
  assert.match(api, /createRestrictionAppealBody\(/);
  assert.match(restriction, /submitRestrictionAppeal\(/);
  assert.match(restriction, /resolveRestrictionScreen\(/);
  assert.match(restriction, /restrictionScheduleText\(/);
  // 기한이 지난 뒤 제출을 막는다(화면을 오래 열어 둔 경우)
  assert.match(restriction, /Date\.now\(\) > restriction\.dueAtMs/);
  // 실제 화면은 목업 자료를 가져오지 않는다
  assert.doesNotMatch(live + restriction, /APPEALS|findAppealByKind|getAppeal\(id\)/);
  assert.doesNotMatch(live + restriction + api, /entities\/appeal\/model/);
});
