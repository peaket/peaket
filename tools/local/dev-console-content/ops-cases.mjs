// ops DB: CS 처리함(종류마다 한 건 이상)과 승인 업무.
// 배경 작업:
// - 건은 모두 기한을 이미 알린 것으로 둬(…_alerted_for) 처리함 기한 작업이 건마다 SEV2·SEV3 경보를 열지 않게 한다.
// - 추가 검증 이의는 내용을 옮긴 상태로 두고 보낼 호출(cs_case_dispatch)은 끝난 것만 넣어 queue·trust·identity를 부르지 않는다.
// - 승인 업무에 EXECUTING과 '표가 다 찬 대기'는 두지 않는다. 대기 업무의 대상은 살아 있는 더미 주문·표라 '대상 바뀜'으로 닫히지 않는다.
//   대기 업무는 1영업일이 지나면 제품이 상위 알림(ESCALATED)으로 올린다(원래 동작이다).
import { DAY, HOUR, MIN, atKst, iso, json, table, uid } from './lib.mjs';
import { DELIVERY_FAILURES, INQUIRIES, RETURNS, REVIEWS, appealIdOf, deliveryIdOf, inquiryIdOf, returnItemId, reviewIdOf } from './core.mjs';
import { ADJUSTMENTS, DISPUTES, adjustmentApprovalId, batchIdOf, payoutApprovalId, payoutIdOf, settlementPlan } from './payment.mjs';
import { STUCK_CANCELLATIONS, cancellationIdOf, cancellationRequestId, pgOf } from './purchase.mjs';
import { SCANNERS, TRANSFERS, flagId, transferItem } from './ticket.mjs';

export const approvalId = (key) => uid('approval', key);
const orderOf = (w, key) => w.orders.find((o) => o.key === key);
/** 시스템 요청자(사람이 아닌 요청) */
const SYSTEM = '00000000-0000-0000-0000-000000000000';

/** due: 결과 기한까지 남은 시간(시간 단위, 음수면 지남). null이면 기한이 없는 종류다 */
function caseSpecs(w) {
  const plan = settlementPlan(w);
  const stuck = (key) => {
    const s = STUCK_CANCELLATIONS.find((x) => x.key === key);
    return cancellationIdOf(orderOf(w, s.order).items[s.line - 1]);
  };
  const talk = { q1: 60, q2: 30, q3: 20, q4: -8, q5: -30, q6: 44, q7: 52, q8: 26, q9: 4, q10: -120, q11: 90, q12: -200, q13: 21 };
  const inquiry = INQUIRIES.map((q) => ({
    key: `inquiry-${q.key}`, kind: q.kind, target: inquiryIdOf(q), category: q.category, ago: q.hoursAgo, due: talk[q.key], ...(q.kind === 'DISPUTE' ? { progress: talk[q.key] - 7 * 24 } : {}),
    status: q.status === 'RECEIVED' ? 'OPEN' : q.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'RESOLVED', assignee: q.status === 'RECEIVED' ? null : w.staff.daeun, note: q.status === 'ANSWERED' || q.status === 'CLOSED' ? '답변을 보내고 닫았습니다' : null,
  }));
  const reviews = REVIEWS.filter((r) => r.reported).map((r, i) => {
    const rights = r.reported.some(([c]) => c === 'RIGHTS');
    return { key: `review-${r.key}`, kind: rights ? 'RIGHTS_REQUEST' : 'CONTENT_REPORT', target: reviewIdOf(r.key), category: r.reported[0][0], ago: 30 - Number(r.key.slice(1)), due: [40, 2, -3, 50][i], status: i === 1 ? 'IN_PROGRESS' : 'OPEN', assignee: i === 1 ? w.staff.daeun : null };
  });
  const postponedOrder = orderOf(w, 'sorimaru-newyear-2');
  const future = w.eventOf.get('byeolmuri-fest');
  const past = w.eventOf.get('dalmuri');
  return [
    ...inquiry,
    ...reviews,
    { key: 'refund-failed', kind: 'REFUND_FAILED', target: stuck('refund-failed'), category: '', ago: 21, due: 30, status: 'IN_PROGRESS', assignee: w.staff.daeun },
    { key: 'account-wait', kind: 'REFUND_ACCOUNT_PENDING', target: stuck('account-wait'), category: 'VIRTUAL_ACCOUNT', ago: 29, due: 8, status: 'OPEN', detail: '가상계좌로 결제한 표라 돌려받을 계좌가 필요합니다. 안내를 한 번 보냈습니다.' },
    { key: 'entry-flag', kind: 'FLAGGED', target: stuck('entry-flag'), category: 'REFUND_AFTER_ENTRY', ago: 9 * 24, due: -7 * 24, status: 'OPEN' },
    { key: 'flag-dup', kind: 'FLAGGED', target: flagId('dup-1'), category: 'SUSPECT', ago: 9 * 24 - 5, due: -100, status: 'IN_PROGRESS', assignee: w.staff.daeun },
    { key: 'flag-time', kind: 'FLAGGED', target: flagId('time-1'), category: 'UNDETERMINED', ago: 9 * 24 - 5, due: 12, status: 'OPEN' },
    { key: 'flag-override', kind: 'FLAGGED', target: flagId('override-1'), category: 'OVERRIDE_REVIEW', ago: 9 * 24 - 5, due: 36, status: 'OPEN' },
    { key: 'abuse-1', kind: 'ABUSE_FLAG', target: w.fans[11].id, category: 'CANCEL_COUNT', ago: 6, due: 18, status: 'OPEN' },
    { key: 'abuse-2', kind: 'ABUSE_FLAG', target: w.fans[25].id, category: 'ENTRY_SUSPECT', ago: 190, due: -160, status: 'RESOLVED', note: '확인 결과 가족이 함께 쓴 계정이라 제한하지 않았습니다' },
    { key: 'judgement', kind: 'JUDGEMENT_PENDING', target: cancellationRequestId(w.eventOf.get('dodam-kids')), category: 'EVENT_CANCELLATION', ago: 20, due: 4, status: 'OPEN' },
    { key: 'compensation', kind: 'COMPENSATION_PENDING', target: postponedOrder.id, category: 'EVENT_CANCELLATION', ago: 5 * 24, due: 9 * 24, status: 'OPEN' },
    { key: 'verify-1', kind: 'VERIFICATION_APPEAL', target: uid('verification-appeal', '1'), category: 'RAPID_REQUESTS', ago: 30, due: 8 * 24, status: 'OPEN', appeal: { fan: 7, text: '집에서 가족 셋이 같은 와이파이로 동시에 예매했습니다. 자동 프로그램을 쓴 것이 아닙니다.', reason: 'RAPID_REQUESTS' } },
    { key: 'verify-2', kind: 'VERIFICATION_APPEAL', target: uid('verification-appeal', '2'), category: 'SHARED_PATTERN', ago: 230, due: -20, status: 'RESOLVED', note: '사람으로 확인했습니다', appeal: { fan: 13, text: '', reason: 'SHARED_PATTERN', result: 'ACCEPTED' } },
    { key: 'verify-3', kind: 'VERIFICATION_APPEAL', target: uid('verification-appeal', '3'), category: 'DEVICE_HISTORY', ago: 90, due: 5 * 24, status: 'IN_PROGRESS', assignee: w.staff.daeun, appeal: { fan: 18, text: '중고로 산 휴대폰이라 예전 주인의 기록이 남아 있는 것 같습니다.', reason: 'DEVICE_HISTORY' } },
    { key: 'appeal-restriction', kind: 'APPEAL', target: restrictionId('lifted'), category: 'RESTRICTION', ago: 26, due: 46, status: 'OPEN' },
    { key: 'scanner', kind: 'SCANNER_UNREPORTED', target: `${past.id}:${SCANNERS[3].id}`, category: 'ENTRY_CLOSE', ago: 8 * 24, progress: -6 * 24, due: -4 * 24, status: 'IN_PROGRESS', assignee: w.staff.daeun },
    { key: 'ticket-not-issued', kind: 'TICKET_NOT_ISSUED', target: orderOf(w, 'byeolmuri-fest-20').id, category: 'OVERDUE', ago: 2, due: 2, status: 'OPEN' },
    { key: 'charged-closed', kind: 'CHARGED_ON_CLOSED_ORDER', target: orderOf(w, 'byeolmuri-fest-17').id, category: 'APPROVED', ago: 7, due: -3, status: 'OPEN' },
    { key: 'undelivered-1', kind: 'NOTIFICATION_UNDELIVERED', target: deliveryIdOf(Number(Object.keys(DELIVERY_FAILURES)[0])), category: 'BOUNCED', ago: 13, due: 10, status: 'OPEN', detail: '받는 쪽 메일 서버가 주소가 없다고 답했습니다' },
    { key: 'undelivered-2', kind: 'NOTIFICATION_UNDELIVERED', target: deliveryIdOf(Number(Object.keys(DELIVERY_FAILURES)[1])), category: 'DEAD', ago: 46, due: -22, status: 'OPEN', detail: '다섯 번 보냈지만 발송사가 답하지 않았습니다' },
    { key: 'undelivered-3', kind: 'NOTIFICATION_UNDELIVERED', target: deliveryIdOf(Number(Object.keys(DELIVERY_FAILURES)[2])), category: 'COMPLAINED', ago: 90, due: -60, status: 'RESOLVED', detail: '받은 사람이 스팸으로 신고했습니다', note: '전화로 안내했습니다' },
    { key: 'return-delayed', kind: 'RETURN_DELAYED', target: returnItemId(RETURNS[0]), category: 'MERCH_RETURN', ago: 2 * 24, due: 22, status: 'OPEN' },
    { key: 'return-dispute', kind: 'DISPUTE', target: returnItemId(RETURNS[1]), category: 'MERCH_RETURN', ago: 4 * 24, progress: -20, due: 7 * 24, status: 'IN_PROGRESS', assignee: w.staff.jun },
    { key: 'return-compensation', kind: 'COMPENSATION_PENDING', target: returnItemId(RETURNS[2]), category: 'MERCH_RETURN', ago: 3 * 24, due: 8 * 24, status: 'OPEN' },
    { key: 'fraud-compensation', kind: 'FRAUD_OBJECTION_COMPENSATION', target: orderOf(w, 'dalmuri-10').items[0].ticketId, category: 'NO_SEAT', ago: 40, due: 30, status: 'OPEN', detail: '이의가 받아들여졌지만 같은 등급의 자리가 남지 않아 보상 방법을 정해야 합니다' },
    { key: 'kopis', kind: 'KOPIS_REPORT_FAILED', target: `${new Date(w.now - 2 * DAY).toISOString().slice(0, 10)}:${future.id}`, category: 'REPORT_OVERDUE', ago: 26, due: null, status: 'OPEN' },
    { key: 'approval-failed-cs', kind: 'APPROVAL_EXECUTION_FAILED', target: approvalId('refund-failed'), category: 'SYSTEM_FAULT_REFUND', ago: 28, due: 60, status: 'OPEN' },
    { key: 'approval-failed-ops', kind: 'APPROVAL_EXECUTION_FAILED', target: approvalId('contract-failed-onnuri'), category: 'CONTRACT_TERMS_CHANGE', ago: 50, due: null, status: 'OPEN' },
    ...DISPUTES.map((d) => ({ key: `dispute-${d.key}`, kind: 'STATEMENT_DISPUTE', target: plan.statementOf.get(d.statement).id, category: d.code, ago: d.daysAgo * 24, progress: d.result ? -d.daysAgo * 24 + 72 : 24 + (d.key === 'd1' ? 24 : -30), due: d.result ? -d.daysAgo * 24 + 240 : 8 * 24, status: d.result ? 'RESOLVED' : 'IN_PROGRESS', assignee: w.staff.jun, note: d.note ?? null })),
    { key: 'adjustment-suggested', kind: 'SETTLEMENT_ADJUSTMENT_SUGGESTED', target: plan.statementOf.get('t-3:dodam').id, category: 'RECONCILIATION', ago: 33, due: null, status: 'OPEN', detail: '정산에서 뺐던 결제 한 건의 확인이 끝났습니다. 판매 대금 55,000원, 환급액 0원, 순액 49,450원을 조정으로 더할 수 있습니다.' },
    { key: 'kyc', kind: 'SELLER_KYC_REQUIRED', target: w.promoterOf.get('saebyeok').id, category: 'KYC_REQUIRED', ago: 40, due: 9, status: 'OPEN' },
    { key: 'payout-error', kind: 'PAYOUT_ERROR', target: batchIdOf('t-15'), category: 'SUBMIT_FAILED', ago: 20 * 24, due: null, status: 'RESOLVED', assignee: w.staff.minho, note: '지급일을 이틀 미뤄 다시 냈습니다' },
    { key: 'payout-failed', kind: 'PAYOUT_FAILED', target: payoutIdOf('p-6:hanbit'), category: 'ACCOUNT', ago: 8 * 24, due: null, status: 'IN_PROGRESS', assignee: w.staff.minho },
    { key: 'payout-delayed', kind: 'PAYOUT_DELAYED', target: payoutIdOf('t-3:hanbit'), category: 'OVERDUE', ago: 4 * 24, due: null, status: 'RESOLVED', assignee: w.staff.minho, detail: '지급일 다음 영업일 정오까지 완료 통지가 없었습니다', note: '은행 점검으로 늦었고 같은 날 저녁에 끝났습니다' },
    { key: 'balance', kind: 'PG_BALANCE_MISMATCH', target: 'TOSS:STANDARD', category: 'BATCH', ago: 14 * 24, due: null, status: 'OPEN' },
    { key: 'portone-run', kind: 'PORTONE_PAYOUT_EXECUTION', target: batchIdOf('p-1'), category: 'EXECUTION', ago: 30, due: -20, status: 'RESOLVED', assignee: w.staff.minho, detail: '포트원 콘솔에서 일괄 지급을 실행하고 실행 번호를 적어 주세요', note: '실행 번호를 적었습니다' },
    { key: 'portone-ledger', kind: 'PORTONE_LEDGER_MISMATCH', target: batchIdOf('p-6'), category: 'WITHDRAWAL', ago: 5 * 24, due: -100, status: 'IN_PROGRESS', assignee: w.staff.minho, detail: '출금 내역에 정산서와 이어지지 않는 1,200원이 있습니다' },
  ];
}
export const restrictionId = (key) => uid('restriction', key);

function caseTables(w) {
  const specs = caseSpecs(w);
  const cases = specs.map((c) => {
    const created = w.now - c.ago * HOUR;
    const at = (hours) => (hours === null || hours === undefined ? null : w.now + hours * HOUR);
    const result = at(c.due);
    const progress = at(c.progress);
    const dues = [progress, result].filter((x) => x !== null);
    const open = c.status !== 'RESOLVED';
    // 기한이 앞으로 지날 건도 알린 것으로 둔다. 비워 두면 며칠에 걸쳐 더미 건마다 경보가 하나씩 열린다
    const alerted = open && dues.length ? iso(Math.max(...dues)) : null;
    const resolvedAt = open ? null : Math.min(w.now - HOUR, created + Math.max(4, c.ago * 0.4) * HOUR);
    return {
      id: uid('case', c.key), kind: c.kind, target_ref: c.target, status: c.status, category: c.category, created_at: iso(created), updated_at: iso(resolvedAt ?? (c.assignee ? created + 2 * HOUR : created)), progress_due_at: progress === null ? null : iso(progress), result_due_at: result === null ? null : iso(result),
      assignee: c.assignee ?? null, version: open ? (c.assignee ? 2 : 1) : 3, result_note: c.note ?? null, resolved_at: resolvedAt === null ? null : iso(resolvedAt), detail: c.detail ?? null,
      due_soon_alerted_for: alerted, overdue_alerted_for: alerted,
    };
  });
  const requests = specs.map((c) => ({ event_key: `console-dummy:${c.key}`, case_id: uid('case', c.key), kind: c.kind, received_at: iso(w.now - c.ago * HOUR) }));
  const appeals = specs.filter((c) => c.appeal);
  const verification = appeals.map((c) => {
    const at = w.now - c.ago * HOUR;
    return {
      id: c.target, case_id: uid('case', c.key), event_id: w.eventOf.get('byeolmuri-fest').id, account_id: w.fans[c.appeal.fan].id, pid: `dummy.${uid('pid', c.key)}`, appeal_text: c.appeal.text, reason_category: c.appeal.reason, received_at: iso(at), status: c.appeal.result ? 'PASSED' : 'PENDING',
      appeal_result: c.appeal.result ?? null, decided_by: c.appeal.result ? w.staff.jun : null, decided_at: c.appeal.result ? iso(at + 50 * HOUR) : null, block_list_change: c.appeal.result ? 'NONE' : null, created_at: iso(at), updated_at: iso(at + (c.appeal.result ? 50 * HOUR : MIN)),
    };
  });
  const dispatch = appeals.flatMap((c) =>
    ['APPEAL_COPY', 'ACCOUNT_HOLD_OPEN', ...(c.appeal.result ? ['QUEUE_RESOLVE', 'TRUST_LABEL', 'ACCOUNT_HOLD_CLOSE'] : [])].map((call, i) => ({ case_id: uid('case', c.key), call, source_version: i < 2 ? 1 : 3, state: 'APPLIED', attempts: 1, result: 'APPLIED', created_at: iso(w.now - c.ago * HOUR), updated_at: iso(w.now - c.ago * HOUR + (i < 2 ? MIN : 50 * HOUR)) })),
  );
  return [table('cs_case', cases), table('cs_case_request', requests, 'event_key'), table('verification_case', verification), table('cs_case_dispatch', dispatch, ['case_id', 'call'])];
}

/** 이용 제한 기록. 걸려 있는(ACTIVE) 제한은 넣지 않는다: 다시 보내기 작업이 10분마다 queue·purchase로 보낸다 */
function restrictionTables(w) {
  const row = (key, fan, code, status, from, to, ended) => ({ id: restrictionId(key), account_id: w.fans[fan].id, reason_code: code, confirmed_by: w.staff.jun, starts_at: iso(w.now + from * DAY), ends_at: iso(w.now + to * DAY), appeal_due_at: iso(w.now + (from + 7) * DAY), status, version: status === 'ACTIVE' ? 1 : 2, approval_id: key === 'lifted' ? approvalId('restrict-done') : null, ended_at: ended === null ? null : iso(w.now + ended * DAY) });
  const appeal = { appeal_id: appealIdOf('restriction'), account_id: w.fans[16].id, created_at: iso(w.now - 26 * HOUR), source: 'RESTRICTION_APPROVAL', source_ref: approvalId('restrict-appeal') };
  return [table('appeal_account', [appeal], 'appeal_id'), table('booking_restriction', [row('lifted', 16, 'ABUSE', 'LIFTED', -9, 21, -1), row('expired', 28, 'ABUSE', 'EXPIRED', -50, -20, -20), row('fraud-expired', 6, 'FRAUD', 'EXPIRED', -100, -70, -70)])];
}

/** 승인 업무. 상태마다 하나 이상, 누가 요청·승인했는지까지 채운다 */
function approvalTables(w) {
  const { daeun, jun, minho, sujin, second } = w.staff;
  const plan = settlementPlan(w);
  const approvals = [];
  const votes = [];
  const add = (key, kind, target, status, hours, extra = {}) => {
    const at = w.now - hours * HOUR;
    const decided = ['DONE', 'REJECTED', 'FAILED', 'WITHDRAWN', 'EXPIRED', 'APPROVED'].includes(status);
    const decidedAt = Math.min(w.now - 10 * MIN, at + (extra.after ?? 5) * HOUR);
    const { by = daeun, role = 'cs_agent', approver = null, voters = approver && status !== 'REJECTED' ? [approver] : [], due = 14, after, voteReason = '근거를 확인했습니다', ...cols } = extra;
    approvals.push({
      id: approvalId(key), kind, target_ref: target, requested_by: by, requester_role: role, required_approvals: 2, status, created_at: iso(at), updated_at: iso(decided ? decidedAt : at), version: decided ? 3 : 1, approver_id: approver,
      due_at: due === null ? null : iso(decided ? at + 5 * DAY : atKst(new Date(w.now + 9 * HOUR + due * DAY).toISOString().slice(0, 10), 18)), ...cols,
    });
    for (const v of voters) votes.push({ request_id: approvalId(key), approver_id: v, requester_id: by, approved_at: iso(decided ? decidedAt : at + HOUR), reason: voteReason });
    return approvalId(key);
  };
  const order = (key) => orderOf(w, key);
  const money = (key) => ({ amount: order(key).amount, target_account_id: order(key).fan.id });

  // 시스템 잘못 환불
  add('refund-wait-1', 'SYSTEM_FAULT_REFUND', order('byeolmuri-fest-3').id, 'PENDING_APPROVAL', 3, { ...money('byeolmuri-fest-3'), reason_code: 'DUPLICATE_PAYMENT', reason_text: '같은 좌석이 두 번 결제됐습니다. 카드 승인 두 건을 확인했습니다.' });
  add('refund-wait-2', 'SYSTEM_FAULT_REFUND', order('dalbit-folk-2').id, 'PENDING_APPROVAL', 8, { ...money('dalbit-folk-2'), reason_code: 'TICKET_NOT_ISSUED', reason_text: '결제 뒤 네 시간이 지나도록 표가 나오지 않아 고객이 환불을 원합니다.' });
  add('refund-done', 'SYSTEM_FAULT_REFUND', order('dalmuri-4').id, 'DONE', 200, { ...money('dalmuri-4'), reason_code: 'ENTRY_FAILED', reason_text: '입장 기기 오류로 들어가지 못한 고객입니다.', approver: jun });
  add('refund-rejected', 'SYSTEM_FAULT_REFUND', order('dalmuri-2').id, 'REJECTED', 60, { ...money('dalmuri-2'), reason_code: 'OTHER', reason_text: '입장이 10분 늦었다고 전액 환불을 원합니다.', approver: jun, close_reason: '늦은 입장은 전액 환불 사유가 아닙니다. 부분 보상을 따로 안내해 주세요.' });
  add('refund-failed', 'SYSTEM_FAULT_REFUND', order('byeolmuri-fest-6').id, 'FAILED', 30, { ...money('byeolmuri-fest-6'), reason_code: 'PAYMENT_STATUS_CONFIRMED', reason_text: '취소했지만 돈이 돌아오지 않았습니다. 결제사 화면에서 승인 상태를 확인했습니다.', approver: jun, close_reason: '결제사가 환불을 거절했습니다(카드 해지)' });
  add('refund-withdrawn', 'SYSTEM_FAULT_REFUND', order('byeolmuri-fest-7').id, 'WITHDRAWN', 90, { ...money('byeolmuri-fest-7'), reason_code: 'OTHER', reason_text: '주문 번호를 잘못 골랐습니다.', close_reason: '다른 주문으로 다시 요청합니다' });
  // 재량 면제
  add('waiver-wait', 'DISCRETIONARY_WAIVER', order('byeolmuri-fest-8').id, 'PENDING_APPROVAL', 5, { amount: 80_000, target_account_id: order('byeolmuri-fest-8').fan.id, reason_code: 'ILLNESS', reason_text: '입원 확인서를 냈습니다. 취소 수수료 일부를 면제해 달라고 합니다.' });
  add('waiver-done', 'DISCRETIONARY_WAIVER', order('dodam-kids-6').id, 'DONE', 150, { amount: 4_400, target_account_id: order('dodam-kids-6').fan.id, reason_code: 'BEREAVEMENT', reason_text: '가족상으로 갈 수 없게 됐습니다. 부고를 확인했습니다.', approver: jun });
  add('waiver-expired', 'DISCRETIONARY_WAIVER', order('dalmuri-8').id, 'EXPIRED', 400, { amount: 30_000, target_account_id: order('dalmuri-8').fan.id, reason_code: 'OTHER', reason_text: '출장으로 못 갔다고 합니다.', after: 120, close_reason: 'DEADLINE_PASSED' });
  // 양도 회수. 예고 상태 칸(reclaim_*)은 비운다: 채우면 5분 작업이 팬에게 예고 알림을 보낸다
  const reclaim = (key) => transferItem(w, TRANSFERS.find((t) => t.key === key));
  const reclaimCols = (r) => ({ amount: 0, target_account_id: r.order.fan.id, expected_holder_account_id: r.recipient.id, entry_starts_at: iso(r.order.event.entryOpensAt), appeal_not_before: iso(w.now + 20 * HOUR), reason_code: 'ACCOUNT_TAKEOVER', by: jun, role: 'cs_lead' });
  add('reclaim-wait', 'TRANSFER_RECLAIM', reclaim('t1').item.ticketId, 'PENDING_APPROVAL', 4, { ...reclaimCols(reclaim('t1')), reason_text: '계정을 도용당한 사이에 표가 넘어갔다는 신고입니다. 로그인 기록에서 낯선 기기를 확인했습니다.' });
  add('reclaim-done', 'TRANSFER_RECLAIM', reclaim('t10').item.ticketId, 'DONE', 12 * 24, { ...reclaimCols(reclaim('t10')), reason_text: '도용된 계정에서 넘어간 표를 되돌립니다.', approver: sujin, after: 26 });
  add('reclaim-rejected', 'TRANSFER_RECLAIM', reclaim('t9').item.ticketId, 'REJECTED', 13 * 24, { ...reclaimCols(reclaim('t9')), reason_text: '친구에게 준 표를 다시 달라고 합니다.', approver: sujin, close_reason: '본인이 직접 양도한 기록이 있어 회수 대상이 아닙니다' });
  // 미성년자 계약 취소
  add('minor-wait', 'MINOR_CONTRACT_CANCEL', order('byeolmuri-fest-9').id, 'PENDING_APPROVAL', 2, { ...money('byeolmuri-fest-9'), reason_code: 'GUARDIAN_REQUEST', evidence_checked: 'DOCUMENT:가족관계증명서', reason_text: '법정대리인의 서류를 확인했습니다. 동의 없이 산 표입니다.' });
  add('minor-done', 'MINOR_CONTRACT_CANCEL', order('byeolmuri-fest-12').id, 'DONE', 170, { ...money('byeolmuri-fest-12'), reason_code: 'MINOR_REQUEST', evidence_checked: 'PHONE_VERIFICATION', reason_text: '본인이 미성년자임을 전화로 확인했습니다.', approver: jun });
  // 이용 제한(시스템 요청, cs_lead 한 사람이 확인)
  add('restrict-wait', 'BOOKING_RESTRICTION', uid('case', 'abuse-1'), 'PENDING_APPROVAL', 6, { by: SYSTEM, role: 'system', required_approvals: 1, reason_code: 'ABUSE_FLAG', target_account_id: w.fans[11].id, reason_text: '30일 동안 고객 취소가 50건을 넘었습니다' });
  add('restrict-done', 'BOOKING_RESTRICTION', uid('case', 'abuse-old'), 'DONE', 9 * 24, { by: SYSTEM, role: 'system', required_approvals: 1, reason_code: 'ABUSE_FLAG', target_account_id: w.fans[16].id, reason_text: '30일 동안 고객 취소가 50건을 넘었습니다', approver: jun });
  add('restrict-appeal', 'BOOKING_RESTRICTION', appealIdOf('restriction'), 'PENDING_APPROVAL', 26, { by: SYSTEM, role: 'system', required_approvals: 1, reason_code: 'APPEAL', target_account_id: w.fans[16].id, reason_text: '이용 제한에 대한 소명이 들어왔습니다' });
  add('restrict-rejected', 'BOOKING_RESTRICTION', uid('case', 'abuse-2'), 'REJECTED', 188, { by: daeun, role: 'cs_agent', required_approvals: 1, reason_code: 'ABUSE_FLAG', target_account_id: w.fans[25].id, reason_text: '현장 확인에서 넘어온 건입니다', approver: jun, close_reason: '가족이 함께 쓴 계정으로 확인했습니다' });
  // 관리 권한 변경
  add('role-wait', 'COMMANDER_ROLE_CHANGE', minho, 'PENDING_APPROVAL', 7, { by: sujin, role: 'commander', requested_role: 'commander', from_role: 'operator', amount: 0, reason_text: '연말 공연 동안 야간 책임자를 한 명 더 둡니다.' });
  add('role-rejected', 'COMMANDER_ROLE_CHANGE', jun, 'REJECTED', 20 * 24, { by: sujin, role: 'commander', requested_role: 'commander', from_role: 'cs_lead', amount: 0, reason_text: 'CS 책임자에게 승인 권한을 넓힙니다.', approver: second, close_reason: 'CS 업무와 운영 명령은 나눠 두기로 했습니다' });

  // 계약 조건 변경
  const contracts = [];
  const contract = (key, promoter, status, hours, to, extra = {}) => {
    const p = w.promoterOf.get(promoter);
    add(key, 'CONTRACT_TERMS_CHANGE', p.id, status, hours, { by: minho, role: 'operator', reason_code: 'CONTRACT_TERMS_CHANGE', due: null, ...extra });
    const past = status === 'DONE';
    contracts.push({
      approval_id: approvalId(key), promoter_id: p.id, current_commission_rate_bp: past ? p.rate + 200 : p.rate, current_guarantee_rate_bp: p.guarantee, current_guarantee_kind: p.n % 3 === 0 ? 'PERFORMANCE_BOND' : 'DEPOSIT', current_valid_from: iso(w.now - (90 - p.n * 5) * DAY),
      requested_commission_rate_bp: to.rate ?? null, requested_guarantee_rate_bp: to.guarantee ?? null, requested_guarantee_kind: to.kind ?? null, reason_text: extra.reason_text, created_at: iso(w.now - hours * HOUR),
    });
  };
  contract('contract-wait-sorimaru', 'sorimaru', 'PENDING_APPROVAL', 10, { rate: 800 }, { reason_text: '올해 매출이 기준을 넘어 수수료를 8%로 낮추기로 했습니다.' });
  contract('contract-failed-onnuri', 'onnuri', 'FAILED', 52, { guarantee: 3000 }, { reason_text: '취소가 잦아 보증금 비율을 30%로 올립니다.', approver: sujin, close_reason: '파트너사 계약을 저장하지 못했습니다. 다시 승인하면 이어서 저장합니다' });
  contract('contract-rejected-motungi', 'motungi', 'REJECTED', 9 * 24, { rate: 500 }, { reason_text: '소극장 지원으로 수수료를 5%로 낮춥니다.', approver: sujin, close_reason: '지원 사업 기간이 끝났습니다' });
  for (const p of w.promoters.slice(0, 3)) contract(`contract-done-${p.key}`, p.key, 'DONE', (30 - p.n * 4) * 24 + 6, { rate: p.rate }, { reason_text: '재계약에 맞춰 수수료를 2%p 낮춥니다.', approver: sujin });

  // 정산 조정
  for (const a of ADJUSTMENTS) {
    const status = { PENDING: 'PENDING_APPROVAL', APPLIED: 'DONE', VOID: 'REJECTED' }[a.status];
    approvals.push({ id: adjustmentApprovalId(a.key), kind: 'SETTLEMENT_ADJUSTMENT', target_ref: plan.statementOf.get(a.statement).id, amount: a.amount, reason_code: a.code, reason_text: a.note.slice(0, 200), requested_by: jun, requester_role: 'cs_lead', required_approvals: 2, status, close_reason: status === 'REJECTED' ? '금액의 부호가 반대입니다' : null, approver_id: status === 'PENDING_APPROVAL' ? null : sujin, created_at: iso(w.now - a.hoursAgo * HOUR), updated_at: iso(w.now - a.hoursAgo * HOUR + (status === 'PENDING_APPROVAL' ? 0 : 20 * HOUR)), version: status === 'PENDING_APPROVAL' ? 1 : 3 });
    if (status === 'DONE') votes.push({ request_id: adjustmentApprovalId(a.key), approver_id: sujin, requester_id: jun, approved_at: iso(w.now - a.hoursAgo * HOUR + 20 * HOUR), reason: '결제 기록과 맞습니다' });
  }

  // 지급 묶음
  const payouts = [];
  for (const b of plan.batches) {
    if (b.status === 'PREPARED') continue;
    const status = b.status === 'PENDING_APPROVAL' ? 'PENDING_APPROVAL' : b.status === 'EXPIRED' ? 'EXPIRED' : b.status === 'APPROVED' ? 'APPROVED' : 'DONE';
    const at = b.preparedAt + 2 * HOUR;
    const done = status === 'DONE' || status === 'APPROVED';
    approvals.push({ id: payoutApprovalId(b.key), kind: 'PAYOUT_BATCH', target_ref: b.id, amount: b.total, reason_text: '정산서와 계좌를 확인했습니다', requested_by: minho, requester_role: 'operator', required_approvals: 2, status, close_reason: status === 'EXPIRED' ? 'DEADLINE_PASSED' : null, approver_id: done ? second : null, created_at: iso(at), updated_at: iso(done ? b.approvedAt : at), version: done ? 3 : status === 'EXPIRED' ? 2 : 1 });
    payouts.push({ approval_id: payoutApprovalId(b.key), batch_id: b.id, pg: b.pg, pg_store: 'STANDARD', payout_date: b.payoutDate, statement_count: b.members.length, approved_at: done ? iso(b.approvedAt) : null, executed_at: status === 'DONE' ? iso(b.approvedAt + MIN) : null });
    if (done) votes.push({ request_id: payoutApprovalId(b.key), approver_id: second, requester_id: minho, approved_at: iso(b.approvedAt), reason: null });
  }

  // 운영 결제 도구
  const paymentOps = [];
  const tool = (key, action, orderKey, status, hours, extra = {}) => {
    const o = order(orderKey);
    const item = o.items[0];
    const kind = action === 'REFUND_RESEND' ? 'PAYMENT_REFUND_RESEND' : 'PAYMENT_LEDGER_CORRECTION';
    const refund = Math.round(item.price * 0.9);
    add(key, kind, o.id, status, hours, { by: minho, role: 'operator', amount: refund, reason_code: action, due: null, ...extra });
    const decidedAt = Math.min(w.now - 10 * MIN, w.now - hours * HOUR + 5 * HOUR);
    paymentOps.push({
      approval_id: approvalId(key), action, domain: 'TICKET', target_id: cancellationIdOf(item), order_id: o.id, cancellation_id: cancellationIdOf(item), attempt: 1, amount: refund, pg: pgOf(o.event), status,
      precheck: json({ payment: { status: 'APPROVED', amount: o.amount, cancelledAmount: 0 }, domain: { status: 'REFUND_PENDING', refundAmount: refund } }),
      result: status === 'DONE' ? json({ outcome: 'DONE', payment: { status: 'PARTIAL_CANCELED', cancelledAmount: refund }, domain: { status: 'REFUNDED' } }) : status === 'FAILED' ? json({ outcome: 'FAILED', payment: null, domain: null, code: 'pg-rejected' }) : null, result_code: status === 'FAILED' ? 'pg-rejected' : null,
      created_at: iso(w.now - hours * HOUR), updated_at: iso(status === 'PENDING_APPROVAL' ? w.now - hours * HOUR : decidedAt), executed_at: status === 'DONE' || status === 'FAILED' ? iso(decidedAt) : null,
    });
  };
  tool('resend-wait', 'REFUND_RESEND', 'byeolmuri-fest-6', 'PENDING_APPROVAL', 6, { reason_text: '고객이 새 카드로 바꿨다고 알려 와 환불을 다시 보냅니다.' });
  tool('resend-done', 'REFUND_RESEND', 'dalmuri-10', 'DONE', 8 * 24, { reason_text: '결제사 점검이 끝나 환불을 다시 보냅니다.', approver: sujin });
  tool('ledger-rejected', 'RECORD_PG_REFUND', 'dalmuri-4', 'REJECTED', 11 * 24, { reason_text: '결제사 화면에서는 환불됐는데 우리 기록에 없습니다.', approver: sujin, close_reason: '다음 날 대사에서 자동으로 맞춰졌습니다' });

  // 부정 거래 조치. 승인 대기는 사건(fraud.mjs의 open-limit)과 짝이고 표 취소가 아니라 이용 제한이라 마감 알림이 없다
  approvals.push(
    { id: approvalId('fraud-wait'), kind: 'FRAUD_ACTION', target_ref: uid('fraud-case', 'open-limit'), reason_code: 'FRAUD_ACTION', fraud_action: 'RESTRICT', amount: null, reason_text: '같은 기기와 결제 수단으로 1인 한도를 넘긴 구매가 겹칩니다', requested_by: jun, requester_role: 'cs_lead', required_approvals: 2, status: 'PENDING_APPROVAL', due_at: iso(w.now + 12 * DAY), created_at: iso(w.now - 9 * HOUR), updated_at: iso(w.now - 9 * HOUR), version: 1 },
    { id: approvalId('fraud-done'), kind: 'FRAUD_ACTION', target_ref: uid('fraud-case', 'actioned'), reason_code: 'FRAUD_ACTION', fraud_action: 'RESTRICT', amount: null, reason_text: '자동 프로그램으로 표를 모은 계정 묶음입니다', requested_by: jun, requester_role: 'cs_lead', required_approvals: 2, status: 'DONE', approver_id: sujin, due_at: iso(w.now - 15 * DAY), created_at: iso(w.now - 19 * DAY), updated_at: iso(w.now - 18 * DAY), version: 3 },
  );
  votes.push({ request_id: approvalId('fraud-done'), approver_id: sujin, requester_id: jun, approved_at: iso(w.now - 18 * DAY), reason: '증거를 확인했습니다' });

  return [
    table('approval_request', approvals),
    table('approval_vote', votes, ['request_id', 'approver_id']),
    table('promoter_contract_change', contracts, 'approval_id'),
    table('payout_batch_approval', payouts, 'approval_id'),
    table('payment_ops_action', paymentOps, 'approval_id'),
  ];
}

/** 회차 취소·연기 요청. 확정한 것은 core 반영·파트너 알림을 마친 것으로 두고, 환불 작업(purchase.mjs)과 같은 ID를 쓴다 */
function cancellationTable(w) {
  const { minho, sujin, second } = w.staff;
  const TEXT = {
    REQUESTED: { reason: '출연 배우 두 명이 독감에 걸려 그날 공연을 열 수 없습니다.', opinion: 'ORGANIZER', evidence: '진단서 사본 두 장(더미)' },
    PENDING_APPROVAL: { reason: '공연장 조명 공사가 공연일까지 끝나지 않는다고 합니다.', opinion: 'FORCE_MAJEURE', evidence: '공연장 공문(더미)', fault: 'ORGANIZER', judgement: '공사 일정은 석 달 전에 알려졌으므로 주최 쪽 책임으로 봅니다.', notice: '공연장 사정으로 공연을 열 수 없습니다' },
    RUNNING: { reason: '출연자 건강 문제로 공연을 열 수 없습니다.', opinion: 'ORGANIZER', evidence: '소속사 공문(더미)', fault: 'ORGANIZER', judgement: '주최 쪽 사정으로 보고 전액 환불과 배상을 함께 합니다.', notice: '출연자 건강 문제로 공연을 열 수 없습니다' },
    COMPLETED: { reason: '예매가 적어 공연을 열지 않기로 했습니다.', opinion: 'ORGANIZER', fault: 'ORGANIZER', judgement: '주최 쪽 결정이므로 전액 환불합니다.', notice: '주최 쪽 사정으로 공연을 열 수 없습니다' },
    REFUND_WINDOW: { reason: '출연자 일정이 겹쳐 공연을 20일 뒤로 옮깁니다.', opinion: 'CONTENT_CHANGE', fault: 'CONTENT_CHANGE', judgement: '날짜가 바뀐 관객이 원하면 전액 환불합니다.', notice: '출연자 일정으로 공연 날짜를 옮깁니다' },
    REJECTED: { reason: '비 예보가 있어 취소를 요청합니다.', opinion: 'FORCE_MAJEURE', rejection: '공연까지 석 주 넘게 남아 예보가 바뀔 수 있습니다. 사흘 전에 다시 요청해 주세요.' },
  };
  const hoursAgo = { REQUESTED: 20, PENDING_APPROVAL: 44, RUNNING: 5 * 24 + 6, COMPLETED: 12 * 24 + 6, REFUND_WINDOW: 6 * 24 + 6, REJECTED: 10 * 24 };
  const rows = w.events.filter((e) => e.cancellation).map((e) => {
    const s = e.cancellation;
    const t = TEXT[s];
    const at = w.now - hoursAgo[s] * HOUR;
    const orders = w.orders.filter((o) => o.event === e && o.sold);
    const total = orders.reduce((sum, o) => sum + o.amount, 0);
    const running = ['RUNNING', 'COMPLETED', 'REFUND_WINDOW'].includes(s);
    return {
      request_id: cancellationRequestId(e), event_id: e.id, kind: s === 'REFUND_WINDOW' ? 'POSTPONE' : 'CANCEL', status: s, reason: t.reason, requested_by: s === 'RUNNING' ? minho : e.promoter.adminId, requested_at: iso(at), requested_via: s === 'RUNNING' ? 'COMMANDER' : 'PARTNER', promoter_id: e.promoter.id, fault_opinion: t.opinion, evidence_ref: t.evidence ?? null,
      fault: t.fault ?? null, judgement_reason: t.judgement ?? null, fan_notice_reason: t.notice ?? null, judged_by: t.fault ? sujin : null, judged_at: t.fault ? iso(at + 3 * HOUR) : null, approved_by: running ? second : null, approved_at: running ? iso(at + 5 * HOUR) : null, refund_job_state: running ? s : null, new_starts_at: s === 'REFUND_WINDOW' ? iso(e.startsAt) : null,
      dry_run: t.fault ? json({ targetOrders: orders.length, refundTotal: total, compensationTargets: t.fault === 'ORGANIZER' ? orders.length : 0, compensationTotal: t.fault === 'ORGANIZER' ? Math.round(total * 0.1) : 0, perPg: [{ pg: pgOf(e), orders: orders.length, estimatedSeconds: orders.length * 2 }] }) : null, rejection_reason: t.rejection ?? null,
      core_applied_at: running ? iso(at + 5 * HOUR + MIN) : null, decision_notice_sent_at: running || s === 'REJECTED' ? iso(at + 5 * HOUR + 2 * MIN) : null, version: { REQUESTED: 1, PENDING_APPROVAL: 3, RUNNING: 5, COMPLETED: 6, REFUND_WINDOW: 5, REJECTED: 2 }[s], updated_at: iso(running ? at + 6 * HOUR : at + (s === 'REQUESTED' ? 0 : 3 * HOUR)),
    };
  });
  return table('event_cancellation_request', rows, 'request_id');
}

export const opsCaseTables = (w) => [...caseTables(w), ...approvalTables(w), ...restrictionTables(w), cancellationTable(w)];
/** 지급 승인을 넣을 때 트리거가 만든 옛 표의 사본 */
export const payoutMirrorCleanSql = () => `delete from payout_approval where id::text like 'dc5eed%';`;
