// 소명 화면이 제한·소명을 서버 값 캐시로 읽는지 본다(FE-T50 웹 ㊱·㊲, SCR-042, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const CASE = '0190f3a1-7c2e-7a00-8000-00000000c001';
const ROUTES = { 'GET /v1/booking-restrictions/me': ok({ restricted: false }), 'GET /v1/appeals': ok({ items: [], nextCursor: null }) };
const openAppeal = (t, routes = {}) =>
  open(t, {
    pathname: `/my/appeals/${CASE}`,
    server: fanServer({ ...ROUTES, ...routes }),
    screen: async () => {
      const { AppealLive } = await import('./AppealLive.tsx');
      return createElement(AppealLive, { id: CASE });
    },
  });

test('FE-T50 웹 ㊱ 내 요청이 아니면 열람을 남기지 않고, 창을 오가도 다시 묻지 않는다', async (t) => {
  const s = await openAppeal(t, { 'GET /v1/fraud-appeal-requests': ok({ items: [], nextCursor: null }) });
  await s.until(() => s.text().includes('내 소명 요청이 아닙니다'), '없는 요청');
  await s.show(false);
  await s.show(true);
  assert.deepEqual(s.server.writes(), []);
  assert.equal(s.server.calls.length, 3);
});

test('FE-T50 웹 ㊲ 못 읽으면 까닭과 [다시 시도]를 보이고, 다시 읽으면 화면이 열린다', async (t) => {
  const s = await openAppeal(t, { 'GET /v1/appeals': status(500), 'GET /v1/fraud-appeal-requests': ok({ items: [], nextCursor: null }) });
  await s.until(() => s.buttons('다시 시도').length === 1, '실패 안내');
  s.server.routes['GET /v1/appeals'] = ROUTES['GET /v1/appeals'];
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('내 소명 요청이 아닙니다'), '열린 화면');
});
