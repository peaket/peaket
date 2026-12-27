// 알림 받는 방법 화면을 눌러 본다(SCR-017 하위, ADR-0489·0557, FR-004·FR-018).
// 부품은 진짜이고 바꾼 것은 네트워크와 브라우저 전역뿐이다. 신청에 실리는지는 홈의 종 시험(home-queries.test.mjs)이 본다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const KEY = 'peaket.alertChannels.v1';
const openPage = (t, storage = {}) =>
  open(t, {
    pathname: '/my/settings/notifications',
    storage,
    server: fanServer({ 'GET /v1/identity/me': status(401, 'unauthorized') }),
    screen: async () => {
      const { SettingsNotificationsPage } = await import('./SettingsNotificationsPage.tsx');
      return createElement(SettingsNotificationsPage);
    },
  });
const box = (s, id) => s.all((n) => n.id === id)[0];
const saved = (s) => JSON.parse(s.localStorage.getItem(KEY));

test('ADR-0489 처음에는 브라우저·계정 알림이 켜져 있고, 끄면 바로 저장된다', async (t) => {
  const s = await openPage(t);
  assert.equal(box(s, 'noti-browser').props.checked, true);
  assert.equal(box(s, 'noti-account').props.checked, true);
  await s.check(box(s, 'noti-browser'), false);
  assert.equal(box(s, 'noti-browser').props.checked, false);
  assert.deepEqual(saved(s), { browser: false, account: true, phone: false });
});

test('ADR-0489 다시 열면 저장한 값으로 보인다', async (t) => {
  const s = await openPage(t, { [KEY]: JSON.stringify({ browser: false, account: true, phone: false }) });
  await s.until(() => box(s, 'noti-browser').props.checked === false, '저장한 값');
  assert.equal(box(s, 'noti-account').props.checked, true);
});

test('ADR-0489 마지막 하나는 끌 수 없고 까닭을 알리며, 다른 것을 켜면 안내가 사라진다', async (t) => {
  const s = await openPage(t, { [KEY]: JSON.stringify({ browser: false, account: true, phone: false }) });
  await s.until(() => box(s, 'noti-browser').props.checked === false, '저장한 값');
  await s.check(box(s, 'noti-account'), false);
  assert.ok(s.alerts().includes('알림을 받을 방법을 하나 이상 골라 주세요'));
  assert.equal(box(s, 'noti-account').props.checked, true);
  assert.deepEqual(saved(s), { browser: false, account: true, phone: false });
  await s.check(box(s, 'noti-browser'), true);
  assert.ok(!s.alerts().includes('알림을 받을 방법을 하나 이상 골라 주세요'));
});

test('ADR-0557 문자를 보내지 않으므로 휴대폰 알림 칸을 보이지 않는다', async (t) => {
  const s = await openPage(t);
  assert.equal(box(s, 'noti-phone'), undefined);
});
