// SCR-046 운영 결제 도구를 진짜 연결 화면에서 눌러 본다(P-T80, R-T55 ③, ADR-0477 결정 2·6).
// 결제사 조회와 요청 만들기가 서로의 입력·잠금·알림을 건드리지 않는지, 늦은 답과 멱등 키를 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { done, freshQueryClient, held, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/approval-requests';
const LOOKUP = '/v1/ops/payment-tools/pg-lookups';
const RESEND = '/v1/ops/payment-tools/refund-resends';
const CORRECTION = '/v1/ops/payment-tools/ledger-corrections';
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DRAFT = { 대상: uuid(1), '주문 ID': uuid(2), '취소 ID': uuid(3), 시도: '2', 금액: '12000', 사유: ' 결제사 시간 초과 ' };
const BODY = { domain: 'TICKET', targetId: uuid(1), orderId: uuid(2), cancellationId: uuid(3), attempt: 2, amount: 12_000, reason: '결제사 시간 초과' };
const accepted = (kind, approvalId = 'ap-new') => done(202, { approvalId, kind, status: 'PENDING_APPROVAL' });
const lookupAnswer = (over = {}) => ({
  payment: { paymentId: uuid(9), orderId: uuid(2), pg: 'TOSS', paymentRef: 'ref-1', amount: 50_000, cancelledAmount: 12_000, status: 'PAID' },
  cancellations: [{ idemKey: 'cancel-1', attempt: 1, amount: 12_000, status: 'FAILED', expectedBalance: 38_000, failReason: 'TIMEOUT', createdAt: '2026-12-25T00:00:00.000Z', canceledAt: null }],
  lookup: { outcome: 'FOUND', statusNormalized: 'PARTIAL', totalAmount: 50_000, balanceAmount: 38_000, cancelSummary: { known: true, successfulAmounts: [5_000, 7_000], pending: false }, raw: { note: '<b>가림</b>' }, rawTruncated: true },
  ...over,
});

async function openTools(t, routes = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'operator', displayName: '민호', designations: [] }),
    [`GET ${LIST}`]: ok({ items: [], nextCursor: null }),
    ...routes,
  });
  const s = await open(t, {
    pathname: '/cs/approvals',
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      const router = createMemoryRouter([{ path: '/cs/approvals', element }, { path: '/cs/approvals/:approvalId', element }], { initialEntries: ['/cs/approvals'] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => s.text().includes('운영 결제 도구'), '도구');
  const part = (name) => s.all((n) => n.getAttribute('class') === `cs-payment-tool-${name}`)[0];
  const box = (where, label) => {
    const field = part(where).querySelectorAll('label').find((n) => n.querySelector('span')?.children.join('') === label);
    assert.ok(field, `${where}에 [${label}] 칸이 없다`);
    return field.querySelectorAll('input,select,textarea')[0];
  };
  return Object.assign(s, {
    part,
    box,
    lookUp: () => s.click(s.button('결제사 원문 조회')),
    fill: async (over = {}) => {
      for (const [label, value] of Object.entries({ ...DRAFT, ...over })) await s.change(box('request', label), value);
    },
    sent: (path) => server.calls.filter((c) => c.method === 'POST' && c.path === path).map((c) => ({ body: JSON.parse(c.body), key: c.headers['idempotency-key'] })),
  });
}

test('R-T55 ③ 조회는 두 ID 가운데 하나만 소문자 UUID로 받고, 틀리면 묻지 않는다', async (t) => {
  const s = await openTools(t);
  await s.lookUp();
  assert.equal(s.alerts(), '주문 ID 또는 결제 ID 가운데 하나만 넣어 주세요');
  await s.change(s.box('lookup', '주문 ID'), uuid(2));
  assert.equal(s.alerts(), '');
  await s.change(s.box('lookup', '결제 ID'), uuid(9));
  await s.lookUp();
  assert.equal(s.alerts(), '주문 ID 또는 결제 ID 가운데 하나만 넣어 주세요');
  await s.change(s.box('lookup', '주문 ID'), '');
  await s.change(s.box('lookup', '결제 ID'), uuid(9).replace('a', 'A').replace('8000', 'ABCD'));
  await s.lookUp();
  assert.equal(s.alerts(), 'ID는 소문자 UUID로 넣어 주세요');
  assert.equal(s.server.count('GET', LOOKUP), 0);
});

test('R-T55 ③ 조회 결과는 금액·취소 줄과 가린 원문을 글자로 보이고, ID를 고치면 사라진다', async (t) => {
  const s = await openTools(t, { [`GET ${LOOKUP}`]: ok(lookupAnswer()) });
  await s.change(s.box('lookup', '주문 ID'), ` ${uuid(2)} `);
  await s.lookUp();
  assert.equal(s.server.calls.find((c) => c.path === LOOKUP).query, `?orderId=${uuid(2)}`);
  const text = s.part('lookup').querySelectorAll('td').map((n) => n.children.join(''));
  assert.deepEqual(text, [uuid(9), uuid(2), 'TOSS', 'ref-1', '50,000원', '12,000원', 'PAID', 'cancel-1', '1', '12,000원', 'FAILED', '38,000원', 'TIMEOUT']);
  for (const line of ['정규화 상태 PARTIAL', '결제사 총액 50,000원 · 남은 금액 38,000원', '취소 요약 성공 합 12,000원 · 모양 앎 예 · 대기 없음', '원문이 커서 요약만 표시합니다']) assert.ok(s.text().includes(line), line);
  assert.equal(s.all((n) => n.tag === 'pre')[0].children.join(''), JSON.stringify({ note: '<b>가림</b>' }, null, 2));
  await s.change(s.box('lookup', '결제 ID'), 'x');
  assert.equal(s.part('lookup').querySelectorAll('td').length, 0);
});

test('R-T55 ③ IR-02 조회하는 동안 ID를 고치면 잠금이 바로 풀리고, 늦은 답은 새 ID의 결과로 보이지 않는다', async (t) => {
  const late = held(ok(lookupAnswer()));
  const s = await openTools(t, { [`GET ${LOOKUP}`]: late });
  await s.change(s.box('lookup', '주문 ID'), uuid(2));
  await s.lookUp();
  assert.equal(s.button('결제사 원문 조회').props.disabled, true);
  await s.change(s.box('lookup', '주문 ID'), uuid(4));
  assert.equal(s.button('결제사 원문 조회').props.disabled, false);
  late.release();
  await s.settle();
  assert.equal(s.part('lookup').querySelectorAll('td').length, 0);
});

test('R-T55 ③ 읽지 못한 조회와 거절된 조회는 까닭을 알리고 다시 물을 수 있다', async (t) => {
  const s = await openTools(t, { [`GET ${LOOKUP}`]: ok({ payment: null }) });
  await s.change(s.box('lookup', '결제 ID'), uuid(9));
  await s.lookUp();
  assert.equal(s.alerts(), '조회 결과를 읽지 못했습니다. 다시 시도해 주세요');
  s.server.routes[`GET ${LOOKUP}`] = status(403, 'approval-role-required');
  await s.lookUp();
  assert.equal(s.alerts(), '이 업무를 처리할 역할이 아닙니다');
  assert.equal(s.button('결제사 원문 조회').props.disabled, false);
});

test('R-T55 ③ 조회와 요청은 서로의 입력·알림·잠금을 건드리지 않는다', async (t) => {
  const sending = held(accepted('PAYMENT_REFUND_RESEND'));
  const s = await openTools(t, { [`GET ${LOOKUP}`]: ok(lookupAnswer()), [`POST ${RESEND}`]: sending });
  await s.change(s.box('lookup', '주문 ID'), uuid(2));
  await s.lookUp();
  assert.equal(s.box('request', '주문 ID').value, '');
  await s.fill();
  await s.click(s.button('환불 재전송 요청'));
  assert.equal(s.button('결제사 원문 조회').props.disabled, false);
  await s.change(s.box('lookup', '주문 ID'), '');
  sending.release();
  await s.until(() => s.text().includes('환불 재전송 요청을 만들었습니다'), '알림');
  assert.equal(s.box('request', '주문 ID').value, uuid(2));
});

const TOOLS = [
  { button: '환불 재전송 요청', path: RESEND, kind: 'PAYMENT_REFUND_RESEND', text: '환불 재전송 요청을 만들었습니다. commander가 승인하면 기존 재시도가 같은 취소 ID로 다시 보냅니다.' },
  { button: '원장 정리 요청', path: CORRECTION, kind: 'PAYMENT_LEDGER_CORRECTION', text: '원장 정리 요청을 만들었습니다. commander가 승인하면 결제사 확인 뒤 원장을 한 번 보정합니다.' },
];
for (const { button, path, kind, text } of TOOLS) {
  test(`R-T55 ③ [${button}]은 제 경로로 한 번만 보내고, 만든 뒤에는 두 단추를 잠그고 목록을 다시 읽는다`, async (t) => {
    const sending = held(accepted(kind));
    const s = await openTools(t, { [`POST ${path}`]: sending });
    const lists = s.server.count('GET', LIST);
    await s.fill();
    await s.click(s.button(button));
    for (const other of TOOLS) assert.equal(s.button(other.button).props.disabled, true);
    sending.release();
    await s.until(() => s.text().includes(text), '알림');
    await s.settle();
    const [one, ...more] = s.sent(path);
    assert.deepEqual([one.body, more.length, s.server.writes().length], [BODY, 0, 1]);
    assert.match(one.key, /^[0-9a-f-]{36}$/);
    for (const other of TOOLS) assert.equal(s.button(other.button).props.disabled, true);
    assert.equal(s.server.count('GET', LIST), lists + 1);
    assert.equal(s.buttons('상세 열기').length, 1);
    // 초안을 고치면 새 요청을 만들 수 있다
    await s.change(s.box('request', '금액'), '13000');
    assert.deepEqual([s.button(button).props.disabled, s.buttons('상세 열기').length, s.text().includes(text)], [false, 0, false]);
  });
}

test('R-T55 ③ [상세 열기]는 만든 승인 업무로 간다', async (t) => {
  const s = await openTools(t, { [`POST ${RESEND}`]: accepted('PAYMENT_REFUND_RESEND') });
  await s.fill();
  await s.click(s.button('환불 재전송 요청'));
  await s.click(s.button('상세 열기'));
  assert.equal(s.server.count('GET', `${LIST}/ap-new`), 1);
});

test('R-T55 ③ 틀린 칸은 첫 까닭만 알리고 보내지 않으며, 고치면 까닭이 사라진다', async (t) => {
  const s = await openTools(t);
  for (const [label, value, text] of [['대상', 'x', '대상 ID는 소문자 UUID로 넣어 주세요'], ['시도', '4', '시도 번호는 0~3 정수로 넣어 주세요'], ['금액', '-1', '금액은 양의 정수로 넣어 주세요'], ['사유', '  ', '사유를 1~2,000자로 적어 주세요']]) {
    await s.fill({ [label]: value });
    await s.click(s.button('환불 재전송 요청'));
    assert.equal(s.alerts(), text);
    await s.change(s.box('request', label), DRAFT[label]);
    assert.equal(s.alerts(), '');
  }
  await s.change(s.box('request', '사유'), '가'.repeat(2_001));
  assert.equal(s.box('request', '사유').value.length, 2_000);
  assert.deepEqual(s.server.writes(), []);
});

test('R-T55 ③ 5xx 뒤 같은 초안은 같은 멱등 키로, 고친 초안은 새 키로 보낸다', async (t) => {
  const s = await openTools(t, { [`POST ${RESEND}`]: status(500) });
  await s.fill();
  await s.click(s.button('환불 재전송 요청'));
  assert.equal(s.alerts(), '요청을 처리하지 못했습니다. 다시 확인해 주세요');
  s.server.routes[`POST ${RESEND}`] = status(503, 'dependency-unavailable');
  await s.click(s.button('환불 재전송 요청'));
  assert.equal(s.alerts(), '의존 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  await s.change(s.box('request', '대상 종류'), 'GOODS');
  s.server.routes[`POST ${RESEND}`] = accepted('PAYMENT_REFUND_RESEND');
  await s.click(s.button('환불 재전송 요청'));
  const [first, again, other] = s.sent(RESEND);
  assert.equal(first.key, again.key);
  assert.notEqual(first.key, other.key);
  assert.equal(other.body.domain, 'GOODS');
});

test('R-T55 ③ 받았다는 답을 읽지 못하면 다시 보내지 못하게 잠그고 목록을 보라고 알린다', async (t) => {
  const s = await openTools(t, { [`POST ${CORRECTION}`]: accepted('PAYMENT_REFUND_RESEND') });
  await s.fill();
  await s.click(s.button('원장 정리 요청'));
  assert.equal(s.alerts(), '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.');
  for (const { button } of TOOLS) assert.equal(s.button(button).props.disabled, true);
  assert.equal(s.buttons('상세 열기').length, 0);
});

test('R-T55 ③ IR-02 보내는 동안 초안을 고치면 끝날 때까지 막고, 늦은 답을 새 초안의 결과로 알리지 않는다', async (t) => {
  const late = held(accepted('PAYMENT_REFUND_RESEND'));
  const s = await openTools(t, { [`POST ${RESEND}`]: late });
  await s.fill();
  await s.click(s.button('환불 재전송 요청'));
  await s.change(s.box('request', '금액'), '13000');
  assert.equal(s.button('환불 재전송 요청').props.disabled, true);
  late.release();
  await s.settle();
  assert.deepEqual([s.button('환불 재전송 요청').props.disabled, s.buttons('상세 열기').length, s.text().includes('요청을 만들었습니다')], [false, 0, false]);
});
