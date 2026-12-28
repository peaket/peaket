// 파트너 API 대역의 순수 응답 시험(CIFIX-WB ⑦, F-07-12 SCR-062, 소유자 결정 H-4).
// 대역은 Lighthouse 검사 브라우저에만 붙는 시험 자료다. 목록·할 일은 200과 CORS 머리, OPTIONS는 204, 모르는 경로는 503으로 닫는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerRequest } from '../mocks/msw-route.mjs';
import { HOME_PAGE, HOME_TODO, homeHandlers, PARTNER_API_ORIGIN } from './partner-home.mjs';

const ORIGIN = 'http://127.0.0.1:4102';
const ask = (path, method = 'GET') => answerRequest(new Request(PARTNER_API_ORIGIN + path, { method, headers: { origin: ORIGIN } }), homeHandlers);

test('CIFIX-WB ⑦ F-07-12 대역은 목록·할 일에 200과 CORS 머리(요청 Origin·credentials)를 준다', async () => {
  for (const [path, body] of [
    ['/v1/partner/productions', HOME_PAGE],
    ['/v1/partner/todo-summary', HOME_TODO],
  ]) {
    const res = await ask(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN, path);
    assert.equal(res.headers.get('access-control-allow-credentials'), 'true', path);
    assert.equal(res.headers.get('vary'), 'Origin', path);
    assert.match(res.headers.get('content-type'), /^application\/json/, path);
    assert.equal(res.headers.get('cache-control'), 'no-store', path);
    assert.deepEqual(await res.json(), body, path);
  }
  assert.equal(HOME_PAGE.items[0].title, 'LUMEN 라이브 공연');
});

test('CIFIX-WB ⑦ F-07-12 OPTIONS는 204와 CORS 머리, 모르는 경로는 503이다', async () => {
  const options = await ask('/v1/partner/productions', 'OPTIONS');
  assert.equal(options.status, 204);
  assert.equal(await options.text(), '');
  assert.equal(options.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(options.headers.get('access-control-allow-credentials'), 'true');

  const unknown = await ask('/v1/partner/not-stubbed');
  assert.equal(unknown.status, 503);
  assert.equal(unknown.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(unknown.headers.get('content-type'), /^application\/problem\+json/);
  assert.equal((await unknown.json()).status, 503);
});
