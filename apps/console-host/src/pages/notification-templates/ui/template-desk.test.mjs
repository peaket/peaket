// SCR-073 알림 템플릿의 거르기·빈 화면·앞 판 비교·활성 확인·다시 시도(d5 §7.20). 진짜 연결 화면을 열고 서버 대역의 답만 바꾼다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, isOff, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const PATH = '/v1/ops/notification-templates';
const LIST = '/notifications/templates';
const row = (over = {}) => ({
  templateId: 't-2', kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 2, status: 'APPROVED', active: false, templateCode: 'PEAKET_BOOKING_CONFIRMED_KO_V2', categoryCode: '003001', messageType: 'BA', emphasizeType: 'NONE',
  contentSha256: 'a'.repeat(64), gitSha: '8b2e1d4', provider: 'SOLAPI', providerTemplateId: 'KA-2', providerStatus: 'APPROVED', rejectReasonCode: null, reviewChecklistVersion: 'v1',
  createdAt: '2026-12-01T00:00:00.000Z', reviewedAt: '2026-12-02T00:00:00.000Z', submittedAt: '2026-12-02T01:00:00.000Z', providerDecidedAt: null, activatedAt: null, retiredAt: null, ...over,
});
const detail = (over = {}) => ({ ...row(over), body: '[피켓] 예매가 확정되었습니다.\n#{회차일시}\n마이 티켓에서 보세요.', fallbackBody: '예매 확정', checks: [], previousTemplateId: 't-1', previousVersion: 1, events: [], ...over });
const FIRST = detail({ templateId: 't-1', version: 1, status: 'ACTIVE', active: true, body: '[피켓] 예매가 확정되었습니다.\n#{회차일시}\n마이 티켓에서 확인해 주세요.', previousTemplateId: null, previousVersion: null });

async function openTemplates(t, { role = 'commander', items = [row()], url = LIST, routes = {} } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'me', role, displayName: '민호', designations: [] }),
    'GET /v1/ops/admin-accounts': ok({ items: [], nextCursor: null }),
    [`GET ${PATH}`]: ok({ items, nextCursor: null }),
    [`GET ${PATH}/t-1`]: ok(FIRST),
    [`GET ${PATH}/t-2`]: ok(detail()),
    ...routes,
  });
  const s = await open(t, {
    pathname: url,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      const router = createMemoryRouter([{ path: LIST, element }, { path: `${LIST}/:templateId`, element }], { initialEntries: [url] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  await s.settle();
  return s;
}
const byId = (s, id) => s.all((n) => n.id === id)[0];
const dialogs = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true');

test('SCR-073 ① 종류는 이름으로 골라 거르고, 0건이면 등록한 것이 없다고 하지 않고 거르기를 지우게 한다', async (t) => {
  const s = await openTemplates(t, { routes: { [`GET ${PATH}`]: (req) => ok({ items: req.query.includes('EVENT_CANCELLATION_CONFIRMED') ? [] : [row()], nextCursor: null })() } });
  await s.change(byId(s, 'nt-filter-kind'), 'EVENT_CANCELLATION_CONFIRMED');
  await s.until(() => s.text().includes('이 조건에 맞는 버전이 없습니다'), '거른 목록');
  assert.doesNotMatch(s.text(), /아직 등록한 알림 템플릿이 없습니다/);
  await s.click(s.button('거르기 지우기'));
  await s.until(() => s.text().includes('예매 확정 · 한국어 · v2'), '모두');
});

test('SCR-073 ② 빈 화면의 단추로 첫 판을 등록하고, 다시 연 등록 창에는 앞 창의 오류가 남지 않는다', async (t) => {
  const s = await openTemplates(t, { items: [], routes: { [`POST ${PATH}`]: status(409, 'notification-template-version-exists') } });
  await s.click(s.button('코드에 있는 첫 버전 등록'));
  await s.change(byId(s, 'nt-create-kind'), 'BOOKING_CONFIRMED');
  await s.click(s.button('등록'));
  await s.until(() => s.alerts().includes('이미 있는 버전입니다'), '거절');
  const [call] = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(JSON.parse(call.body), { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 });
  await s.click(s.button('취소'));
  await s.click(s.button('새 버전 등록'));
  assert.equal(s.alerts(), '');
});

test('SCR-073 ③ 활성 판이 없는 종류를 알리고, 활성 판이 있는 종류는 알리지 않는다', async (t) => {
  const items = [row(), row({ templateId: 't-1', version: 1, status: 'ACTIVE', active: true }), row({ templateId: 't-3', locale: 'en', version: 1, status: 'SUBMITTED' })];
  const s = await openTemplates(t, { items });
  const note = s.all((n) => n.getAttribute('role') === 'note').map(textOf).join(' ');
  assert.match(note, /사용 중인 버전이 없는 알림입니다.*예매 확정 · 영어/);
  assert.doesNotMatch(note, /한국어/);
});

test('SCR-073 ④ 상세는 앞 판과 바뀐 줄을 견주고, 활성은 확인한 뒤에만 한 번 보낸다', async (t) => {
  const s = await openTemplates(t, { url: '/notifications/templates/t-2', routes: { [`POST ${PATH}/t-2/activation`]: ok(row({ status: 'ACTIVE', active: true })) } });
  assert.match(s.text(), /v1 → v2 바뀐 줄 1/);
  assert.match(s.text(), /지운 줄 ?마이 티켓에서 확인해 주세요\..*더한 줄 ?마이 티켓에서 보세요\./);
  await s.click(s.button('사용 시작'));
  assert.equal(dialogs(s).length, 1);
  assert.deepEqual(s.server.writes(), []);
  assert.match(textOf(dialogs(s)[0]), /지금 쓰는 버전은 지난 버전이 됩니다/);
  await s.click(s.buttons('사용 시작').find((b) => dialogs(s)[0].contains(b)));
  await s.until(() => dialogs(s).length === 0, '닫힘');
  assert.equal(s.server.writes().length, 1);
  assert.doesNotMatch(s.text(), /\[가정\]/);
});

test('SCR-073 ⑤ 활성이 거절되면 확인 창 안에 까닭을 보인다', async (t) => {
  const s = await openTemplates(t, { url: '/notifications/templates/t-2', routes: { [`POST ${PATH}/t-2/activation`]: status(403, 'notification-template-activation-forbidden') } });
  await s.click(s.button('사용 시작'));
  await s.click(s.buttons('사용 시작').find((b) => dialogs(s)[0].contains(b)));
  await s.until(() => s.alerts() !== '', '까닭');
  assert.match(textOf(dialogs(s)[0]), /다른 총괄 책임자에게 요청하세요/);
});

test('SCR-073 ⑥ 상세를 읽지 못하면 다시 시도할 수 있다', async (t) => {
  const s = await openTemplates(t, { url: '/notifications/templates/t-2', routes: { [`GET ${PATH}/t-2`]: status(404, 'not-found') } });
  assert.match(s.alerts(), /템플릿을 찾을 수 없습니다/);
  s.server.routes[`GET ${PATH}/t-2`] = ok(detail());
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('본문 미리보기'), '다시 읽기');
});

test('SCR-073 ⑦ 검토가 끝난 판의 검토 기간은 날이 지나도 늘지 않고, 모르는 코드는 보이지 않는다', async (t) => {
  const s = await openTemplates(t, { role: 'viewer', url: '/notifications/templates/t-2', routes: { [`GET ${PATH}/t-2`]: ok(detail({ status: 'REJECTED', providerStatus: 'SOMETHING', rejectReasonCode: 'NEW_CODE' })) } });
  assert.match(s.text(), /내부 검토 1일 걸림/);
  assert.doesNotMatch(s.text(), /SOMETHING|NEW_CODE/);
  assert.equal(s.buttons('사용 시작').filter((b) => !isOff(b)).length, 0);
});
