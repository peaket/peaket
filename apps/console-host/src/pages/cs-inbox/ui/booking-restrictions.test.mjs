// SCR-045 ⑦ 예매 제한 중인 계정 목록과 풀기(R-T13 ⑦, ADR-0679). 진짜 패널을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { freshQueryClient, isOff, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/booking-restrictions';
const ABUSE = { restrictionId: '0194f065-0000-7000-8000-00000000a001', accountId: '0194f065-0000-7000-8000-0000000fan01', reason: 'ABUSE', startsAt: '2026-12-30T01:00:00.000Z', endsAt: '2027-01-29T01:00:00.000Z', appealDueAt: '2027-01-02T01:00:00.000Z' };
const FRAUD = { ...ABUSE, restrictionId: '0194f065-0000-7000-8000-00000000a002', accountId: '0194f065-0000-7000-8000-0000000fan02', reason: 'FRAUD' };
const LIFT = `${LIST}/${ABUSE.restrictionId}/lifts`;

const openPanel = (t, role, routes = {}) =>
  open(t, {
    pathname: '/cs/inbox',
    server: serverOf({
      'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '준', designations: [] }),
      'POST /v1/ops/auth/reauthentications': ok({ next: 'DONE', reauthToken: 'token-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 60 }),
      [`GET ${LIST}`]: ok({ items: [ABUSE, FRAUD], nextCursor: null }),
      ...routes,
    }),
    screen: async () => {
      const { BookingRestrictionsPanel } = await import('./BookingRestrictionsPanel.tsx');
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(MemoryRouter, null, createElement(BookingRestrictionsPanel, { role })));
    },
  });
const rows = (s) => s.all((n) => n.tag === 'tr' && n.querySelector('td')).map(textOf);
const liftButtons = (s) => s.all((n) => n.tag === 'button' && textOf(n) === '풀기');
async function reauthenticate(s) {
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
  await s.change(s.all((n) => n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
}

test('R-T13 ⑦-6 까닭과 기한을 보이고, 부정 예매 제한에는 풀기 단추가 없다', async (t) => {
  const s = await openPanel(t, 'cs_lead');
  await s.until(() => rows(s).length === 2, '목록');
  assert.ok(rows(s)[0].includes('취소·양도 남용'));
  assert.ok(rows(s)[1].includes('부정 예매') && rows(s)[1].includes('조사 사건에서 풉니다'));
  assert.equal(liftButtons(s).length, 1);
});

test('R-T13 ⑦-7 CS 담당자에게는 단추 대신 누가 푸는지 적는다', async (t) => {
  const s = await openPanel(t, 'cs_agent');
  await s.until(() => rows(s).length === 2, '목록');
  assert.equal(liftButtons(s).length, 0);
  assert.ok(rows(s)[0].includes('CS 책임자가 풉니다'));
});

test('R-T13 ⑦-8 사유를 적고 다시 인증하면 그 토큰으로 한 번 풀고, 목록을 새로 묻는다', async (t) => {
  const s = await openPanel(t, 'cs_lead', { [`POST ${LIFT}`]: ok({ restrictionId: ABUSE.restrictionId, state: 'LIFTED' }) });
  await s.until(() => rows(s).length === 2, '목록');
  await s.click(liftButtons(s)[0]);
  assert.ok(isOff(s.button('다시 인증하고 풀기')), '사유가 비면 보낼 수 없다');
  await s.change(s.all((n) => n.id === 'restriction-lift-reason')[0], ' 정상 취소로 확인 ');
  const asked = s.server.count('GET', LIST);
  await s.click(s.button('다시 인증하고 풀기'));
  await reauthenticate(s);
  await s.until(() => s.text().includes('예매 제한을 풀었습니다'), '풀림');
  const [sent] = s.server.calls.filter((c) => c.path === LIFT);
  assert.deepEqual([sent.headers['X-Reauth-Token'] ?? sent.headers['x-reauth-token'], JSON.parse(sent.body)], ['token-1', { reason: '정상 취소로 확인' }]);
  await s.until(() => s.server.count('GET', LIST) > asked, '목록 다시 묻기');
});

test('R-T13 ⑦-9 목록을 읽지 못하면 막힌 계정이 없다고 적지 않는다', async (t) => {
  const s = await openPanel(t, 'cs_lead', { [`GET ${LIST}`]: status(503, 'dependency-unavailable') });
  await s.until(() => s.alerts().includes('예매 제한 목록을 읽지 못했습니다'), '실패');
  assert.ok(!s.text().includes('막힌 계정이 없습니다'));
});
