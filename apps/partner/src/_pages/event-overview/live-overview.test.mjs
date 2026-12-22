// F-07-12 SCR-063 배선(AC-06, TR-03). UUID 공연이고 ?state=가 없을 때만 라이브 경로를 고르며,
// 목업 `requireProduction`보다 먼저 분기한다. 값·상태 렌더는 live-view.test.mjs가 본다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../shared/lib/test-ts-resolve.mjs', import.meta.url);

const pageUrl = new URL('./ui/EventOverviewPage.tsx', import.meta.url);
const liveUrl = new URL('./ui/LiveEventOverview.tsx', import.meta.url);
const viewUrl = new URL('./ui/live-view.ts', import.meta.url);
const page = () => readFileSync(pageUrl, 'utf8');
const live = () => readFileSync(liveUrl, 'utf8');
const UUID = '0190f3a1-7c2e-7a00-8000-000000000301';

test('F-07-12 AC-06 UO-13 UUID+?state= 없음에서만 라이브를 고르고 목업 분기보다 먼저 본다', async () => {
  assert.equal(existsSync(liveUrl), true, 'LiveEventOverview.tsx가 없다');
  assert.equal(existsSync(viewUrl), true, 'ui/live-view.ts가 없다');
  const { overviewModeOf } = await import('./model/live.ts');
  assert.equal(overviewModeOf(UUID, {}), 'live');
  assert.equal(overviewModeOf(UUID, { state: '기본' }), 'preview');
  assert.equal(overviewModeOf('evt-lumen-2026', {}), 'preview');
  const src = page();
  assert.match(src, /overviewModeOf/);
  assert.match(src, /LiveEventOverview/);
  assert.ok(src.indexOf('overviewModeOf') < src.indexOf('requireProduction'), '목업 requireProduction보다 먼저 분기해야 한다');
  assert.match(src, /PreviewStateSwitcher/, '?state= 목업 미리보기를 지우면 안 된다');
});

// 개요와 판매자 정보를 부르고 한쪽이 실패해도 다른 쪽을 그리는지는 overview-truth.test.mjs(ET-17 ①②③)가 화면을 열어 본다. 공연은 공용 머리가 읽을 수 있고
// 판매자 정보는 따로 다시 읽으므로, 이 파일이 두 API를 한꺼번에 기다리는 꼴을 더는 요구하지 않는다(FEAT-partner-event-truth-2026-12-23)
test('F-07-12 AC-06 UO-14 라이브 화면·뷰가 HTML을 주입하지 않는다 [ASVS v5.0.0-1.2.1]', () => {
  const src = live();
  const view = readFileSync(viewUrl, 'utf8');
  for (const file of [src, view, page()]) assert.equal(/dangerouslySetInnerHTML|innerHTML/.test(file), false);
});
