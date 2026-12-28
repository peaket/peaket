// 매표 담당 역할이 초대 수락(SCR-050)과 스캐너 승인(SCR-051) 화면에 어떻게 보이는지 실제 화면에서 본다(ADR-0648, docs/features/identity.md §6.1, docs/features/box-office.md §11 BX-T9).
// 응답 모양은 docs/api/openapi.yaml의 DeviceApprovalView·StaffInvitationView·EventPublicSummary다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { done, FAN_API, fanServer, ok, open, textOf } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const [E1, E2] = ['0190f3a1-7c2e-7a00-8000-00000000e511', '0190f3a1-7c2e-7a00-8000-00000000e512'];
const WINDOW = { validFrom: '2026-12-04T04:30:00.000Z', validUntil: '2026-12-04T13:00:00.000Z' };
const LEAD = { assignmentId: '0190f3a1-7c2e-7a00-8000-00000000a511', eventId: E1, role: 'gate_lead', status: 'ASSIGNED', ...WINDOW };
const SELLER = { assignmentId: '0190f3a1-7c2e-7a00-8000-00000000a512', eventId: E2, role: 'box_office', status: 'ASSIGNED', ...WINDOW };
const DUTY = '남은 좌석을 팝니다. 검표는 하지 않습니다';
const summary = (startsAt) => ok({ title: '겨울 실내악 밤', startsAt, sellerName: '(주)바람소리기획' });
const EVENTS = { [`GET /v1/events/${E1}`]: summary('2026-12-04T09:00:00.000Z'), [`GET /v1/events/${E2}`]: summary('2026-12-05T08:00:00.000Z') };
const APPROVE = 'POST /v1/device-approvals';

/** 스태프 화면은 같은 출처(상대 주소)를 부른다. 서버 대역은 전체 주소만 받아 출처를 붙여 준다 */
function staffServer(routes) {
  const server = fanServer({ ...EVENTS, ...routes });
  const answer = server.fetch.bind(server);
  return Object.assign(server, { fetch: (input, init) => answer(new URL(String(input), FAN_API), init) });
}
/** 스태프 화면 하나를 연다. 비밀 조각은 탭 저장소(sessionStorage)를 거친다 */
function openStaff(t, { screen, ...rest }) {
  t.after(() => Reflect.deleteProperty(globalThis, 'sessionStorage'));
  return open(t, {
    ...rest,
    screen: async () => {
      Object.defineProperty(globalThis, 'sessionStorage', { value: window.sessionStorage, configurable: true });
      return createElement(await screen());
    },
  });
}

const openApproval = (t, view) =>
  openStaff(t, {
    pathname: '/staff/approve',
    hash: '#code=KQRT-ZPLM',
    server: staffServer({ 'POST /v1/device-approval-lookups': ok({ deviceName: '서문-14', userCode: 'KQRT-ZPLM', ...view }), [APPROVE]: done(204) }),
    screen: async () => (await import('./StaffApproveLive.tsx')).StaffApproveLive,
  });
const proxyBox = (s) => s.all((n) => n.tag === 'input' && n.id === 'px');
const pick = (s, words) => s.click(s.all((n) => n.getAttribute('role') === 'option' && textOf(n).includes(words))[0]);
const sent = (s) => s.server.calls.filter((c) => `${c.method} ${c.path}` === APPROVE).map((c) => JSON.parse(c.body));

test('BX-T9 ④ 매표 담당 배정 하나를 승인할 때 역할과 할 일이 보이고 대리 승인 칸이 없다', async (t) => {
  const s = await openApproval(t, { assignments: [SELLER], canProxy: false });
  await s.until(() => s.text().includes('매표 담당 · 권한 유효'), '역할');
  assert.ok(s.text().includes(DUTY));
  assert.equal(proxyBox(s).length, 0);
  await s.click(s.button('서문-14에 로그인 승인'));
  await s.until(() => sent(s).length === 1, '승인');
  assert.deepEqual(sent(s), [{ userCode: 'KQRT-ZPLM', decision: 'APPROVE', assignmentId: SELLER.assignmentId }]);
});

test('BX-T9 ⑤ 배정을 고를 때 역할이 보이고, 대리 승인 칸은 책임자 배정을 골랐을 때만 나온다', async (t) => {
  const s = await openApproval(t, { assignments: [LEAD, SELLER], canProxy: true });
  await s.until(() => s.all((n) => n.getAttribute('role') === 'option').length === 2, '고르기');
  const options = s.all((n) => n.getAttribute('role') === 'option').map(textOf);
  assert.match(options[0], /현장 책임자$/);
  assert.ok(options[1].includes('매표 담당') && options[1].includes(DUTY), options[1]);
  assert.equal(proxyBox(s).length, 0, '고르기 전');

  await pick(s, '현장 책임자');
  assert.equal(proxyBox(s).length, 1);
  await s.check(proxyBox(s)[0]);
  assert.ok(s.button('서문-14에 대리 로그인 승인'));

  // 켜 둔 대리 승인이 매표 담당 배정으로 따라가지 않는다
  await s.click(s.all((n) => n.getAttribute('role') === 'combobox')[0]);
  await pick(s, '매표 담당');
  assert.equal(proxyBox(s).length, 0);
  await s.click(s.button('서문-14에 로그인 승인'));
  await s.until(() => sent(s).length === 1, '승인');
  assert.deepEqual(sent(s), [{ userCode: 'KQRT-ZPLM', decision: 'APPROVE', assignmentId: SELLER.assignmentId }]);
});

test('BX-T9 ⑥ 매표 담당 초대에는 역할 이름과 할 일 한 줄이 보인다', async (t) => {
  const s = await openStaff(t, {
    pathname: '/staff/invitations',
    hash: '#token=tok-box',
    server: staffServer({
      'POST /v1/staff-invitation-lookups': ok({ eventId: E1, role: 'box_office', ...WINDOW, invitedEmailMasked: 'h***@example.org', consents: { collection: '목적: 현장', provision: '받는 자: 파트너', consentVersion: 'v1' } }),
    }),
    screen: async () => (await import('../../staff-invitations/ui/StaffInvitationsLive.tsx')).StaffInvitationsLive,
  });
  await s.until(() => s.text().includes('겨울 실내악 밤'), '초대');
  assert.ok(s.text().includes('매표 담당') && s.text().includes(DUTY), s.text());
});
