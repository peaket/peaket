// SCR-037 실제 API 배선. UUID 공연+?state= 없음에서만 라이브를 고르고, ?state= 미리보기 보드는 그대로 남는지 본다.
// 값 매핑은 model/ops-view.test.mjs, 주기 조회는 model/ops-poll.test.mjs가 순수 함수로 보고, 여기서는 파일 사이 연결만 본다.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const pageUrl = new URL('./FieldStaffPage.tsx', import.meta.url);
const liveUrl = new URL('./LiveFieldStaffPage.tsx', import.meta.url);
const opsUrl = new URL('./LiveOpsPanel.tsx', import.meta.url);
const hooksUrl = new URL('./use-live-ops.ts', import.meta.url);
const panelUrl = new URL('./OpsPanel.tsx', import.meta.url);
const read = (url) => readFileSync(url, 'utf8');
/** 미리보기만 쓰는 화면 파일. 이 밖의 ui 파일은 모두 실제 경로다 */
const PREVIEW_ONLY = ['FieldStaffPage.tsx', 'StaffPanel.tsx', 'Dialogs.tsx'];
const liveScreenUrls = readdirSync(new URL('./', import.meta.url))
  .filter((f) => /\.tsx?$/.test(f) && !PREVIEW_ONLY.includes(f))
  .map((f) => new URL(f, import.meta.url));

test('SCR-037 ④ UUID+?state= 없음이면 실제 경로, ?state= 미리보기 보드는 그대로다', () => {
  assert.equal(existsSync(liveUrl), true, 'LiveFieldStaffPage.tsx가 없다');
  assert.equal(existsSync(opsUrl), true, 'LiveOpsPanel.tsx가 없다');
  assert.equal(existsSync(hooksUrl), true, 'use-live-ops.ts가 없다');

  const page = read(pageUrl);
  assert.match(page, /fieldStaffModeOf/);
  assert.match(page, /LiveFieldStaffPage/);
  assert.match(page, /readParam\(sp, 'round'\)/, '고른 회차를 실제 경로에 넘긴다');
  assert.match(page, /previewOpsViewOf/);
  assert.match(page, /PreviewStateSwitcher/, '미리보기 상태 전환기를 지우지 않는다');
  assert.match(page, /staffRows/);
  assert.match(page, /placements/);
  const previewModel = read(new URL('../model/ops-preview.ts', import.meta.url));
  assert.match(previewModel, /opsData/, '미리보기 목업은 model/fixtures에 그대로 있다');
});

test('SCR-037 실제 경로는 목업 회차·목업 값을 쓰지 않는다', () => {
  for (const url of liveScreenUrls) {
    const src = read(url);
    for (const mock of ['opsData', 'staffRows', 'requireProduction', 'perf-lumen', "from '../model/fixtures'"]) {
      assert.equal(src.includes(mock), false, `${url.pathname.split('/').at(-1)}에 목업 ${mock}이 남았다`);
    }
  }
});

test('SCR-037 ①⑦ 실제 화면이 gate-status·flags와 회차 UUID를 잇는다', () => {
  const live = read(liveUrl);
  assert.match(live, /useProductionDetail\(productionId\)/, '회차를 실제 공연에서 받는다');
  assert.match(live, /opsRoundsOf/);
  assert.match(live, /value=\{selected\.eventId\}/, '회차 select 값이 eventId(UUID)다');
  assert.match(live, /<LiveStaffPanel eventId=\{selected\.eventId\}/, '스태프 명단도 고른 회차로 부른다');
  assert.match(live, /<LiveOpsPanel eventId=\{selected\.eventId\}/);

  const ops = liveScreenUrls.map(read).join('\n');
  assert.match(ops, /useGateStatus/);
  assert.match(ops, /gateViewOf/);
  assert.match(ops, /flags\.rows/);
  assert.match(ops, /opsStatusFreshnessOf/, '오래된 값을 표시한다');
  assert.match(ops, /이상 표시 더 보기/, '커서 더 보기를 둔다');
  assert.match(ops, /다시 시도/);
  assert.match(ops, /role="alert"/);

  const hooks = read(hooksUrl);
  assert.match(hooks, /gateStatusQuery\(eventId\)/, '현황은 gate-status에서 읽는다');
  assert.match(hooks, /listPartnerEventFlags/, '이상 표시는 flags에서 읽는다');
  // 주기·숨긴 탭·떠나면 멈춤은 poll-queries.test.mjs가 화면을 열어 본다
  assert.match(hooks, /refetchInterval: opsFlagsPoll/);
  assert.match(hooks, /refetchInterval: opsStatusPoll\(isVisible\)/);
  assert.match(hooks, /cursor: pageParam/, '더 보기는 커서를 넘긴다');
  assert.match(hooks, /mergeFlagRows/, '이어 붙일 때 중복을 막는다');
});

test('SCR-037 응답에 없는 값은 OpsPanel이 원천 없음으로 보인다', () => {
  const panel = read(panelUrl);
  assert.match(panel, /const MISSING = '원천 없음'/);
  for (const token of ['r.spareNote', 'r.boothNote', 'view.close.openFlags', 'view.close.overrides', 'view.close.booths', 'view.close.unreported', 'view.sourceNotes.devices', 'view.sourceNotes.zones', 'view.sourceNotes.rejects']) {
    assert.match(panel, new RegExp(token.replaceAll('.', '\\.')), `${token} 자리가 없다`);
  }
  assert.match(panel, /view\.sourceNotes\.readiness/);
  assert.match(panel, /view\.syncAlerts/, '동기화 경보를 응답의 기기 값으로 그린다');
});
