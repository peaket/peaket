// F-07-12 SCR-062 배선(AC-05, TR-03). ?state=가 없을 때만 라이브 경로를 고르고,
// 라이브 화면이 HTML을 주입하지 않는지 본다. 값·상태 렌더는 live-view.test.mjs가 본다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../shared/lib/test-ts-resolve.mjs', import.meta.url);

const pageUrl = new URL('./ui/PartnerHomePage.tsx', import.meta.url);
const liveUrl = new URL('./ui/LivePartnerHome.tsx', import.meta.url);
const viewUrl = new URL('./ui/live-view.ts', import.meta.url);
const page = () => readFileSync(pageUrl, 'utf8');
const live = () => readFileSync(liveUrl, 'utf8');

test('F-07-12 AC-05 UH-13 ?state=가 없으면 라이브, 있으면 목업 미리보기를 고른다', async () => {
  assert.equal(existsSync(liveUrl), true, 'LivePartnerHome.tsx가 없다');
  assert.equal(existsSync(viewUrl), true, 'ui/live-view.ts가 없다');
  const { homeModeOf } = await import('./model/live.ts');
  assert.equal(homeModeOf({}), 'live');
  assert.equal(homeModeOf({ state: undefined }), 'live');
  assert.equal(homeModeOf({ state: '목록' }), 'preview');
  const src = page();
  assert.match(src, /homeModeOf/);
  assert.match(src, /LivePartnerHome/);
  assert.match(src, /PreviewStateSwitcher/, '?state= 목업 미리보기를 지우면 안 된다');
});

// 두 API를 부르고 한쪽이 실패해도 다른 쪽을 그리는지는 home-list.test.mjs(ET-16 ①②)가 화면을 열어 본다. 목록과 할 일을 따로 다시 읽게 되어
// 한꺼번에 기다리는 꼴(Promise.allSettled)을 더는 요구하지 않는다(FEAT-partner-event-truth-2026-12-23)
test('F-07-12 AC-05 UH-14 라이브 화면·뷰가 HTML을 주입하지 않는다 [ASVS v5.0.0-1.2.1]', () => {
  const src = live();
  const view = readFileSync(viewUrl, 'utf8');
  for (const file of [src, view, page()]) assert.equal(/dangerouslySetInnerHTML|innerHTML/.test(file), false);
});
