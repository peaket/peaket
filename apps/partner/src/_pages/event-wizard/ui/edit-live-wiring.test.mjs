// SCR-021 등록 정보 수정의 배선 시험(openapi GET /v1/partner/productions/{productionId}, d5 §6.4).
// 소스로 확인한다: 실제 UUID는 서버 GET, 목업·?state=는 지금 보드, 404/5xx 갈래, 목업 자료를 실제 화면이 쓰지 않기.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./EventWizardPage.tsx');
const live = read('./LiveEditProduction.tsx');

test('SCR-021 수정 ⑤ 실제 UUID·?state= 없음이면 서버 GET으로 그리고, 목업·미리보기는 지금 보드를 남긴다', () => {
  assert.match(page, /editModeOf\(eventId, readParam\(searchParams, 'state'\)\) === 'live'/);
  assert.match(page, /<LiveEditProduction productionId=\{eventId\} \/>/);
  // 미리보기 갈래는 지금처럼 목업 공연과 상태 전환기를 쓴다
  assert.match(page, /requireProduction\(eventId\)/);
  assert.match(page, /resolveView\(mode, pv\.state\)/);
  assert.match(page, /PreviewStateSwitcher/);
  // 실제 화면은 목업 보드·fixtures·목업 공연 객체를 가져오지 않는다
  assert.doesNotMatch(live, /model\/fixtures|\bedit\.round|draftRounds|@\/entities\/production|EventContextHeader/);
  assert.match(live, /<EventTabs eventId=\{productionId\} current="edit" \/>/);
});

test('SCR-021 수정 ⑥ 실제 화면은 생성 클라이언트의 공연 상세를 부르고 404·권한·서버 오류를 가른다', () => {
  assert.match(live, /getPartnerProduction\(productionId/);
  assert.match(live, /problemOf\(e\)/);
  assert.match(live, /kind === 'notfound'/);
  assert.match(live, /kind === 'login'/);
  assert.match(live, /다시 시도/);
  assert.match(live, /traceId/);
  assert.doesNotMatch(live, /\bfetch\s*\(/);
});

test('SCR-021 수정 ⑦ 저장 계약은 있으나 서버 처리기가 없으므로 화면이 저장을 보내지 않는다(보고서에 남김)', () => {
  // openapi PATCH updatePartnerProduction은 계약·생성 호출이 있지만 core-svc에 처리기가 없다. 화면은 그 경로를 부르지 않고 실제 값만 보여 준다.
  assert.doesNotMatch(live, /updatePartnerProduction/);
  assert.match(live, /등록 정보 저장은 서버의 공연 수정 경로가 열린 뒤에/);
});
