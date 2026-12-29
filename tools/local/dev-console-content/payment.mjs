// payment DB: 판매자 확인(KYC)·지급 계좌, 정산서·지급 묶음·지급, 이의·조정, 파트너 미수금.
// 배경 작업:
// - 지급 묶음은 next_submit_at을 비워 전송 일꾼이 집지 않는다. 승인 대기 묶음의 지급일은 앞으로 엿새 넘게 남은 영업일이다(그 전날 15시가 지나면 제품이 스스로 만료시킨다).
// - 끝난 지급은 포트원 이체 대조와 토스 잔액 대사를 마친 것으로 두고, 끝나지 않은 지급(REQUESTED·IN_PROGRESS)은 만들지 않는다.
// - 이의는 CS 건을 연 것으로 둔다. 포트원 파트너(portone_partner)와 토스 셀러는 넣지 않아 대행사를 부르지 않는다.
import { DAY, HOUR, MIN, addBusinessDays, atKst, between, iso, json, kstDate, table, uid } from './lib.mjs';

export const batchIdOf = (key) => uid('payout-batch', key);
export const statementIdOf = (key) => uid('statement', key);
export const adjustmentApprovalId = (key) => uid('approval', `adjustment-${key}`);

/** 지급 묶음. day는 오늘에서 몇 영업일 떨어진 지급일인가 */
export const BATCHES = Object.freeze([
  { key: 'p-28', pg: 'PORTONE', day: -28, status: 'COMPLETED', promoters: ['byeolmuri', 'hanbit'] },
  { key: 't-25', pg: 'TOSS', day: -25, status: 'COMPLETED', promoters: ['dodam', 'sorimaru'] },
  { key: 'p-21', pg: 'PORTONE', day: -21, status: 'COMPLETED', promoters: ['byeolmuri', 'onnuri', 'sorimaru'] },
  { key: 't-18', pg: 'TOSS', day: -18, status: 'COMPLETED', promoters: ['byeolmuri', 'dodam'] },
  { key: 't-15', pg: 'TOSS', day: -15, status: 'EXPIRED', promoters: [] },
  { key: 'p-13', pg: 'PORTONE', day: -13, status: 'COMPLETED', promoters: ['hanbit', 'dodam'] },
  { key: 't-10', pg: 'TOSS', day: -10, status: 'COMPLETED', promoters: ['sorimaru', 'onnuri', 'byeolmuri'] },
  { key: 'p-6', pg: 'PORTONE', day: -6, status: 'PARTIAL_FAILED', promoters: ['byeolmuri', 'hanbit', 'onnuri'], failed: 'hanbit' },
  { key: 't-3', pg: 'TOSS', day: -3, status: 'COMPLETED', promoters: ['dodam', 'hanbit'] },
  { key: 'p-1', pg: 'PORTONE', day: -1, status: 'COMPLETED', promoters: ['sorimaru', 'byeolmuri'] },
  { key: 't+0', pg: 'TOSS', day: 0, status: 'COMPLETED', promoters: ['hanbit', 'dodam'] },
  { key: 't+1', pg: 'TOSS', day: 1, status: 'APPROVED', promoters: ['byeolmuri', 'sorimaru'] },
  { key: 'p+7', pg: 'PORTONE', day: 7, status: 'PENDING_APPROVAL', promoters: ['hanbit', 'dodam'] },
  { key: 't+8', pg: 'TOSS', day: 8, status: 'PENDING_APPROVAL', promoters: ['onnuri', 'dodam', 'byeolmuri'] },
  { key: 'p+10', pg: 'PORTONE', day: 10, status: 'PREPARED', promoters: ['byeolmuri', 'onnuri'] },
]);
const STATEMENT_OF_BATCH = Object.freeze({ COMPLETED: 'PAID', APPROVED: 'SCHEDULED', PENDING_APPROVAL: 'CONFIRMED', PREPARED: 'CONFIRMED' });
export const BANKS = Object.freeze({ byeolmuri: ['088', '2011'], hanbit: ['004', '2012'], dodam: ['020', '2013'], sorimaru: ['011', '2014'], onnuri: ['081', '2015'], saebyeok: ['003', '2016'], motungi: ['090', '2017'] });

const commissionOf = (net, rate) => Math.floor((net * rate) / 10_000);
/** 정산서 한 장의 금액. 지급액 = 매출 − 환급 − 수수료 − 부가세 − 상계 + 조정 */
function amounts(gross, refund, rate, { offset = 0, adjustment = 0 } = {}) {
  const commission = commissionOf(gross - refund, rate);
  const vat = Math.floor(commission / 10);
  return { gross_amount: gross, refund_amount: refund, commission_amount: commission, commission_vat: vat, offset_amount: offset, adjustment_amount: adjustment, commission_rate_bp: rate, payout_amount: gross - refund - commission - vat - offset + adjustment };
}

/** 정산서와 묶음. 금액은 같은 열쇠면 늘 같다 */
export function settlementPlan(w) {
  const statements = [];
  // 상품 정산서의 정산 주(월~일). 파트너마다 다른 주를 쓴다(같은 파트너·결제사·주에 살아 있는 정산서는 하나다)
  const weekOf = new Map();
  const nextWeek = (promoter, pg) => {
    const k = `${promoter}:${pg}`;
    const n = (weekOf.get(k) ?? 0) + 1;
    weekOf.set(k, n);
    return n;
  };
  const product = (key, promoterKey, pg, status, payoutDate, extra = {}) => {
    const promoter = w.promoterOf.get(promoterKey);
    const back = nextWeek(promoterKey, pg);
    const monday = Date.parse(`${w.today}T00:00:00Z`) - ((new Date(`${w.today}T00:00:00Z`).getUTCDay() + 6) % 7) * DAY - (back + 1) * 7 * DAY;
    const gross = between(`gross-${key}`, 40, 420) * 10_000;
    const refund = extra.refund ?? Math.round((gross * between(`refund-${key}`, 0, 9)) / 100);
    const s = {
      key, id: statementIdOf(key), promoter, kind: 'PRODUCT', eventId: null, pg, status, payoutDate, periodStart: new Date(monday).toISOString().slice(0, 10), periodEnd: new Date(monday + 6 * DAY).toISOString().slice(0, 10),
      ...extra, amounts: amounts(gross, refund, promoter.rate, extra),
    };
    statements.push(s);
    return s;
  };
  const ofEvent = (key, eventKey, pg, status, payoutDate, extra = {}) => {
    const event = w.eventOf.get(eventKey);
    const items = w.orders.filter((o) => o.event === event && o.sold).flatMap((o) => o.items);
    const gross = items.reduce((sum, x) => sum + x.price, 0);
    const refund = items.filter((x) => x.cancelled).reduce((sum, x) => sum + Math.round(x.price * 0.9), 0);
    const s = { key, id: statementIdOf(key), promoter: event.promoter, kind: 'EVENT', eventId: event.id, pg, status, payoutDate, ...extra, amounts: amounts(gross, refund, event.promoter.rate, extra) };
    statements.push(s);
    return s;
  };

  const eventOfBatch = { 'p-13:hanbit': 'dawn-three', 'p-13:dodam': 'hanbit-jazz' };
  const batches = BATCHES.map((b) => {
    const payoutAt = addBusinessDays(w.now, b.day);
    const payoutDate = kstDate(payoutAt);
    const members = b.promoters.map((p) => {
      const status = b.failed === p ? 'FAILED' : b.status === 'PARTIAL_FAILED' ? 'PAID' : STATEMENT_OF_BATCH[b.status];
      const key = `${b.key}:${p}`;
      return eventOfBatch[key] ? ofEvent(key, eventOfBatch[key], b.pg, status, payoutDate, { batch: b.key }) : product(key, p, b.pg, status, payoutDate, { batch: b.key, offset: key === 't-10:onnuri' ? 120_000 : 0 });
    });
    const preparedAt = atKst(kstDate(addBusinessDays(payoutAt, -3)), 9, 5);
    return { ...b, id: batchIdOf(b.key), payoutDate, preparedAt: Math.min(preparedAt, w.now - 3 * HOUR), approvedAt: Math.min(preparedAt + 6 * HOUR, w.now - 2 * HOUR), paidAt: Math.min(atKst(payoutDate, 14, 20), w.now - 30 * MIN), members, total: members.reduce((s, m) => s + m.amounts.payout_amount, 0) };
  });
  const dateIn = (n) => kstDate(addBusinessDays(w.now, n));
  // 묶음에 들지 않은 정산서: 통지·이의·보류·이월
  ofEvent('open:dalmuri', 'dalmuri', 'TOSS', 'NOTIFIED', dateIn(9));
  product('open:notified-1', 'onnuri', 'PORTONE', 'NOTIFIED', dateIn(9));
  product('open:notified-2', 'saebyeok', 'TOSS', 'NOTIFIED', dateIn(10));
  product('open:disputed-1', 'hanbit', 'TOSS', 'DISPUTED', dateIn(9));
  product('open:disputed-2', 'dodam', 'PORTONE', 'DISPUTED', dateIn(10));
  product('open:held-kyc', 'saebyeok', 'PORTONE', 'HELD', dateIn(7), { hold: 'KYC' });
  product('open:held-account', 'sorimaru', 'PORTONE', 'HELD', dateIn(7), { hold: 'ACCOUNT_CHANGE' });
  product('open:held-sale', 'motungi', 'TOSS', 'HELD', dateIn(8), { hold: 'SALE_SUSPENDED' });
  product('open:carried', 'motungi', 'PORTONE', 'CARRIED_OVER', null, { refund: 0 });
  return { statements, batches, statementOf: new Map(statements.map((s) => [s.key, s])), batchOf: new Map(batches.map((b) => [b.key, b])) };
}

/** 이의. 결과가 없는 둘은 ops의 STATEMENT_DISPUTE 건으로 이어진다 */
export const DISPUTES = Object.freeze([
  { key: 'd1', statement: 'open:disputed-1', code: 'REFUND_AMOUNT', detail: '현장에서 이미 돌려준 두 건이 환급에 한 번 더 들어 있습니다. 현장 환불 장부를 붙입니다.', daysAgo: 1 },
  { key: 'd2', statement: 'open:disputed-2', code: 'COMMISSION', detail: '계약을 바꾼 날 뒤의 판매에 예전 수수료율이 적용됐습니다.', daysAgo: 2 },
  { key: 'd3', statement: 't-10:sorimaru', code: 'GROSS_AMOUNT', detail: '단체 주문 한 건이 빠졌습니다.', daysAgo: 19, result: 'ADJUSTED', note: '빠진 주문을 확인해 조정으로 더했습니다' },
  { key: 'd4', statement: 't-18:dodam', code: 'OTHER', detail: '배송비가 왜 빠졌는지 알고 싶습니다.', daysAgo: 28, result: 'DISMISSED', note: '배송비는 판매자가 직접 받는 계약이라 정산에 들지 않습니다' },
]);
/** 수기 조정. approval은 ops의 SETTLEMENT_ADJUSTMENT 승인 업무다 */
export const ADJUSTMENTS = Object.freeze([
  { key: 'a1', statement: 'open:disputed-1', dispute: 'd1', code: 'REFUND_AMOUNT', amount: 98_000, status: 'PENDING', hoursAgo: 5, note: '현장 환불 두 건(49,000원씩)이 이중으로 빠진 것을 결제 기록으로 확인했습니다.' },
  { key: 'a2', statement: 't-10:sorimaru', dispute: 'd3', code: 'GROSS_AMOUNT', amount: 154_000, status: 'APPLIED', hoursAgo: 17 * 24, note: '빠진 단체 주문 한 건을 더했습니다.' },
  { key: 'a3', statement: 'open:disputed-2', dispute: 'd2', code: 'COMMISSION', amount: -30_000, status: 'VOID', hoursAgo: 30, note: '부호를 잘못 적어 다시 요청합니다.' },
]);

/** 미수금. remaining이 남은 돈이다 */
export const RECEIVABLES = Object.freeze([
  { key: 'r1', promoter: 'onnuri', cause: 'REFUND_AFTER_PAYOUT', amount: 480_000, remaining: 360_000, status: 'OPEN', event: 'onnuri-gala', daysAgo: 12, moves: [['OFFSET', 120_000, 't-10:onnuri', 11]] },
  { key: 'r2', promoter: 'sorimaru', cause: 'REFUND_AFTER_PAYOUT', amount: 1_056_000, remaining: 1_056_000, status: 'BILLED', event: 'sorimaru-newyear', daysAgo: 5, action: 'BILLED' },
  { key: 'r3', promoter: 'dodam', cause: 'CHARGEBACK', amount: 66_000, remaining: 0, status: 'CLOSED', daysAgo: 25, moves: [['COLLECTED', 66_000, null, 20]], action: 'COLLECTED' },
  { key: 'r4', promoter: 'motungi', cause: 'NEGATIVE_STATEMENT', amount: 42_000, remaining: 42_000, status: 'OPEN', daysAgo: 8 },
  { key: 'r5', promoter: 'dalbit', cause: 'COMPENSATION_ADVANCE', amount: 90_000, remaining: 0, status: 'WRITTEN_OFF', daysAgo: 38, moves: [['WRITE_OFF', 90_000, null, 9]], action: 'WRITE_OFF' },
  { key: 'r6', promoter: 'hanbit', cause: 'CHARGEBACK', amount: 132_000, remaining: 32_000, status: 'GUARANTEE', event: 'dawn-three', daysAgo: 15, moves: [['GUARANTEE', 100_000, null, 7]] },
]);

export function paymentTables(w) {
  const plan = settlementPlan(w);
  const kyc = w.promoters.map((p, i) => {
    const status = i < 5 ? 'VERIFIED' : i === 7 ? 'REJECTED' : 'PENDING';
    return { promoter_id: p.id, status, business_verified: status === 'VERIFIED', representative_verified: status === 'VERIFIED', verified_at: status === 'VERIFIED' ? iso(w.now - (80 - i * 5) * DAY) : null, source: 'MANUAL', updated_at: iso(w.now - (i + 1) * DAY), legal_name: p.name, representative: p.rep };
  });
  const accounts = Object.entries(BANKS).map(([key, [bank, last4]], i) => {
    const changed = key === 'sorimaru' ? w.now - DAY : w.now - (60 + i) * DAY;
    return { promoter_id: w.promoterOf.get(key).id, bank_code: bank, account_last4: last4, version: key === 'sorimaru' ? 2 : 1, changed_at: iso(changed), hold_until: iso(changed + 7 * DAY), holder_verified: true };
  });
  const audit = (batch, event, reason, at, approver = w.staff.second) => ({ id: uid('batch-audit', `${batch.key}-${event}`), batch_id: batch.id, approval_id: payoutApprovalId(batch.key), event, reason, requester_id: w.staff.minho, approver_id: event === 'EXPIRED' ? null : approver, amount: batch.total, currency: 'KRW', created_at: iso(at), postponed_payout_date: event === 'EXPIRED' ? kstDate(addBusinessDays(atKst(batch.payoutDate), 2)) : null });
  const settled = (b) => b.status === 'COMPLETED' || b.status === 'PARTIAL_FAILED';
  const batches = plan.batches.map((b) => ({
    id: b.id, pg: b.pg, pg_store: 'STANDARD', payout_date: b.payoutDate, total_amount: b.total, statement_count: b.members.length, approval_id: settled(b) || b.status === 'APPROVED' ? payoutApprovalId(b.key) : null,
    portone_bulk_payout_id: b.pg === 'PORTONE' && settled(b) ? `console-dummy-bulk-${b.payoutDate}` : null, pg_balance_krw: b.total + 5_000_000, pg_balance_source: 'OPERATOR_CONSOLE', pg_balance_observed_at: iso(b.preparedAt), pg_balance_observed_by: w.staff.minho,
    pg_balance_ledger_krw: b.total + 5_000_000, status: b.status, created_at: iso(b.preparedAt), updated_at: iso(settled(b) ? b.paidAt : b.status === 'APPROVED' ? b.approvedAt : b.preparedAt), submit_attempts: settled(b) ? 1 : 0,
    postponed_payout_date: b.status === 'EXPIRED' ? kstDate(addBusinessDays(atKst(b.payoutDate), 2)) : null, postponed_promoter_ids: b.status === 'EXPIRED' ? json([]) : null,
  }));
  const batchOf = (s) => (s.batch ? plan.batchOf.get(s.batch) : undefined);
  const calculatedAt = (s) => {
    const b = batchOf(s);
    return b ? b.preparedAt - 6 * DAY : w.now - 2 * DAY - between(`calc-${s.key}`, 1, 20) * HOUR;
  };
  const statements = plan.statements.map((s) => {
    const bank = BANKS[s.promoter.key];
    const at = calculatedAt(s);
    const b = batchOf(s);
    return {
      id: s.id, promoter_id: s.promoter.id, kind: s.kind, event_id: s.eventId, pg: s.pg, pg_store: 'STANDARD', period_start: s.periodStart ?? null, period_end: s.periodEnd ?? null, ...s.amounts, status: s.status, hold_reason: s.hold ?? null,
      dispute_due_at: s.status === 'NOTIFIED' || s.status === 'DISPUTED' ? iso(atKst(kstDate(addBusinessDays(w.now, 6)), 18)) : iso(at + 3 * DAY), payout_date: s.payoutDate, payout_bank_code: bank?.[0] ?? null, payout_account_last4: bank?.[1] ?? null,
      created_at: iso(at), updated_at: iso(b && settled(b) ? b.paidAt : at + HOUR), payout_batch_id: b?.id ?? null,
    };
  });
  const trail = plan.statements.flatMap((s) => {
    const b = batchOf(s);
    const at = calculatedAt(s);
    const steps = [['CALCULATED', 'NOTIFIED', '정산서를 통지했습니다', at + HOUR]];
    if (s.status === 'DISPUTED') steps.push(['NOTIFIED', 'DISPUTED', '파트너가 이의를 냈습니다', at + 5 * HOUR]);
    if (s.status === 'HELD') steps.push(['NOTIFIED', 'HELD', '지급을 보류했습니다', at + 6 * HOUR]);
    if (s.status === 'CARRIED_OVER') steps.push(['NOTIFIED', 'CARRIED_OVER', '지급액이 최소 금액보다 적어 다음 정산으로 넘깁니다', at + 6 * HOUR]);
    if (b) steps.push(['NOTIFIED', 'CONFIRMED', '이의 기한이 지났습니다', at + 3 * DAY]);
    if (b && (settled(b) || b.status === 'APPROVED')) steps.push(['CONFIRMED', 'SCHEDULED', '지급 묶음을 승인했습니다', b.approvedAt]);
    if (b && settled(b)) steps.push(['SCHEDULED', s.status, s.status === 'PAID' ? '지급이 끝났습니다' : '은행이 이체를 거절했습니다', b.paidAt]);
    return steps.map(([from, to, reason, when], i) => ({ id: uid('statement-audit', `${s.key}-${i}`), statement_id: s.id, from_status: from, to_status: to, reason, actor: 'settlement-due', created_at: iso(when) }));
  });
  const payouts = plan.batches.filter(settled).flatMap((b) =>
    b.members.map((s) => {
      const failed = s.status === 'FAILED';
      return {
        id: payoutIdOf(s.key), batch_id: b.id, statement_id: s.id, seq: 1, amount: s.amounts.payout_amount, ref_payout_id: `console-dummy-${s.key.replace(/[^a-z0-9]/g, '-')}`, pg_payout_id: `dummy_${uid('pg-payout', s.key).slice(9, 23)}`, status: failed ? 'FAILED' : 'COMPLETED',
        error_code: failed ? 'ACCOUNT_CLOSED' : null, failure_class: failed ? 'ACCOUNT' : null, transfer_check: b.pg === 'PORTONE' ? 'MATCHED' : null, transfer_checked_at: b.pg === 'PORTONE' ? iso(b.paidAt + HOUR) : null, created_at: iso(b.approvedAt), updated_at: iso(b.paidAt), payout_date: b.payoutDate, sent_at: iso(b.approvedAt + HOUR),
      };
    }),
  );
  const reconciliations = plan.batches.filter((b) => b.pg === 'TOSS').map((b, i) => {
    const diff = i === 2 ? -1_200 : 0;
    const expected = 5_000_000 + i * 730_000;
    return { id: uid('reconciliation', b.key), pg: 'TOSS', pg_store: 'STANDARD', kind: 'BATCH', batch_id: b.id, cutoff_at: iso(b.preparedAt), approved_amount: expected + b.total + 260_000, refunded_amount: 200_000, pg_fee_amount: 60_000, paid_out_amount: b.total, peaket_withdrawn_amount: 0, expected_amount: expected, observed_amount: expected + diff, diff_amount: diff, severity: diff === 0 ? 'NONE' : 'CASE', created_at: iso(b.preparedAt + HOUR) };
  });
  const disputes = DISPUTES.map((d) => {
    const s = plan.statementOf.get(d.statement);
    const at = w.now - d.daysAgo * DAY;
    return { id: disputeIdOf(d), statement_id: s.id, reason_code: d.code, detail: d.detail, submitted_by: s.promoter.adminId, submitted_at: iso(at), case_requested_at: iso(at + 1000), result: d.result ?? null, resolved_at: d.result ? iso(at + 2 * DAY) : null, resolved_by: d.result ? w.staff.jun : null, resolution_note: d.note ?? null, idempotency_key: uid('dispute-key', d.key) };
  });
  const adjustments = ADJUSTMENTS.map((a) => {
    const at = w.now - a.hoursAgo * HOUR;
    return { id: uid('adjustment', a.key), statement_id: plan.statementOf.get(a.statement).id, approval_id: adjustmentApprovalId(a.key), reason_code: a.code, dispute_id: disputeIdOf({ key: a.dispute }), amount: a.amount, evidence_note: a.note, status: a.status, requested_by: w.staff.jun, requested_at: iso(at), applied_at: a.status === 'APPLIED' ? iso(at + 20 * HOUR) : null };
  });
  const receivables = RECEIVABLES.map((r) => ({ id: receivableIdOf(r), promoter_id: w.promoterOf.get(r.promoter).id, pg: r.key === 'r5' ? null : 'TOSS', cause: r.cause, amount: r.amount, remaining: r.remaining, status: r.status, created_at: iso(w.now - r.daysAgo * DAY), updated_at: iso(w.now - Math.max(1, r.daysAgo - 5) * DAY), event_id: r.event ? w.eventOf.get(r.event).id : null, source_ref: `console-dummy:${r.key}` }));
  const moves = RECEIVABLES.flatMap((r) => (r.moves ?? []).map(([kind, amount, statement, daysAgo], i) => ({ id: uid('receivable-move', `${r.key}-${i}`), receivable_id: receivableIdOf(r), statement_id: statement ? plan.statementOf.get(statement).id : null, amount, moved_at: iso(w.now - daysAgo * DAY), kind })));
  const reasons = { BILLED: '다음 정산이 없어 청구서를 보냈습니다', COLLECTED: '파트너가 계좌로 보낸 금액을 확인했습니다', WRITE_OFF: '폐업으로 받을 수 없어 손실로 처리했습니다' };
  const actions = RECEIVABLES.filter((r) => r.action).map((r) => ({ id: uid('receivable-action', r.key), idempotency_key: `console-dummy:${r.key}`, receivable_id: receivableIdOf(r), promoter_id: w.promoterOf.get(r.promoter).id, kind: r.action, amount: r.amount, remaining_after: r.remaining, actor: w.staff.sujin, reason: reasons[r.action], created_at: iso(w.now - Math.max(1, r.daysAgo - 5) * DAY) }));

  return [
    table('seller_kyc', kyc, 'promoter_id'),
    table('payout_account', accounts, 'promoter_id'),
    table('payout_batch', batches),
    table('payout_batch_audit', [...plan.batches.filter((b) => settled(b) || b.status === 'APPROVED').map((b) => audit(b, 'APPROVED', '정산서와 계좌를 확인했습니다', b.approvedAt)), ...plan.batches.filter((b) => b.status === 'EXPIRED').map((b) => audit(b, 'EXPIRED', 'DEADLINE_PASSED', atKst(b.payoutDate) - 9 * HOUR))]),
    table('settlement_statement', statements),
    table('settlement_statement_audit', trail),
    table('payout', payouts),
    table('pg_balance_reconciliation', reconciliations),
    table('statement_dispute', disputes),
    table('statement_adjustment', adjustments),
    table('partner_receivable', receivables),
    table('receivable_movement', moves),
    table('receivable_action', actions),
  ];
}
export const payoutApprovalId = (batchKey) => uid('approval', `payout-${batchKey}`);
export const payoutIdOf = (statementKey) => uid('payout', statementKey);
export const disputeIdOf = (d) => uid('dispute', d.key);
export const receivableIdOf = (r) => uid('receivable', r.key);
