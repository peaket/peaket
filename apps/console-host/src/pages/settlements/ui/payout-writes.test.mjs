// SCR-049 정산 지급의 쓰기(LCH-110, d5 §7.10, settlement §9). 진짜 연결 화면에서 누르고 서버 대역이 받은 요청을 본다: 돈이 움직이는 요청이 몇 번, 어떤 키와 토큰으로 나가는지.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const DATE = '2026-12-28';
const BATCHES = '/v1/ops/payout-batches';
const REAUTH = 'POST /v1/ops/auth/reauthentications';
const RECORD = `POST ${BATCHES}/b-2/portone-execution`;
const BILL = 'POST /v1/ops/receivables/r-1/billing';
const UNKNOWN = '처리되었는지 알 수 없습니다';

const batch = (id, over = {}) => ({ batchId: id, pg: 'TOSS', pgStore: 'STANDARD', payoutDate: DATE, status: 'PENDING_APPROVAL', statementCount: 1, totalAmount: 1000, approvalDueAt: '2026-12-25T06:00:00.000Z', approvalId: `approval-${id}`, ...over });
const detail = (b) => ({ ...b, batch: b, statements: [], payouts: [], holds: [], kycNotices: [] });
const B1 = batch('b-1');
const B2 = batch('b-2', { pg: 'PORTONE' });
const approval = { approvalId: 'approval-b-1', kind: 'PAYOUT_BATCH', targetRef: 'b-1', amount: 1000, status: 'PENDING_APPROVAL', requestedAt: '2026-12-25T00:00:00.000Z', dueAt: null, canApprove: true };
const receivable = { receivableId: 'r-1', promoterId: 'p-1', promoterName: '파트너 1', pg: 'TOSS', cause: 'CHARGEBACK', amount: 5000, remaining: 5000, status: 'OPEN', createdAt: '2026-01-01T00:00:00.000Z' };
const page = (items) => ok({ items, nextCursor: null });

async function openPayouts(t, routes = {}, role = 'commander') {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const server = serverOf({
    [`GET ${BATCHES}`]: page([B1, B2]),
    [`GET ${BATCHES}/b-1`]: ok(detail(B1)),
    [`GET ${BATCHES}/b-2`]: ok(detail(B2)),
    'GET /v1/ops/approval-requests': page([approval]),
    'GET /v1/ops/settlements': page([]),
    'GET /v1/ops/receivables': page([receivable]),
    [REAUTH]: ok({ next: 'DONE', reauthToken: 'tok-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/settlements/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/settlements?date=${DATE}` });
  await s.until(() => !s.text().includes('불러오는 중'), '정산 읽기');
  return s;
}
const sent = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
const bodyOf = (call) => JSON.parse(call.body);
const keyOf = (call) => call.headers['idempotency-key'];
const byId = (s, id) => s.all((n) => n.id === id)[0];
/** 고른 지급일의 묶음을 읽은 수. 지급이 있는 날을 알려고 날짜 없이 읽은 것은 세지 않는다 */
const reads = (s) => s.server.calls.filter((c) => c.method === 'GET' && c.path === BATCHES && /payoutDate=/.test(c.query)).length;
/** 재인증 창을 채우고 넘긴다 */
async function reauthenticate(s) {
  await s.change(s.all((n) => n.tag === 'input' && n.props.type === 'password')[0], 'pw');
  await s.change(s.all((n) => n.tag === 'input' && n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
}

test('LCH-110 ① 포트원 잔액이 숫자가 아니면 아무것도 보내지 않고, 적으면 잔액과 멱등 키를 한 번 싣고 창을 닫은 뒤 다시 읽는다', async (t) => {
  const s = await openPayouts(t, { [`POST ${BATCHES}`]: ok({ batchId: 'b-3' }) }, 'operator');
  await s.click(s.button('확인 요청'));
  await s.change(byId(s, 'request-pg'), 'PORTONE');
  await s.change(byId(s, 'request-balance'), '백만 원');
  await s.click(s.button('확인을 요청합니다'));
  assert.deepEqual(s.server.writes(), []);
  assert.ok(s.alerts().includes('포트원 지급대행 계좌 잔액을 적어 주세요'));
  assert.ok(byId(s, 'request-title'), '적던 창이 닫혔다');
  await s.change(byId(s, 'request-balance'), '1,200,000');
  await s.click(s.button('확인을 요청합니다'));
  const [call, ...more] = sent(s, `POST ${BATCHES}`);
  assert.equal(more.length, 0);
  assert.deepEqual([bodyOf(call).pg, bodyOf(call).payoutDate, bodyOf(call).portoneBalance.amount], ['PORTONE', DATE, 1_200_000]);
  assert.ok(keyOf(call));
  assert.equal(byId(s, 'request-title'), undefined);
  assert.equal(reads(s), 2);
  assert.ok(s.text().includes('지급 묶음 확인을 요청했습니다'));
});

test('LCH-110 ① 닫은 확인 요청 창을 다시 열면 적던 값이 남아 있다', async (t) => {
  const s = await openPayouts(t, {}, 'operator');
  await s.click(s.button('확인 요청'));
  await s.change(byId(s, 'request-pg'), 'PORTONE');
  await s.change(byId(s, 'request-balance'), '7000');
  await s.click(s.button('닫기'));
  await s.click(s.button('확인 요청'));
  assert.equal(byId(s, 'request-balance').value, '7000');
});

test('LCH-110 ① 확인 요청의 답을 듣지 못하면 모른다고 적고 창을 둔 채 다시 읽으며, 이미 있는 묶음이면 창을 닫는다', async (t) => {
  const s = await openPayouts(t, { [`POST ${BATCHES}`]: offline }, 'operator');
  await s.click(s.button('확인 요청'));
  await s.click(s.button('확인을 요청합니다'));
  await s.until(() => s.alerts().includes(UNKNOWN), '모름 알림');
  assert.ok(byId(s, 'request-title'));
  assert.equal(reads(s), 2);
  s.server.routes[`POST ${BATCHES}`] = status(409, 'payout-batch-exists');
  await s.click(s.button('확인을 요청합니다'));
  assert.ok(s.alerts().includes('이미 요청한 묶음입니다.'));
  assert.equal(byId(s, 'request-title'), undefined);
});

test('LCH-110 ② 승인은 재인증을, 반려는 사유를 채우기 전에는 아무것도 보내지 않는다', async (t) => {
  const s = await openPayouts(t);
  await s.click(s.button('지급 묶음 승인하기'));
  assert.ok(byId(s, 'reauth-d') && textOf(byId(s, 'reauth-d')).includes('지급한 돈은 결제사가 되돌려 주지 않습니다'));
  await s.click(s.button('확인하고 계속'));
  await s.click(s.button('취소'));
  await s.click(s.button('반려하기'));
  assert.equal(s.button('반려').props.disabled, true);
  await s.change(byId(s, 'reject-reason'), '   ');
  assert.equal(s.button('반려').props.disabled, true);
  assert.deepEqual(s.server.writes(), []);
});

const APPROVE = 'POST /v1/ops/approval-requests/approval-b-1/approvals';
const REJECT = 'POST /v1/ops/approval-requests/approval-b-1/rejections';

test('LCH-110 ② 승인은 재인증 토큰과 판(If-Match)을 실어 한 번 나가고 다시 읽는다', async (t) => {
  const s = await openPayouts(t, { [APPROVE]: ok({ ...approval, status: 'EXECUTING' }) });
  await s.click(s.button('지급 묶음 승인하기'));
  await reauthenticate(s);
  await s.until(() => s.text().includes('지급 묶음을 승인하고 결제사에 지급을 요청했습니다'), '승인 알림');
  const [call, ...more] = sent(s, APPROVE);
  assert.equal(more.length, 0);
  assert.deepEqual([call.headers['if-match'], call.headers['x-reauth-token'], bodyOf(call)], ['"1"', 'tok-1', {}]);
  assert.equal(reads(s), 2);
});

test('LCH-110 ② 반려는 사유와 서버가 준 판(If-Match)을 실어 한 번 나가고 창을 닫는다', async (t) => {
  const s = await openPayouts(t, { 'GET /v1/ops/approval-requests': page([{ ...approval, version: 3 }]), [REJECT]: ok({}) });
  await s.click(s.button('반려하기'));
  await s.change(byId(s, 'reject-reason'), ' 금액이 다르다 ');
  await s.click(s.button('반려'));
  await s.until(() => s.text().includes('지급 묶음을 반려했습니다'), '반려 알림');
  const [call, ...more] = sent(s, REJECT);
  assert.equal(more.length, 0);
  assert.deepEqual([call.headers['if-match'], bodyOf(call)], ['"3"', { reason: '금액이 다르다' }]);
  assert.equal(byId(s, 'reject-reason'), undefined);
});

test('LCH-110 ② 승인이 이미 처리됐으면(409) 성공이라고 적지 않고 다시 읽는다', async (t) => {
  const s = await openPayouts(t, { [APPROVE]: status(409, 'approval-not-pending') });
  await s.click(s.button('지급 묶음 승인하기'));
  await reauthenticate(s);
  await s.until(() => s.alerts() !== '', '거절 알림');
  assert.equal(sent(s, APPROVE).length, 1);
  assert.ok(!s.alerts().includes(UNKNOWN));
  assert.equal(reads(s), 2);
});

test('LCH-110 ③ 포트원 실행 기록은 고른 묶음으로 일괄 지급 ID를 한 번 보내고 칸을 비운다', async (t) => {
  const s = await openPayouts(t, { [RECORD]: ok({}) }, 'operator');
  await s.click(s.all((n) => n.tag === 'article')[1]);
  await s.until(() => s.buttons('실행 기록 저장하기').length === 1, '포트원 묶음');
  const input = () => s.all((n) => n.getAttribute('aria-label') === '포트원 일괄 지급 ID')[0];
  await s.change(input(), ' bulk-9 ');
  await s.click(s.button('실행 기록 저장하기'));
  assert.deepEqual(s.server.writes(), [], '확인 창 전에 나갔다');
  await s.click(s.button('기록하기'));
  const [call, ...more] = sent(s, RECORD);
  assert.equal(more.length, 0);
  assert.deepEqual(bodyOf(call), { bulkPayoutId: 'bulk-9' });
  assert.equal(input().value, '');
});

/** 미수금 청구 창을 열고 사유를 적는다 */
async function openBilling(s) {
  await s.click(s.button('청구'));
  await s.change(s.all((n) => n.tag === 'textarea')[0], '두 번 알렸다');
}
const billingOpen = (s) => s.buttons('재인증하고 실행').length === 1;
async function sendBilling(s) {
  await s.click(s.button('재인증하고 실행'));
  await reauthenticate(s);
}

test('LCH-110 ④ 미수금 동작은 답을 듣지 못하거나 503이면 창과 사유를 두고 같은 멱등 키로 다시 보낸다', async (t) => {
  const s = await openPayouts(t, { [BILL]: offline });
  await openBilling(s);
  await sendBilling(s);
  await s.until(() => s.alerts() !== '', '첫 실패');
  assert.ok(billingOpen(s));
  s.server.routes[BILL] = status(503, 'payout-dependency-unavailable');
  await sendBilling(s);
  await s.until(() => s.alerts().includes('정산 서버에 잠시 닿지 못했습니다'), '둘째 실패');
  s.server.routes[BILL] = ok({ receivable: { ...receivable, status: 'BILLED' }, amount: 5000 });
  await sendBilling(s);
  await s.until(() => s.text().includes('청구했습니다'), '성공');
  const calls = sent(s, BILL);
  assert.equal(new Set(calls.map(keyOf)).size, 1, '다시 보내며 키가 바뀌었다');
  assert.deepEqual(new Set(calls.map((c) => c.headers['x-reauth-token'])), new Set(['tok-1']));
  assert.deepEqual(bodyOf(calls.at(-1)), { reason: '두 번 알렸다' });
  // 답의 값으로 그 줄만 바꾸고 다시 묻지 않는다
  assert.equal(billingOpen(s), false);
  assert.equal(s.buttons('회수 기록').length, 1);
  assert.equal(s.server.count('GET', '/v1/ops/receivables'), 1);
});

test('LCH-110 ④ 미수금 동작이 409면 창을 닫고 다시 읽으며, 다시 열면 새 키와 빈 사유로 시작한다', async (t) => {
  const s = await openPayouts(t, { [BILL]: status(409, 'receivable-not-open') });
  await openBilling(s);
  await sendBilling(s);
  await s.until(() => s.server.count('GET', '/v1/ops/receivables') === 2, '다시 읽기');
  assert.equal(billingOpen(s), false);
  await s.click(s.button('청구'));
  assert.equal(s.all((n) => n.tag === 'textarea')[0].value, '');
  await openBilling(s);
  await sendBilling(s);
  assert.equal(new Set(sent(s, BILL).map(keyOf)).size, 2);
});

test('LCH-110 ④ 사유가 비면 재인증을 열지 않고 그 칸을 짚으며, 서버의 422는 그 칸에 초점을 준다', async (t) => {
  const s = await openPayouts(t, { [BILL]: status(422, 'invalid-receivable-action') });
  await s.click(s.button('청구'));
  await s.click(s.button('재인증하고 실행'));
  assert.equal(byId(s, 'reauth-h'), undefined);
  assert.ok(s.alerts().includes('사유를 1~2,000자로 적어 주세요'));
  await openBilling(s);
  await sendBilling(s);
  await s.until(() => sent(s, BILL).length === 1 && byId(s, 'reauth-h') === undefined, '서버 거절');
  assert.equal(s.focused().tag, 'textarea');
  assert.equal(textOf(s.all((n) => n.id === 'receivable-action-title')[0]), '미수금을 청구합니다');
});

test('LCH-110 ① 포트원 잔액을 비워 두면 0원으로 보내지 않고 적으라고 알린다. 0은 적은 값이라 보낸다', async (t) => {
  const s = await openPayouts(t, { [`POST ${BATCHES}`]: ok({ batchId: 'b-3' }) }, 'operator');
  await s.click(s.button('확인 요청'));
  await s.change(byId(s, 'request-pg'), 'PORTONE');
  await s.change(byId(s, 'request-balance'), '  ');
  await s.click(s.button('확인을 요청합니다'));
  assert.deepEqual(s.server.writes(), []);
  assert.ok(s.alerts().includes('포트원 지급대행 계좌 잔액을 적어 주세요'));
  await s.change(byId(s, 'request-balance'), '0');
  await s.click(s.button('확인을 요청합니다'));
  assert.equal(bodyOf(sent(s, `POST ${BATCHES}`)[0]).portoneBalance.amount, 0);
});

test('LCH-110 ① 확인 요청의 답을 듣지 못해 다시 누르면 같은 멱등 키를 쓰고, 거절된 뒤에는 새 키를 쓴다', async (t) => {
  const s = await openPayouts(t, { [`POST ${BATCHES}`]: status(503) }, 'operator');
  await s.click(s.button('확인 요청'));
  const send = async () => {
    await s.click(s.button('확인을 요청합니다'));
    await s.until(() => !s.button('확인을 요청합니다').props.disabled, '답');
  };
  await send();
  assert.notEqual(s.alerts(), '');
  s.server.routes[`POST ${BATCHES}`] = status(422, 'invalid-payout-batch');
  await send();
  await send();
  const keys = sent(s, `POST ${BATCHES}`).map(keyOf);
  assert.equal(keys.length, 3);
  assert.equal(keys[0], keys[1], '답을 듣지 못한 요청이 새 요청으로 나갔다');
  assert.notEqual(keys[1], keys[2]);
});

test('LCH-110 포트원 일괄 지급 ID는 적은 묶음에만 남고, 다른 묶음의 칸에 따라가지 않는다', async (t) => {
  const B4 = batch('b-4', { pg: 'PORTONE' });
  const s = await openPayouts(t, { [`GET ${BATCHES}`]: page([B2, B4]), [`GET ${BATCHES}/b-4`]: ok(detail(B4)) }, 'operator');
  const bulkId = () => s.all((n) => n.getAttribute('aria-label') === '포트원 일괄 지급 ID')[0];
  await s.until(() => bulkId(), '첫 묶음');
  await s.change(bulkId(), 'bulk-b-2');
  const rows = s.all((n) => n.tag === 'article' && n.closest('[aria-labelledby="h-batches"]'));
  assert.equal(rows.length, 2);
  await s.click(rows[1]);
  await s.until(() => s.server.count('GET', `${BATCHES}/b-4`) === 1 && bulkId(), '둘째 묶음');
  assert.equal(bulkId().value, '');
});

test('LCH-110 POL-039 commander에게는 확인 요청과 실행 기록이 꺼져 있고 까닭이 보이며, 승인은 할 수 있다', async (t) => {
  const s = await openPayouts(t);
  assert.equal(s.button('확인 요청').props.disabled, true);
  assert.match(s.described(s.button('확인 요청')), /운영자가 합니다/);
  await s.until(() => s.buttons('지급 묶음 승인하기').length === 1, '상세');
  assert.equal(s.button('지급 묶음 승인하기').props.disabled, false);
});
