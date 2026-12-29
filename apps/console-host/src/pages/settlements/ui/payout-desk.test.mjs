// SCR-049 정산 지급의 승인 뒤 화면, 정산서 거르기와 상세, 지급 지연 배너, 확인 요청의 제외 목록(d5 §7.10). 진짜 연결 화면을 열고 서버 대역의 답만 바꾼다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

// 잔액을 본 시각은 KST로 보이고 받는다. 기기 시간대가 달라도 같아야 한다
process.env.TZ = 'America/New_York';

const DATE = '2026-12-28';
const EVENT = '0b8f1f2e-4a1d-4c1e-9b5a-0000000000e1';
const OPERATOR = '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1';
const BATCHES = '/v1/ops/payout-batches';
const SETTLEMENTS = '/v1/ops/settlements';
const REJECT = 'POST /v1/ops/approval-requests/approval-b-1/rejections';

const batch = (over = {}) => ({ batchId: 'b-1', pg: 'TOSS', pgStore: 'STANDARD', payoutDate: DATE, status: 'PENDING_APPROVAL', statementCount: 1, totalAmount: 1000, approvalDueAt: '2026-12-24T06:00:00.000Z', approvalId: 'approval-b-1', lastSubmitError: null, nextSubmitAt: null, submitDeadlineAt: null, ...over });
const approval = (over = {}) => ({ approvalId: 'approval-b-1', kind: 'PAYOUT_BATCH', targetRef: 'b-1', amount: 1000, status: 'PENDING_APPROVAL', requestedBy: { adminAccountId: OPERATOR, role: 'operator' }, requestedAt: '2026-12-24T00:00:00.000Z', dueAt: '2026-12-24T06:00:00.000Z', canApprove: true, ...over });
const statement = (id, over = {}) => ({
  statementId: id, promoterName: '별밤컴퍼니', kind: 'EVENT', eventId: EVENT, pg: 'TOSS', pgStore: 'STANDARD', periodStart: null, periodEnd: null,
  grossAmount: 1_000_000, refundAmount: 100_000, commissionAmount: 90_000, commissionVat: 9_000, offsetAmount: 50_000, adjustmentAmount: -20_000, returnFeeAmount: 3_000, payoutAmount: 734_000,
  revision: 1, excludedPayments: [], status: 'CONFIRMED', holdReason: null, payoutDate: DATE, payoutBankCode: '20', payoutAccountLast4: '1234', payoutBatchId: null, ...over,
});
const page = (items) => ok({ items, nextCursor: null });

async function openPayouts(t, { role = 'commander', b = batch(), approvals = [approval()], statements = [], detail = {}, routes = {} } = {}) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'me', role, displayName: '민호', designations: [] }),
    'GET /v1/ops/admin-accounts': page([{ adminAccountId: OPERATOR, displayName: '서준' }]),
    'GET /v1/ops/events': ok({ items: [{ eventId: EVENT, title: 'LUMEN 콘서트', startsAt: '2026-12-20T09:00:00.000Z', openAt: '2026-11-01T00:00:00.000Z', saleEndsAt: '2026-12-20T00:00:00.000Z', status: 'SCHEDULED' }], hasMore: false }),
    [`GET ${BATCHES}`]: page(b ? [b] : []),
    [`GET ${BATCHES}/b-1`]: ok({ batch: b, statements: [], payouts: [], holds: [], kycNotices: [], ...detail }),
    'GET /v1/ops/approval-requests': page(approvals),
    [`GET ${SETTLEMENTS}`]: page(statements),
    'GET /v1/ops/receivables': page([]),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/settlements/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/settlements?date=${DATE}` });
  await s.until(() => !s.text().includes('불러오는 중'), '정산 읽기');
  await s.settle();
  return s;
}
const byId = (s, id) => s.all((n) => n.id === id)[0];
const dialogText = (s) => s.all((n) => /dialog/.test(n.getAttribute('role') ?? '')).map((n) => textOf(n).replace(/\s+/g, ' ')).join(' ');
const queriesOf = (s, path) => s.server.calls.filter((c) => c.path === path).map((c) => new URLSearchParams(c.query));

test('SCR-049 ① 승인이 끝난 묶음은 승인됨으로 보이고, 지난 승인 기한이나 본인 승인 까닭을 적지 않는다', async (t) => {
  const s = await openPayouts(t, { b: batch({ status: 'SUBMITTED' }), approvals: [approval({ status: 'DONE', canApprove: false })] });
  assert.match(queriesOf(s, '/v1/ops/approval-requests')[0].toString(), /DONE/);
  assert.ok(s.text().includes('승인됨'));
  assert.ok(s.text().includes('승인이 끝난 묶음입니다'));
  assert.doesNotMatch(s.text(), /승인 기한 지남|요청자 본인은|승인 업무 없음|아직 없음/);
  assert.ok(s.text().includes('서준'), '요청한 사람의 이름이 없다');
});

test('SCR-049 ② 반려가 실패하면 까닭을 반려 창 안에 보이고 적은 사유를 남긴다', async (t) => {
  const s = await openPayouts(t, { routes: { [REJECT]: status(403, 'approval-self-not-allowed') } });
  await s.click(s.button('반려하기'));
  await s.change(byId(s, 'reject-reason'), '금액이 다르다');
  await s.click(s.button('반려'));
  await s.until(() => s.alerts() !== '', '까닭');
  assert.match(dialogText(s), /요청한 분은 승인할 수 없습니다/);
  assert.equal(byId(s, 'reject-reason').value, '금액이 다르다');
});

test('SCR-049 ② 승인 기한이 지나면 승인을 끄고 까닭을 적으며, 반려는 할 수 있다', async (t) => {
  const s = await openPayouts(t, { approvals: [approval({ dueAt: '2020-01-02T06:00:00.000Z' })] });
  assert.equal(s.button('지급 묶음 승인하기').props.disabled, true);
  assert.match(s.described(s.button('지급 묶음 승인하기')), /승인 기한이 지나/);
  assert.equal(s.button('반려하기').props.disabled, false);
});

test('SCR-049 ③ 포트원 잔액을 본 시각은 KST 지금으로 채워지고 그 시각 그대로 보낸다', async (t) => {
  const s = await openPayouts(t, { role: 'operator', routes: { [`POST ${BATCHES}`]: ok({ batchId: 'b-9' }) } });
  await s.click(s.button('확인 요청'));
  await s.change(byId(s, 'request-pg'), 'PORTONE');
  const typed = byId(s, 'request-observed').value;
  assert.ok(Math.abs(Date.parse(`${typed}:00+09:00`) - Date.now()) < 120_000, `KST 지금이 아니다: ${typed}`);
  await s.change(byId(s, 'request-balance'), '7000');
  await s.click(s.button('확인을 요청합니다'));
  const [call] = s.server.calls.filter((c) => c.method === 'POST');
  assert.equal(Date.parse(JSON.parse(call.body).portoneBalance.observedAt), Date.parse(`${typed}:00+09:00`));
});

test('SCR-049 ④ 확인을 요청하기 전에 묶일 금액과 보류·이의로 빠지는 정산서를 까닭과 함께 보인다', async (t) => {
  const statements = [statement('st-1'), statement('st-2', { status: 'HELD', holdReason: 'KYC', promoterName: '달빛기획' }), statement('st-3', { status: 'DISPUTED', promoterName: null }), statement('st-4', { status: 'SCHEDULED', payoutBatchId: 'b-0' })];
  const s = await openPayouts(t, { role: 'operator', statements });
  await s.click(s.button('확인 요청'));
  await s.settle();
  const text = dialogText(s);
  assert.match(text, /지금 확정된 정산서 1건 ₩734,000 · 빠지는 정산서 2건/);
  assert.match(text, /달빛기획 · LUMEN 콘서트.*KYC 필요/);
  assert.match(text, /상호 확인 전 · .*이의 처리 중/);
  const asked = queriesOf(s, SETTLEMENTS).at(-1);
  assert.deepEqual([asked.get('payoutDate'), asked.get('pg'), asked.get('pgStore')], [DATE, 'TOSS', 'STANDARD']);
});

test('SCR-049 ⑤ 정산서를 종류·상점·상태로 거르고 지급일과 상관없이 볼 수 있으며, 묶음은 다시 읽지 않는다', async (t) => {
  const s = await openPayouts(t, { statements: [statement('st-1')] });
  await s.change(byId(s, 'statement-kind'), 'PRODUCT');
  await s.change(byId(s, 'statement-store'), 'TOSS_ESCROW');
  await s.change(byId(s, 'statement-status'), 'DISPUTED');
  byId(s, 'statement-any-date').props.onChange({ target: { checked: true } });
  await s.settle();
  const last = queriesOf(s, SETTLEMENTS).at(-1);
  assert.deepEqual(['kind', 'pg', 'pgStore', 'status', 'payoutDate'].map((k) => last.get(k)), ['PRODUCT', 'TOSS', 'ESCROW', 'DISPUTED', null]);
  assert.equal(queriesOf(s, BATCHES).filter((q) => q.has('payoutDate')).length, 1);
});

test('SCR-049 ⑥ 정산서 상세는 조정과 반품 배송비까지 더한 셈과 지급 건을 보이고, ID와 은행 코드를 보이지 않는다', async (t) => {
  const paid = statement('0b8f1f2e-4a1d-4c1e-9b5a-0000000000f1', { status: 'SCHEDULED', payoutBatchId: 'b-1' });
  const payouts = [{ payoutId: 'po-1', statementId: paid.statementId, seq: 1, amount: 734_000, refPayoutId: 'REF-1', pgPayoutId: null, status: 'IN_PROGRESS', errorCode: null, transferCheck: null }];
  const s = await openPayouts(t, { statements: [paid], detail: { payouts } });
  assert.ok(s.text().includes('−₩17,000'), '조정·반품비 칸이 없다');
  await s.click(s.button('별밤컴퍼니'));
  await s.until(() => dialogText(s).includes('REF-1'), '지급 건');
  const text = dialogText(s);
  for (const part of ['LUMEN 콘서트', '−₩20,000', '+₩3,000', '₩734,000', '우리은행 ****1234', '지급 진행 중']) assert.ok(text.includes(part), `${part}이 없다: ${text}`);
  assert.doesNotMatch(s.text(), /0000000000f1|IN_PROGRESS|SCHEDULED/);
});

test('SCR-049 ⑦ 지급 요청이 끝까지 가지 못한 묶음은 까닭과 다음 시도를, 일부 실패한 묶음은 처리할 곳을 배너로 알린다', async (t) => {
  const late = await openPayouts(t, { b: batch({ status: 'APPROVED', lastSubmitError: 'BALANCE_SHORT', nextSubmitAt: '2026-12-28T03:10:00.000Z', submitDeadlineAt: '2026-12-28T13:00:00.000Z' }) });
  assert.match(late.text(), /지급이 늦어지고 있습니다.*잔액이 모자랍니다.*12\/28\(월\) 12:10 KST에 저절로 다시 보냅니다\(마감 12\/28\(월\) 22:00 KST\)/);
  await late.leave();
  const refused = await openPayouts(t, { b: batch({ status: 'APPROVED', lastSubmitError: 'SOME_PG_CODE' }) });
  assert.match(refused.text(), /저절로 다시 보내지 않습니다/);
  assert.doesNotMatch(refused.text(), /SOME_PG_CODE/);
  await refused.leave();
  const failed = await openPayouts(t, { b: batch({ status: 'PARTIAL_FAILED' }) });
  assert.match(failed.text(), /지급에 실패한 건이 있습니다/);
});

test('SCR-049 ⑧ 포트원 잔액은 적은 사람·시각과 원장 계산값을 함께 보이고, 다르면 작은 값으로 판정한다고 적는다', async (t) => {
  const s = await openPayouts(t, { b: batch({ pg: 'PORTONE', pgBalance: { amount: 182_450_000, ledgerAmount: 181_970_000, source: 'OPERATOR_CONSOLE', observedAt: '2026-12-24T02:40:00.000Z', observedBy: OPERATOR } }) });
  assert.match(s.text().replace(/\s+/g, ' '), /₩182,450,000 ?운영자 입력 · 포트원 콘솔 기준 · 서준 · 12\/24\(목\) 11:40 KST/);
  assert.match(s.text(), /이체 원장 계산값 ₩181,970,000.*차이 ₩480,000 · 작은 값으로 판정합니다/);
});

test('SCR-049 ⑨ 묶음이 없는 지급일은 빈 칸마다 까닭을 적고, 앞뒤 지급일은 주말을 건너뛴다', async (t) => {
  const s = await openPayouts(t, { b: null, approvals: [] });
  for (const part of ['에는 지급 묶음이 없습니다', '이 지급일의 정산서가 없습니다', '이 지급일에는 지급 묶음이 없습니다', '미수금이 없습니다']) assert.ok(s.text().includes(part), part);
  await s.click(s.button(/12\/25\(금\)/));
  await s.until(() => queriesOf(s, BATCHES).at(-1).get('payoutDate') === '2026-12-25', '앞 지급일');
  assert.ok(s.buttons(/12\/24\(목\)/).length === 1 && s.buttons(/12\/28\(월\)/).length === 1);
});

test('SCR-049 ⑩ CS 담당자에게는 정산 이의를 처리하는 곳을 알린다', async (t) => {
  const s = await openPayouts(t, { role: 'cs_lead' });
  assert.match(s.text(), /정산 지급은 관제 역할이 봅니다.*정산 이의는 CS 처리함에서 처리합니다/);
  assert.equal(s.server.count('GET', BATCHES), 0);
});
