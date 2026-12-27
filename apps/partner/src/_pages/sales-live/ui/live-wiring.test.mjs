// SCR-026 실제 API 배선. UUID 공연+?state= 없음에서만 라이브를 고르고, 미리보기 보드는 그대로 남는지 본다.
// 값 매핑·상태 판정은 model/live.test.mjs와 model/live-poll.test.mjs가 순수 함수로 보고, 여기서는 파일 사이 연결만 본다.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);

const pageUrl = new URL('./SalesLivePage.tsx', import.meta.url);
const liveUrl = new URL('./LiveSalesPage.tsx', import.meta.url);
const hookUrl = new URL('./use-live-snapshot.ts', import.meta.url);
const previewUrl = new URL('./PreviewSalesLive.tsx', import.meta.url);
const read = (url) => readFileSync(url, 'utf8');
/** 미리보기만 쓰는 화면 파일. 이 밖의 ui 파일은 모두 실제 경로다 */
const PREVIEW_ONLY = ['PreviewSalesLive.tsx', 'HeatGrid.tsx'];
const liveScreenUrls = readdirSync(new URL('./', import.meta.url))
  .filter((f) => /\.tsx?$/.test(f) && !PREVIEW_ONLY.includes(f))
  .map((f) => new URL(f, import.meta.url));

test('SCR-026 ⑤ UUID+?state= 없음이면 실제 경로, ?state= 미리보기는 그대로다', () => {
  assert.equal(existsSync(liveUrl), true, 'LiveSalesPage.tsx가 없다');
  assert.equal(existsSync(hookUrl), true, 'use-live-snapshot.ts가 없다');
  assert.equal(existsSync(previewUrl), true, 'PreviewSalesLive.tsx가 없다');

  const page = read(pageUrl);
  assert.match(page, /salesLiveModeOf/);
  assert.match(page, /LiveSalesPage/);
  assert.match(page, /PreviewSalesLive/);
  assert.match(page, /readParam\(sp, 'round'\)/, '고른 회차를 실제 경로에 넘긴다');
});

test('SCR-026 ⑤ 미리보기 보드와 상태 전환기, 목업 숫자를 지우지 않는다', () => {
  const preview = read(previewUrl);
  for (const token of ['TILES', 'TILES_XL', 'MINUTE_SALES', 'CHART_SUMMARY', 'PreviewStateSwitcher', 'LIVE_STATES', 'HeatGrid']) {
    assert.match(preview, new RegExp(token), `${token}가 미리보기에서 사라졌다`);
  }
  assert.match(preview, /requireProduction/, '목업 공연 문맥');
});

test('SCR-026 실제 경로는 목업 상수·목업 공연을 쓰지 않는다', () => {
  for (const url of liveScreenUrls) {
    const src = read(url);
    for (const mock of ['TILES', 'MINUTE_SALES', 'AS_OF', 'requireProduction']) {
      assert.equal(src.includes(mock), false, `${url.pathname}에 목업 ${mock}이 남았다`);
    }
  }
});

test('SCR-026 ②③④ 라이브 화면이 회차·집계 API, 1분 폴링, 오류·재시도를 잇는다', () => {
  const live = liveScreenUrls.map(read).join('\n');
  assert.match(live, /useProductionDetail\(productionId\)/, '회차·판매 상태를 실제 API에서 받는다');
  assert.match(live, /useLiveSnapshot/);
  assert.match(live, /freshnessOf/);
  assert.match(live, /roundsOf/);
  assert.match(live, /liveValuesOf/);
  assert.match(live, /TileSkeletons/, '첫 집계 전에는 타일 스켈레톤을 그린다');
  assert.match(live, /state\.loading/, '첫 로딩과 갱신을 가른다');
  assert.match(live, /TileGroups/, '성공하면 마지막 값을 타일로 그린다');
  assert.match(live, /role="alert"/, '오류를 알림으로 보인다');
  assert.match(live, /disabled=\{state\.fetching\}/, '조회 중 수동 새로고침을 잠근다');
  assert.match(live, /새로고침/);
  assert.match(live, /다시 확인/);

  const hook = read(hookUrl);
  // 주기·숨긴 탭·떠나면 멈춤은 live-queries.test.mjs가 화면을 열어 본다
  assert.match(hook, /liveSnapshotQuery\(/);
  assert.match(hook, /refetchInterval: livePollDelay\(isVisible\)/);

  // 화면은 사용자가 준 HTML을 넣지 않는다
  for (const url of [...liveScreenUrls, previewUrl]) assert.equal(/dangerouslySetInnerHTML|innerHTML/.test(read(url)), false);
});
