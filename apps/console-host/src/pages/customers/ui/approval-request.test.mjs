// SCR-066 [승인 업무 만들기]를 진짜 연결 화면에서 눌러 본다(POL-038 ①~③·⑧, transfer-refund §3.2·§7.2, d5 §7.14).
// 금액의 근거, 역할마다 요청할 수 있는 것, 두 번 만들지 않기, 만든 뒤 가는 곳을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { done, freshQueryClient, offline, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const A = '0194f065-0000-7000-8000-00000000000a';
const FAN = `/v1/ops/fans/${A}`;
const CREATE = '/v1/ops/approval-requests';
const detail = { accountId: A, memberCode: 'PK7-42Q9', nickname: '가온', status: 'ACTIVE', nameMasked: '김**트', phoneMasked: null, emailMasked: null, identityVerifiedAt: null, loginProviders: [], mergeHistory: [], bookingRestriction: null, selfRequestCaseIds: [] };
const order = (n, over = {}) => ({ orderId: `order-${n}`, orderNo: `2026-${n}`, kind: 'TICKET', title: `공연 ${n}`, status: 'CONFIRMED', amount: 100_000, orderedAt: '2026-12-01T00:00:00.000Z', ...over });
const ticket = (n, over = {}) => ({ ticketId: `ticket-${n}`, orderId: 'order-1', title: `공연 ${n}`, seatLabel: `R구역 1열 ${n}번`, status: 'ACTIVE', transferLocked: false, holderIsPayer: true, ...over });
const transfer = (n, over = {}) => ({ offerId: `offer-${n}`, ticketId: `ticket-${n}`, direction: 'SENT', counterpartNicknameMasked: '받***', status: 'ACCEPTED', createdAt: '2026-12-01T00:00:00.000Z', closedAt: null, ...over });
const page = (items) => ok({ items, nextCursor: null });
const basis = (over = {}) => ok({ orderId: 'order-1', refundableAmount: 40_000, entryRecorded: false, entryStartsAt: '2099-01-01T00:00:00.000Z', ...over });

async function openFan(t, { role = 'cs_agent', wide = true, ...routes } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '다은', designations: [] }),
    [`GET ${FAN}`]: ok(detail),
    [`GET ${FAN}/orders`]: page([order(1), order(2, { status: 'REFUNDED' }), order(3, { kind: 'MERCH', status: 'PAID' })]),
    [`GET ${FAN}/tickets`]: page([ticket(1), ticket(2, { holderIsPayer: false })]),
    [`GET ${FAN}/transfers`]: page([transfer(7), transfer(8, { status: 'REJECTED' })]),
    [`GET ${FAN}/cases`]: page([]),
    [`GET ${FAN}/orders/order-1/refund-basis`]: basis(),
    [`POST ${CREATE}`]: done(201, { approvalId: 'ap-new', status: 'PENDING_APPROVAL' }),
    ...routes,
  });
  const s = await open(t, {
    pathname: `/customers/${A}`,
    server,
    wide,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const router = createMemoryRouter([{ path: '/customers/:accountId', element: createElement(ConnectedPage) }], { initialEntries: [`/customers/${A}`] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => s.text().includes('계정 이력') && !s.text().includes('불러오는 중'), '이력');
  const dialog = () => s.all((n) => n.getAttribute('role') === 'dialog')[0];
  const box = (label) => {
    const field = dialog().querySelectorAll('label').find((n) => n.querySelector('span')?.children.join('').startsWith(label));
    assert.ok(field, `[${label}] 칸이 없다`);
    return field.querySelectorAll('input,select,textarea')[0];
  };
  return Object.assign(s, {
    dialog,
    box,
    pickKind: (name) => s.check(dialog().querySelectorAll('label').find((n) => n.querySelectorAll('strong').some((x) => x.children.includes(name))).querySelectorAll('input')[0]),
    submit: () => s.click(dialog().querySelectorAll('button').find((n) => n.getAttribute('type') === 'submit')),
    sent: () => server.calls.filter((c) => c.method === 'POST' && c.path === CREATE).map((c) => ({ body: JSON.parse(c.body), key: c.headers['idempotency-key'] })),
  });
}

test('SCR-066 ② 전액 환급은 서버가 셈한 남은 금액을 보이고 그 금액으로 보내며, 만든 승인 업무로 이어진다', async (t) => {
  const s = await openFan(t);
  assert.equal(s.buttons('승인 업무 만들기').length, 1, '환급이 끝난 주문과 굿즈 주문에는 단추가 없다');
  await s.click(s.button('승인 업무 만들기'));
  await s.until(() => s.text().includes('환급할 금액 40,000원'), '남은 환급액');
  await s.submit();
  assert.equal(s.alerts(), '사유를 골라 주세요');
  await s.change(s.box('사유'), 'DUPLICATE_PAYMENT');
  await s.change(s.box('확인한 사실과 근거'), ' 같은 좌석이 두 번 결제됐다 ');
  await s.submit();
  await s.until(() => s.text().includes('승인 업무를 만들었습니다'), '만듦');
  assert.deepEqual(s.sent().map((x) => x.body), [{ kind: 'SYSTEM_FAULT_REFUND', targetRef: 'order-1', amount: 40_000, reasonCode: 'DUPLICATE_PAYMENT', reasonText: '같은 좌석이 두 번 결제됐다' }]);
  assert.ok(s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/cs/approvals/ap-new').length === 1);
});

test('SCR-066 ② 재량 면제는 남은 환급액을 넘거나 0원이면 보내지 않는다', async (t) => {
  const s = await openFan(t);
  await s.click(s.button('승인 업무 만들기'));
  await s.pickKind('재량 면제');
  await s.until(() => s.text().includes('남은 환급액은 40,000원입니다'), '한도');
  await s.change(s.box('사유'), 'ILLNESS');
  await s.change(s.box('확인한 사실과 근거'), '진단서를 화면으로 봤다');
  await s.change(s.box('확인한 증빙'), 'DOCUMENT');
  await s.change(s.box('서류의 종류'), ' 진단서 ');
  for (const [amount, text] of [['0', '1원 이상'], ['40,001', '넘을 수 없습니다'], ['12.5', '1원 이상']]) {
    await s.change(s.box('면제할 금액'), amount);
    await s.submit();
    assert.ok(s.alerts().includes(text), `${amount}: ${s.alerts()}`);
  }
  assert.deepEqual(s.sent(), []);
  await s.change(s.box('면제할 금액'), '12,000');
  await s.submit();
  await s.until(() => s.sent().length === 1, '보냄');
  assert.deepEqual(s.sent()[0].body, { kind: 'DISCRETIONARY_WAIVER', targetRef: 'order-1', amount: 12_000, reasonCode: 'ILLNESS', reasonText: '진단서를 화면으로 봤다', evidenceChecked: 'DOCUMENT:진단서' });
});

test('SCR-066 ② 미성년자 계약 취소는 무엇으로 확인했는지 고르게 한다', async (t) => {
  const s = await openFan(t);
  await s.click(s.button('승인 업무 만들기'));
  await s.pickKind('미성년자 계약 취소');
  await s.until(() => s.text().includes('환급할 금액'), '금액');
  await s.change(s.box('사유'), 'GUARDIAN_REQUEST');
  await s.change(s.box('확인한 사실과 근거'), '부모가 취소를 요청했다');
  await s.submit();
  assert.equal(s.alerts(), '미성년자인지 무엇으로 확인했는지 골라 주세요');
  await s.change(s.box('확인한 증빙'), 'PHONE');
  await s.submit();
  await s.until(() => s.sent().length === 1, '보냄');
  assert.equal(s.sent()[0].body.evidenceChecked, 'PHONE_VERIFICATION');
});

test('SCR-066 ② 입장 기록이 있는 주문은 미성년자 계약 취소를 막고 분쟁 접수를 안내한다', async (t) => {
  const entered = await openFan(t, { [`GET ${FAN}/orders/order-1/refund-basis`]: basis({ entryRecorded: true }) });
  await entered.click(entered.button('승인 업무 만들기'));
  await entered.pickKind('미성년자 계약 취소');
  await entered.until(() => entered.alerts().includes('분쟁 접수로 처리해 주세요'), '막힘');
  await entered.submit();
  assert.deepEqual(entered.sent(), []);
});

test('SCR-066 ③ 답을 듣지 못한 요청을 그대로 다시 보내면 같은 멱등 키를 쓰고, 고치면 새 키를 쓴다', async (t) => {
  for (const [name, note, distinct] of [['그대로', '근거', 1], ['고침', '다른 근거', 2]]) {
    await t.test(name, async (t1) => {
      const s = await openFan(t1, { [`POST ${CREATE}`]: offline });
      await s.click(s.button('승인 업무 만들기'));
      await s.until(() => s.text().includes('환급할 금액'), '금액');
      await s.change(s.box('사유'), 'DUPLICATE_PAYMENT');
      await s.change(s.box('확인한 사실과 근거'), '근거');
      await s.submit();
      await s.until(() => s.alerts().includes('만들어졌는지 알 수 없습니다'), '모름');
      s.server.routes[`POST ${CREATE}`] = done(201, { approvalId: 'ap-new' });
      await s.change(s.box('확인한 사실과 근거'), note);
      await s.submit();
      await s.until(() => s.text().includes('승인 업무를 만들었습니다'), '만듦');
      assert.equal(new Set(s.sent().map((x) => x.key)).size, distinct);
    });
  }
});

test('SCR-066 ③ 그사이 남은 환급액이 바뀌었으면 금액을 다시 읽어 보이고 적은 글을 남긴다', async (t) => {
  const s = await openFan(t, { [`POST ${CREATE}`]: status(422, 'approval-refund-amount-mismatch') });
  await s.click(s.button('승인 업무 만들기'));
  await s.until(() => s.text().includes('환급할 금액 40,000원'), '금액');
  await s.change(s.box('사유'), 'DUPLICATE_PAYMENT');
  await s.change(s.box('확인한 사실과 근거'), '근거');
  s.server.routes[`GET ${FAN}/orders/order-1/refund-basis`] = basis({ refundableAmount: 25_000 });
  await s.submit();
  await s.until(() => s.text().includes('환급할 금액 25,000원'), '새 금액');
  assert.ok(s.alerts().includes('남은 환급액이 바뀌었습니다'));
  assert.equal(s.box('확인한 사실과 근거').value, '근거');
});

test('SCR-066 ③ 남은 환급액을 읽지 못하면 보내지 않고, [다시 확인]으로 다시 읽는다', async (t) => {
  const s = await openFan(t, { [`GET ${FAN}/orders/order-1/refund-basis`]: status(400) });
  await s.click(s.button('승인 업무 만들기'));
  await s.until(() => s.alerts().includes('남은 환급액을 확인하지 못했습니다'), '실패');
  await s.change(s.box('사유'), 'DUPLICATE_PAYMENT');
  await s.change(s.box('확인한 사실과 근거'), '근거');
  await s.submit();
  assert.ok(s.alerts().includes('남은 환급액을 확인한 뒤에 만들 수 있습니다'));
  assert.deepEqual(s.sent(), []);
  s.server.routes[`GET ${FAN}/orders/order-1/refund-basis`] = basis();
  await s.click(s.button('다시 확인'));
  await s.until(() => s.text().includes('환급할 금액 40,000원'), '다시 읽음');
});

test('SCR-066 ④ cs_lead는 넘어간 표만 골라 양도 회수를 요청하고, 환급 단추는 없다', async (t) => {
  const s = await openFan(t, { role: 'cs_lead' });
  assert.equal(s.buttons('승인 업무 만들기').length, 0);
  await s.click(s.button('이 계정으로 승인 업무 만들기'));
  await s.until(() => s.dialog()?.querySelectorAll('option').length > 1, '대상');
  const targets = s.box('대상').querySelectorAll('option').map((n) => n.props.value);
  assert.deepEqual(targets, ['', 'ticket-7', 'ticket-2'], '거절된 양도와 결제자가 가진 표는 고를 수 없다');
  await s.change(s.box('대상'), 'ticket-7');
  await s.change(s.box('확인한 사실과 근거'), '계정 탈취 신고');
  await s.submit();
  await s.until(() => s.sent().length === 1, '보냄');
  assert.deepEqual(s.sent()[0].body, { kind: 'TRANSFER_RECLAIM', targetRef: 'ticket-7', amount: 0, reasonCode: 'ACCOUNT_TAKEOVER', reasonText: '계정 탈취 신고' });
});

test('SCR-066 ④ 요청할 수 없는 역할에는 만들기 단추가 없다', async (t) => {
  const operator = await openFan(t, { role: 'operator' });
  assert.equal(operator.buttons(/승인 업무 만들기|양도 회수/).length, 0);
});

test('SCR-066 ④ 휴대폰에는 열람·만들기 단추 대신 큰 화면 안내가 있다(d5 §3.9)', async (t) => {
  const phone = await openFan(t, { wide: false });
  assert.equal(phone.buttons(/승인 업무 만들기|^열람$/).length, 0);
  assert.ok(phone.text().includes('승인 업무 만들기는 태블릿이나 데스크톱에서 합니다'));
});
