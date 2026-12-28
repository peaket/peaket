// F-05-9-t2-t1: K10 대역 API의 '큐 비움 보고' 길 시험(F-05, O-T40, F-05-12).
// 계획: docs/review/plans/F-08-t1-2026-12-11.md §3.1 ②. 계약: docs/api/openapi.yaml
// `PUT /v1/scanner/queue-reports/{eventId}`(본문 pendingUploads, 204, 415, 400).
//
// 이 시험은 제품 스캐너 앱을 띄우지 않는다. 대역 API(fixture.mjs fakeApi)를 빈 페이지에 걸고
// 실제 fetch로 경로·메서드·본문 검사를 본다. 제품 흐름(O-T40 3회)은 측정 창이 이 대역을 쓴다.
//
// 실행(tools/web-checks): corepack pnpm run scanner-t1
//   또는 corepack pnpm exec playwright test -c playwright.scanner-t1.config.mjs
import { expect, test } from '@playwright/test';
import { SCANNER_API } from '../mocks/scanner-api.mjs';
import { EVENT, fakeApi } from './fixture.mjs';

/** 대역 API에 실제 요청을 보낸다(빈 페이지의 fetch, 라우트가 가로챈다) */
async function send(page, { method = 'PUT', eventId = EVENT, contentType = 'application/json', body } = {}) {
  return page.evaluate(
    async ({ api, method, eventId, contentType, body }) => {
      const headers = contentType === null ? {} : { 'content-type': contentType };
      const res = await fetch(`${api}/v1/scanner/queue-reports/${eventId}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body }),
      });
      return { status: res.status, text: await res.text() };
    },
    { api: SCANNER_API, method, eventId, contentType, body },
  );
}

test.beforeEach(async ({ page }) => {
  await page.setContent('<!doctype html><html lang="ko"><body><p>대역 API 시험</p></body></html>');
});

test('F08T1 ②-1 큐 비움 보고(PUT)가 204로 지나가고 eventId·pendingUploads가 대역 기록에 남는다', async ({ page }) => {
  const log = await fakeApi(page, { tickets: [] });
  const r = await send(page, { body: JSON.stringify({ pendingUploads: 3 }) });
  expect(r.status).toBe(204);
  expect(r.text).toBe('');
  expect(log.queueReports).toHaveLength(1);
  expect(log.queueReports[0]).toMatchObject({ eventId: EVENT, pendingUploads: 3 });
  expect(Number.isFinite(log.queueReports[0].at)).toBe(true);
  expect(log.unknownPaths, `예상 밖 경로: ${log.unknownPaths.join(', ')}`).toEqual([]);
});

test('F08T1 ②-2 잘못된 Content-Type은 415, 잘못된 본문은 400으로 거절하고 기록하지 않는다', async ({ page }) => {
  const log = await fakeApi(page, { tickets: [] });
  const cases = [
    ['Content-Type text/plain', { contentType: 'text/plain', body: JSON.stringify({ pendingUploads: 1 }) }, 415],
    ['본문이 JSON이 아님', { body: '{pendingUploads:' }, 400],
    ['pendingUploads 없음', { body: JSON.stringify({}) }, 400],
    ['pendingUploads 음수', { body: JSON.stringify({ pendingUploads: -1 }) }, 400],
    ['pendingUploads 정수가 아님', { body: JSON.stringify({ pendingUploads: 1.5 }) }, 400],
    ['pendingUploads 문자열', { body: JSON.stringify({ pendingUploads: '1' }) }, 400],
    ['본문이 배열', { body: JSON.stringify([{ pendingUploads: 1 }]) }, 400],
  ];
  for (const [where, input, status] of cases) {
    const r = await send(page, input);
    expect(r.status, where).toBe(status);
  }
  expect(log.queueReports).toEqual([]);
  expect(log.unknownPaths).toEqual([]);

  // PUT이 아닌 메서드는 204가 아니고 기록도 남기지 않는다. 길이 없음을 404로 숨기지 않는다
  const post = await send(page, { method: 'POST', body: JSON.stringify({ pendingUploads: 1 }) });
  expect([404, 405]).toContain(post.status);
  expect(log.queueReports).toEqual([]);
  expect(log.unknownPaths).toEqual([]);
});

test('F08T1 ②-3 비우기 보고를 0·2·0처럼 여러 번 보내도 모두 204이고 예상 밖 경로는 0건이다', async ({ page }) => {
  const log = await fakeApi(page, { tickets: [] });
  for (const n of [0, 2, 0]) {
    const r = await send(page, { body: JSON.stringify({ pendingUploads: n }) });
    expect(r.status).toBe(204);
  }
  expect(log.queueReports.map((x) => x.pendingUploads)).toEqual([0, 2, 0]);
  expect(log.unknownPaths).toEqual([]);
});
