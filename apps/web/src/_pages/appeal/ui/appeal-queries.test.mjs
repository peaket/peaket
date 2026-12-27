// 소명 화면이 제한·소명을 서버 값 캐시로 읽는지 본다(FE-T50 웹 ㊱·㊲, SCR-042, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const CASE = '0190f3a1-7c2e-7a00-8000-00000000c001';
const ROUTES = { 'GET /v1/booking-restrictions/me': ok({ restricted: false }), 'GET /v1/appeals': ok({ items: [], nextCursor: null }), 'GET /v1/reclaim-appeal-requests': ok({ items: [], nextCursor: null }) };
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
  assert.equal(s.server.calls.length, 4);
});

test('FE-T50 웹 ㊲ 못 읽으면 까닭과 [다시 시도]를 보이고, 다시 읽으면 화면이 열린다', async (t) => {
  const s = await openAppeal(t, { 'GET /v1/appeals': status(500), 'GET /v1/fraud-appeal-requests': ok({ items: [], nextCursor: null }) });
  await s.until(() => s.buttons('다시 시도').length === 1, '실패 안내');
  s.server.routes['GET /v1/appeals'] = ROUTES['GET /v1/appeals'];
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('내 소명 요청이 아닙니다'), '열린 화면');
});

const RECLAIM = (over = {}) => ({ requestId: CASE, eventId: CASE, ticketId: CASE, seatLabel: 'R구역 12열 7번', dueAt: new Date(Date.now() + 5 * 3_600_000).toISOString(), status: 'OPEN', ...over });
const reclaims = (over) => ({ 'GET /v1/reclaim-appeal-requests': ok({ items: [RECLAIM(over)], nextCursor: null }) });

test('SCR-042 회수 예고는 좌석과 기한을 보이고, 소명을 RECLAIM으로 내면 접수된 상태가 보인다(ADR-0623)', async (t) => {
  const made = { appealId: 'a1', kind: 'RECLAIM', targetId: CASE, status: 'SUBMITTED', result: null, caseId: null, submittedAt: new Date().toISOString(), decidedAt: null };
  const s = await openAppeal(t, { ...reclaims(), 'POST /v1/appeals': ok(made, 201), 'GET /v1/appeals/a1': ok(made) });
  await s.until(() => s.text().includes('양도 회수 예고'), '예고');
  assert.match(s.text(), /R구역 12열 7번/);
  await s.click(s.all((n) => n.tag === 'textarea')[0]);
  await s.type('친구에게 받았습니다');
  await s.click(s.button('제출'));
  await s.until(() => s.text().includes('소명을 제출했습니다'), '접수');
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'POST').body), { kind: 'RECLAIM', targetId: CASE, body: '친구에게 받았습니다' });
  assert.match(s.text(), /결과는 입장이 시작되기 전에 알려 드립니다/);
});

test('SCR-042 회수 예고의 기한이 지나면 낼 수 없고, 소명 없이 끝나면 결과를 보인다(ADR-0623)', async (t) => {
  const late = await openAppeal(t, reclaims({ dueAt: '2026-01-01T00:00:00.000Z' }));
  await late.until(() => late.text().includes('기한이 지났습니다'), '기한 지남');
  assert.equal(late.buttons('제출').length, 0);
});

test('SCR-042 소명하지 않은 회수가 끝나면 결과를 보인다(ADR-0623)', async (t) => {
  const s = await openAppeal(t, reclaims({ status: 'RECLAIMED' }));
  await s.until(() => s.text().includes('회수됨'), '결과');
  assert.match(s.text(), /결제한 분에게 표가 돌아갔습니다/);
});
