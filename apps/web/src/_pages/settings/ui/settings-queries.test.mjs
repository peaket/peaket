// 계정 설정의 프로필과 선택 동의가 서버 값 캐시로 움직이는지 본다(FE-T50 웹 ㉚~㉜, SCR-017 ④, FR-017, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const PROFILE = '/v1/identity/profile';
const REVIEWS = '/v1/reviews';
const MARKETING = '/v1/identity/consents/MARKETING';
const consent = (kind) => ({ kind, noticeVersion: '2026-11-01', agreedAt: '2026-11-02T00:00:00Z' });
const profile = (over = {}) => ({ nickname: '김피켓', memberCode: 'PK7-42Q9', verified: true, verifiedAt: '2026-10-01T00:00:00Z', phoneMasked: '010-****-5678', verificationExpiresAt: new Date(Date.now() + 200 * 86_400_000).toISOString(), consents: [consent('MARKETING')], ...over });

const openSettings = (t, routes = {}) =>
  open(t, {
    pathname: '/my/settings',
    server: fanServer({ [`GET ${PROFILE}`]: ok(profile()), [`GET ${REVIEWS}`]: ok({ items: [], nextCursor: null }), ...routes }),
    screen: async () => {
      const { SettingsLive } = await import('./SettingsLive.tsx');
      return createElement(SettingsLive, { restricted: false });
    },
  });
const marketing = (s) => s.all((n) => n.id === 'sw-mkt')[0];
const isOn = (s) => marketing(s).props.checked;
const press = (s, next) => s.check(marketing(s), next);

test('FE-T50 웹 ㉚ 광고 수신 동의를 끄면 답을 기다리지 않고 꺼지고, 저장되면 꺼진 채로 남는다. 프로필을 다시 묻지 않는다', async (t) => {
  const saved = held(status(204));
  const s = await openSettings(t, { [`DELETE ${MARKETING}`]: saved });
  await s.until(() => isOn(s), '프로필');
  await press(s, false);
  assert.equal(isOn(s), false);
  await press(s, true);
  assert.equal(s.server.writes().length, 1, '저장 중에는 두 번째 누름을 받지 않는다');
  saved.release();
  await s.until(() => !marketing(s).props.disabled, '저장됨');
  assert.equal(isOn(s), false);
  assert.equal(s.server.count('GET', PROFILE), 1);
});

test('FE-T50 웹 ㉛ 저장이 실패하면 이전 값으로 돌아가고 그 줄에 까닭을 보인다', async (t) => {
  const s = await openSettings(t, { [`DELETE ${MARKETING}`]: status(429, 'rate-limited') });
  await s.until(() => isOn(s), '프로필');
  await press(s, false);
  await s.until(() => s.text().includes('요청이 너무 잦습니다'), '실패 안내');
  assert.equal(isOn(s), true);
});

test('FE-T50 웹 ㉜ 다른 탭에서 계정이 바뀌면 앞 사람의 이름과 번호가 새 답을 기다리지 않고 사라진다', async (t) => {
  const s = await openSettings(t);
  await s.until(() => s.text().includes('김피켓'), '앞 사람의 프로필');
  const next = held(ok(profile({ nickname: '이피켓', phoneMasked: null })));
  s.server.routes[`GET ${PROFILE}`] = next;
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage('logout');
  await s.until(() => s.server.count('GET', PROFILE) === 2, '새로 묻기');
  assert.ok(!/김피켓|010-\*{4}/.test(s.text()));
  next.release();
  await s.until(() => s.text().includes('이피켓'), '새 사람의 프로필');
});

test('ADR-0631 ⑤-1 본인확인의 유효기간을 보이고, 번호는 바꾸기만 있다', async (t) => {
  const s = await openSettings(t);
  await s.until(() => s.text().includes('유효기간'), '유효한 프로필');
  assert.equal(s.buttons('다시 본인확인').length, 0);
  assert.equal(s.buttons('연락처 번호 변경').length, 1);
  assert.ok(!s.text().includes('휴대폰 번호 수집'));
});

const daysLater = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
for (const [name, expiresAt, words] of [
  ['10일 뒤 끝남', daysLater(10), '곧 끝납니다'],
  ['어제 끝남', daysLater(-1), '대기열에 들어갈 수 없습니다'],
  ['번호를 확인한 적이 없음', null, '대기열에 들어갈 수 없습니다'],
])
  test(`ADR-0631 ⑤-2 ${name}: 까닭을 보이고 다시 본인확인하게 한다`, async (t) => {
    const s = await openSettings(t, { [`GET ${PROFILE}`]: ok(profile({ verificationExpiresAt: expiresAt })) });
    await s.until(() => s.text().includes(words), words);
    assert.equal(s.buttons('다시 본인확인').length, 1);
  });

test('U-15 ⑤ 닉네임을 고치면 서버의 답으로 화면이 바뀌고 프로필을 다시 묻지 않는다. 실패하면 까닭을 보이고 앞 이름을 둔다', async (t) => {
  const s = await openSettings(t, { [`PATCH ${PROFILE}`]: status(409, 'nickname-taken') });
  await s.until(() => s.text().includes('김피켓'), '프로필');
  await s.click(s.button('닉네임 바꾸기'));
  await s.change(s.all((n) => n.props.autoComplete === 'nickname')[0], '박피켓');
  await s.click(s.button('저장'));
  await s.until(() => s.alerts().includes('이미 사용 중인 닉네임입니다'), '실패 까닭');
  s.server.routes[`PATCH ${PROFILE}`] = ok(profile({ nickname: '박피켓' }));
  await s.click(s.button('저장'));
  await s.until(() => s.text().includes('박피켓') && s.buttons('저장').length === 0, '새 이름');
  assert.ok(!s.text().includes('김피켓'));
  assert.equal(s.server.count('GET', PROFILE), 1);
});

test('U-15 ⑥ 가려진 내 후기와 까닭을 이어 받고, 다음 쪽이 실패해도 받은 글은 남는다', async (t) => {
  const hidden = (n) => ({ reviewId: `rv-${n}`, body: `가려진 글 ${n}`, hiddenReason: 'RIGHTS_TEMP', status: 'HIDDEN' });
  const pages = { first: ok({ items: [hidden(1)], nextCursor: 'c2' }), next: status(429, 'rate-limited') };
  const s = await openSettings(t, { [`GET ${REVIEWS}`]: (req) => (req.query.includes('cursor=c2') ? pages.next(req) : pages.first(req)) });
  await s.until(() => s.text().includes('가려진 글 1'), '첫 쪽');
  assert.match(s.text(), /권리 침해 신고로 임시로 가렸습니다/);
  await s.click(s.button('더 보기'));
  await s.until(() => s.alerts().includes('다음 후기를 불러오지 못했습니다'), '실패 안내');
  assert.ok(s.text().includes('가려진 글 1'));
  pages.next = ok({ items: [hidden(2)], nextCursor: null });
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('가려진 글 2'), '둘째 쪽');
  assert.equal(s.buttons('더 보기').length, 0);
});

const SWITCHES = { MARKETING: 'sw-mkt', MARKETING_USE: 'sw-mkt-use' };
const adSwitch = (s, kind) => s.all((n) => n.id === SWITCHES[kind])[0];

for (const [kind, other] of [
  ['MARKETING', 'MARKETING_USE'],
  ['MARKETING_USE', 'MARKETING'],
])
  test(`SCR-017 ④ 광고 동의 ${kind}를 켜고 끄면 그 종류만 저장하고 다른 동의는 그대로다. 실패하면 그 줄에 까닭을 보이고 되돌린다`, async (t) => {
    const path = `/v1/identity/consents/${kind}`;
    const s = await openSettings(t, { [`GET ${PROFILE}`]: ok(profile({ consents: [] })), [`PUT ${path}`]: ok(consent(kind)), [`DELETE ${path}`]: status(204) });
    await s.until(() => s.text().includes('김피켓'), '프로필');
    assert.equal(adSwitch(s, kind).props.checked, false);

    await s.check(adSwitch(s, kind), true);
    await s.until(() => adSwitch(s, kind).props.checked === true && !adSwitch(s, kind).props.disabled, '켜진 스위치');
    assert.equal(adSwitch(s, other).props.checked, false);

    s.server.routes[`DELETE ${path}`] = status(500, 'internal');
    await s.check(adSwitch(s, kind), false);
    await s.until(() => s.text().includes('설정을 저장하지 못했습니다'), '실패 안내');
    assert.equal(adSwitch(s, kind).props.checked, true);

    s.server.routes[`DELETE ${path}`] = status(204);
    await s.check(adSwitch(s, kind), false);
    await s.until(() => adSwitch(s, kind).props.checked === false && !adSwitch(s, kind).props.disabled, '꺼진 스위치');
    assert.ok(!s.text().includes('설정을 저장하지 못했습니다'));
    assert.deepEqual(s.server.writes(), [`PUT ${path}`, `DELETE ${path}`, `DELETE ${path}`]);
  });
