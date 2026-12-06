// 파트너 API 대역의 순수 응답 시험(CIFIX-WB ⑦, F-07-12 SCR-062, 소유자 결정 H-4).
// 대역은 Lighthouse 검사 브라우저에만 붙는 시험 자료다. 목록·할 일은 200과 CORS 머리, OPTIONS는 204, 모르는 경로는 503으로 닫는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOME_PAGE, HOME_TODO, PARTNER_API_ORIGIN, corsHeaders, partnerResponse } from './partner-home.mjs';

const ORIGIN = 'http://127.0.0.1:4102';

test('CIFIX-WB ⑦ F-07-12 대역은 목록·할 일에 200과 CORS 머리(요청 Origin·credentials)를 준다', () => {
  for (const [path, body] of [
    ['/v1/partner/productions', HOME_PAGE],
    ['/v1/partner/todo-summary', HOME_TODO],
  ]) {
    const res = partnerResponse({ method: 'GET', path, origin: ORIGIN });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers['access-control-allow-origin'], ORIGIN, path);
    assert.equal(res.headers['access-control-allow-credentials'], 'true', path);
    assert.equal(res.headers.vary, 'Origin', path);
    assert.match(res.headers['content-type'], /^application\/json/, path);
    assert.equal(res.headers['cache-control'], 'no-store', path);
    assert.deepEqual(JSON.parse(res.body), body, path);
  }
  assert.equal(HOME_PAGE.items[0].title, 'LUMEN 라이브 공연');
});

test('CIFIX-WB ⑦ F-07-12 OPTIONS는 204와 CORS 머리, 모르는 경로는 503이다', () => {
  const options = partnerResponse({ method: 'OPTIONS', path: '/v1/partner/productions', origin: ORIGIN });
  assert.equal(options.status, 204);
  assert.equal(options.body, undefined);
  assert.equal(options.headers['access-control-allow-origin'], ORIGIN);
  assert.equal(options.headers['access-control-allow-credentials'], 'true');

  const unknown = partnerResponse({ method: 'GET', path: '/v1/partner/not-stubbed', origin: ORIGIN });
  assert.equal(unknown.status, 503);
  assert.equal(unknown.headers['access-control-allow-origin'], ORIGIN);
  assert.match(unknown.headers['content-type'], /^application\/problem\+json/);
  assert.equal(JSON.parse(unknown.body).status, 503);
});

test('CIFIX-WB ⑦ F-07-12 대역은 요청 Origin을 그대로 돌려주고 출처가 없으면 allow-origin을 비운다', () => {
  assert.equal(corsHeaders('https://partner.example')['access-control-allow-origin'], 'https://partner.example');
  assert.equal(corsHeaders(undefined)['access-control-allow-origin'], undefined);
  assert.equal(PARTNER_API_ORIGIN, 'https://partner-api.peaket.example');
});
