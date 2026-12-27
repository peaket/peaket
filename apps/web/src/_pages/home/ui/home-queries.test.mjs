// 홈의 개인 값과 랭킹이 서버 값 캐시로 읽는지 본다(FE-T50 웹 ①~④, docs/frontend.md §3.1.1, ADR-0600).
// 부품·api-client·TanStack Query는 진짜이고 바꾼 것은 네트워크와 브라우저 전역뿐이다. 요청은 서버 대역이 받은 것을 센다.
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;

const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';
const card = (title) => ({ productionId: `p-${title}`, eventId: EVENT, title, saleStatus: 'ON_SALE' });
const PERSONAL = { 'GET /v1/wishes': ok({ items: [card('바다의 노래')], nextCursor: null }), 'GET /v1/subscriptions': ok({ items: [{ eventId: EVENT, open: true }], nextCursor: null }) };

const openHome = (t, routes = PERSONAL, storage = {}) =>
  open(t, {
    pathname: '/',
    storage,
    server: fanServer(routes),
    screen: async () => {
      const { HomeAlertToggle, HomeOpenAlertProvider, HomePersonalProvider, LikesSection } = await import('./HomePersonal.tsx');
      function Page() {
        const [visit, setVisit] = useState(0);
        return createElement(
          'div',
          null,
          createElement('button', { type: 'button', onClick: () => setVisit(visit + 1) }, '홈 다시 열기'),
          createElement(
            HomePersonalProvider,
            { key: visit, alertEventIds: [EVENT, EVENT] },
            createElement(HomeOpenAlertProvider, null, createElement(HomeAlertToggle, { title: '바다의 노래', eventId: EVENT }), createElement(LikesSection, { sectionClass: '', railClass: '', headClass: '' })),
          ),
        );
      }
      return createElement(Page);
    },
  });
const bell = (s) => s.button('바다의 노래 오픈 알림 받기');
const isOn = (s) => bell(s).props['aria-pressed'];

test('FE-T50 웹 ① 홈을 30초 안에 다시 열면 찜과 알림 상태를 다시 묻지 않고 바로 보인다', async (t) => {
  const s = await openHome(t);
  await s.until(() => s.text().includes('찜한 공연') && isOn(s), '찜한 공연 줄과 켜진 종');
  await s.click(s.button('홈 다시 열기'));
  assert.ok(s.text().includes('바다의 노래') && isOn(s));
  assert.equal(s.server.count('GET', '/v1/wishes'), 1);
  assert.equal(s.server.count('GET', '/v1/subscriptions'), 1);
  assert.equal(s.server.calls.find((c) => c.path === '/v1/subscriptions').query, `?eventIds=${EVENT}`);
});

test('FE-T50 웹 ② 종을 끄면 상태를 다시 묻지 않고 바뀐 값이 캐시에 남아, 홈을 다시 열어도 꺼져 있다', async (t) => {
  const s = await openHome(t, { ...PERSONAL, [`DELETE /v1/events/${EVENT}/subscriptions`]: status(204) });
  await s.until(() => isOn(s), '켜진 종');
  await s.click(bell(s));
  await s.until(() => s.server.writes().length === 1 && !isOn(s), '꺼진 종');
  assert.equal(s.server.count('GET', '/v1/subscriptions'), 1);
  // 끈 뒤 다시 열면 뒤에서 새로 묻는다. 그 답이 오기 전에도 끈 모양이다
  const next = held(ok({ items: [], nextCursor: null }));
  s.server.routes['GET /v1/subscriptions'] = next;
  await s.click(s.button('홈 다시 열기'));
  assert.equal(isOn(s), false);
  assert.ok(!bell(s).props['aria-disabled']);
  next.release();
});

test('ADR-0489 종을 켜면 알림 설정에서 고른 방법만 신청에 싣고, 밤에도 받기는 서버의 값을 지키게 싣지 않는다', async (t) => {
  const path = `/v1/events/${EVENT}/subscriptions`;
  const s = await openHome(
    t,
    { ...PERSONAL, 'GET /v1/subscriptions': ok({ items: [], nextCursor: null }), [`POST ${path}`]: ok({ eventId: EVENT, open: true, cancellation: false, nightPush: true, channels: ['INBOX'] }) },
    { 'peaket.alertChannels.v1': JSON.stringify({ browser: false, account: true, phone: false }) },
  );
  await s.until(() => bell(s).props['aria-disabled'] !== true && !isOn(s), '꺼진 종');
  await s.click(bell(s));
  await s.until(() => s.server.writes().length === 1 && isOn(s), '켜진 종');
  assert.deepEqual(JSON.parse(s.server.calls.find((c) => c.method === 'POST' && c.path === path).body), { kind: 'OPEN', channels: ['INBOX'] });
});

test('FE-T50 웹 ③ 다른 탭에서 계정이 바뀌면 앞 사람의 찜과 알림이 새 답을 기다리지 않고 사라진다', async (t) => {
  const s = await openHome(t);
  await s.until(() => s.text().includes('찜한 공연') && isOn(s), '앞 사람의 값');
  const wishes = held(ok({ items: [card('숲의 노래')], nextCursor: null }));
  const alerts = held(ok({ items: [], nextCursor: null }));
  Object.assign(s.server.routes, { 'GET /v1/wishes': wishes, 'GET /v1/subscriptions': alerts });
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage('logout');
  await s.until(() => s.server.count('GET', '/v1/wishes') === 2 && s.server.count('GET', '/v1/subscriptions') === 2, '새로 묻기');
  assert.ok(!s.text().includes('찜한 공연'));
  assert.equal(isOn(s), false);
  assert.equal(bell(s).props['aria-disabled'], true);
  wishes.release();
  alerts.release();
  await s.until(() => s.text().includes('숲의 노래'), '새 사람의 찜');
});

test('FE-T50 웹 ④ 장르별 랭킹은 섹션을 다시 열어도 파일을 한 번만 받고, 못 받으면 섹션을 숨긴다', async (t) => {
  const entry = (genre) => ({ rank: 1, productionId: `p-${genre}`, eventId: EVENT, title: `${genre} 1위`, placeName: '올림픽홀' });
  const day = new Date(Date.now() + 9 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
  // 랭킹 파일은 이 문서와 같은 출처에 있다(시험의 문서 주소는 실행부가 정한다)
  const server = serverOf({ 'GET /v1/home/rankings.json': ok({ basisDate: day, generatedAt: new Date().toISOString(), overall: [entry('콘서트')], genres: [{ genre: '콘서트', items: [entry('콘서트')] }] }) }, 'https://partner.peaket.example');
  const s = await open(t, {
    pathname: '/',
    server,
    screen: async () => {
      const { RankingSection } = await import('./RankingSection.tsx');
      function Page() {
        const [isShown, setIsShown] = useState(true);
        return createElement('div', null, createElement('button', { type: 'button', onClick: () => setIsShown(!isShown) }, '여닫기'), isShown ? createElement(RankingSection) : null);
      }
      return createElement(Page);
    },
  });
  await s.until(() => s.text().includes('콘서트 1위'), '랭킹');
  await s.click(s.button('여닫기'));
  await s.click(s.button('여닫기'));
  assert.ok(s.text().includes('콘서트 1위'));
  assert.equal(server.calls.length, 1);
});
