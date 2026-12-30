// SCR-021 등록 정보 수정의 배선 시험(openapi GET·PATCH /v1/partner/productions/{productionId}, d5 §6.4, ADR-0198 결정 1).
// 소스로 확인한다: 실제 UUID는 서버 GET, 목업·?state=는 지금 보드, 404/5xx 갈래, 바뀐 칸만 PATCH, GET ETag의 If-Match, 저장 결과 갈래.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';
import { PARTNER_API_SOURCE } from '../../../shared/lib/test-partner-api-source.mjs';

register('../../../shared/lib/render.test.resolve.mjs', import.meta.url);
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { EditProductionForm } = await import('./live/EditProductionForm.tsx');

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const page = read('./EventWizardPage.tsx');
/** 실제 화면을 이루는 원본: 읽기와 여닫기, 작업대와 그 조각, 입력과 저장의 훅. 폼(EditProductionForm)은 따로 본다 */
const live = ['./LiveEditProduction.tsx', './live/EditWorkspace.tsx', './live/EditHeader.tsx', './live/EditSaveNotice.tsx', './live/UnreadProduction.tsx', '../model/use-edit-form.ts'].map(read).join('\n');
const form = read('./live/EditProductionForm.tsx');
const api = PARTNER_API_SOURCE;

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
  assert.match(live, /productionWithEtagQuery\(productionId\)/);
  assert.match(live, /problemOf\(error\)/);
  assert.match(live, /kind === 'notfound'/);
  assert.match(live, /kind === 'login'/);
  assert.match(live, /다시 시도/);
  assert.match(live, /traceId/);
  assert.doesNotMatch(live, /\bfetch\s*\(/);
});

test('SCR-021 수정 ⑦ 실제 화면은 바뀐 칸만 PATCH하고 GET의 ETag를 If-Match로 넘긴다', () => {
  // GET은 send로 읽어 ETag를 보관하고, 저장은 그 ETag(없으면 같은 판)를 If-Match로 쓴다
  assert.match(api, /OPERATIONS\.getPartnerProduction/);
  assert.match(api, /send<PartnerProductionOverview>\(OPERATIONS\.getPartnerProduction/);
  assert.match(api, /r\.headers\.get\('etag'\)/);
  assert.match(api, /OPERATIONS\.updatePartnerProduction/);
  assert.match(api, /ifMatch: opts\.ifMatch/);
  assert.match(api, /signal: opts\.signal/);
  assert.match(api, /timeoutMs: 20_000/);
  assert.match(live, /productionWithEtagQuery\(productionId\)/);
  assert.match(live, /changedFields\(opened\.baseline, form\)/);
  assert.match(live, /updatePartnerProduction\(productionId, body, \{ ifMatch: ifMatchOf\(opened\.etag, opened\.version\) \}\)/);
  // 옛 안내("서버 경로가 열린 뒤 저장")는 더 이상 없다
  assert.doesNotMatch(live, /등록 정보 저장은 서버의 공연 수정 경로가 열린 뒤에/);
});

test('SCR-021 수정 ⑫ 저장 성공·412·428·409·400·401·5xx를 화면이 구분해 보인다', () => {
  // 성공: 응답의 새 ETag와 본문으로 갱신하고 저장됨을 알린다
  assert.match(live, /startFrom\(next\)/);
  assert.match(live, /openedOf\(served\)/);
  assert.match(live, /openedOf = [^;]*\{ baseline: draftOf\(detail\), etag, version: detail\.version \}/);
  assert.match(live, /setOpened\(reopened\)/);
  assert.match(live, /setForm\(reopened\.baseline\)/);
  assert.match(live, /setSaved\(true\)/);
  assert.match(form, /저장됨/);
  // 실패: 모델이 가른 갈래와 안내 단추(다시 불러오기·다시 저장·로그인)
  assert.match(live, /saveProblemOf\(e, changed, wasLost\)/);
  assert.match(live, /다시 불러오기/);
  assert.match(live, /다시 저장/);
  assert.match(live, /traceId/);
  assert.match(live, /로그인하기/);
  // 저장 중 연타 금지와 입력 검사
  assert.match(form, /disabled=\{!dirty \|\| busy\}/);
  assert.match(live, /const placeLocked = detail\.hasApprovalHistory;/);
  assert.match(live, /useEditForm\(\{ productionId, start, placeLocked, onReread \}\)/);
  assert.match(live, /validateEditDraft\(form, \{ placeLocked, changed: fields \}\)/);
});

test('SCR-021 수정 ⑬ 편집 폼은 재승인 대상이 아닌 등록 정보 칸만 다루고, 승인 이력이 있으면 공연장을 잠근다', () => {
  // 칸 이름은 그린 화면에서 본다. 등록 위저드와 함께 쓰는 부품(FEAT-partner-wizard-input I-4)으로 옮겨도 칸이 있어야 한다
  const draft = { title: '겨울 콘서트', genre: '콘서트', ageRating: '', runningMinutes: '', place: null, artists: [], aliases: [], producer: '피켓 기획', notice: '', description: null };
  const on = { onUpdate() {}, onSave() {}, onReset() {}, onSearchError() {} };
  const html = (placeLocked) =>
    renderToStaticMarkup(createElement(EditProductionForm, { detail: { place: null, requestedPlace: null }, draft, placeLocked, errors: [], changedCount: 0, dirty: false, busy: false, saved: false, ...on }));
  const labels = [...html(false).matchAll(/<(label|legend|span) [^>]*class="label"[^>]*>([^<]*)/g)].map((m) => m[2].trim());
  for (const label of ['공연명', '장르', '관람 연령', '러닝타임', '공연장', '아티스트', '다른 이름', '기획사·제작사', '공연 설명', '안내 사항']) {
    assert.ok(labels.some((l) => l.startsWith(label)), `${label} 칸이 없다: ${labels}`);
  }
  assert.match(live, /placeLocked=\{placeLocked\}/);
  assert.match(html(true), /공연장을 바꿀 수 없습니다/);
  assert.doesNotMatch(html(false), /공연장을 바꿀 수 없습니다/);
  // 이미지와 회차는 이 화면의 다른 부품이 저장한다(ADR-0507 결정 4, WI-18·WI-19). 이 폼은 좌석맵·판매 정책만 다른 화면으로 넘긴다
  assert.match(html(false), /좌석맵·판매 정책은 각자 화면/);
  assert.doesNotMatch(html(false), /(회차|이미지)[^<]*좌석맵·판매 정책은 각자 화면/);
  assert.doesNotMatch(live, /회차 수정은 각 회차 경로가 맡습니다/);
  // 폼은 회차·이미지 저장 경로를 직접 부르지 않고, 화면 전체가 좌석맵·판매 정책 저장 경로를 부르지 않는다(ADR-0198 결정 1)
  assert.doesNotMatch(form, /updatePartnerEvent|PartnerProductionImage/);
  assert.doesNotMatch(live + form, /putPartnerProductionSeatmap|putPartnerSalePolicy/);
});
