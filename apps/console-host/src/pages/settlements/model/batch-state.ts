// SCR-049 지급 묶음이 지금 어느 때인지의 글(d5 §7.10): 승인 칸, 승인 단추 아래 까닭, 지급 실패·지연 배너, 출금 대사 요약.
import { formatKst, statusLabel, storeLabel, transferCheckLabel, type ApprovalRow, type BatchRow, type PayoutRow } from './settlement-payout';

/** 아직 승인을 기다리는 묶음인가. 끝난 묶음에는 승인 기한을 보이지 않는다 */
export const isAwaitingApproval = ({ status }: Pick<BatchRow, 'status'>): boolean => status === 'PREPARED' || status === 'PENDING_APPROVAL';

const APPROVED_BATCH: ReadonlySet<string> = new Set(['APPROVED', 'SUBMITTED', 'COMPLETED', 'PARTIAL_FAILED']);
const APPROVED_BY_COMMANDER: ReadonlySet<string> = new Set(['APPROVED', 'EXECUTING', 'DONE']);

/** 승인 칸. 승인 업무는 요청한 본인과 commander에게만 보이므로, 못 찾았으면 묶음의 상태로 말한다 */
export function approvalStateText(batch: BatchRow, approval: ApprovalRow | undefined): string {
  if (approval && !APPROVED_BY_COMMANDER.has(approval.status)) return statusLabel(approval.status);
  if (approval || APPROVED_BATCH.has(batch.status)) return '승인됨';
  if (batch.status === 'PREPARED') return '확인 요청 전';
  return statusLabel(batch.status);
}

/** 승인 기한이 지났는가. 서버도 기한부터는 승인을 받지 않는다(반려는 받는다) */
export const isPastDue = (approval: ApprovalRow | undefined, nowMs = Date.now()): boolean => Boolean(approval?.dueAt) && Date.parse(approval!.dueAt!) <= nowMs;

export interface ApproveContext {
  batch: BatchRow;
  approval: ApprovalRow | undefined;
  isCommander: boolean;
  /** 지금 상태를 다시 읽지 못했다 */
  isStale: boolean;
}

/** [승인]·[반려] 아래의 글. 누를 수 없으면 그 까닭이다 */
export function approveHint({ batch, approval, isCommander, isStale }: ApproveContext): string {
  if (approval?.status === 'DONE' || (!approval && APPROVED_BATCH.has(batch.status))) return '승인이 끝난 묶음입니다. 아래에서 지급 결과를 확인하세요.';
  if (approval?.status === 'EXECUTING') return '승인한 뒤 결제사에 지급을 요청하는 중입니다. 잠시 뒤 새로 고침해 주세요.';
  if (approval?.status === 'REJECTED') return '반려한 묶음입니다. 정산서는 다시 확정되어 다음 묶음에 들어갑니다.';
  if (approval?.status === 'EXPIRED' || batch.status === 'EXPIRED') return '승인 기한이 지나 지급을 다음 영업일로 미뤘습니다.';
  if (!isCommander) return '지급 묶음 승인은 commander가 합니다.';
  if (isStale) return '지금 상태를 다시 읽지 못했습니다. 새로 고침한 뒤 승인해 주세요.';
  if (!approval) return '아직 확인 요청이 없습니다. operator가 확인을 요청하면 승인할 수 있습니다.';
  if (isPastDue(approval)) return '승인 기한이 지나 승인할 수 없습니다. 이 지급은 다음 영업일로 미뤄집니다.';
  if (!approval.canApprove) return '요청자 본인은 승인할 수 없습니다. 다른 commander가 승인합니다.';
  return '승인 직전에 비밀번호·인증 앱·패스키로 다시 인증합니다.';
}

const SUBMIT_ERROR: Readonly<Record<string, string>> = {
  BALANCE_SHORT: '결제사의 지급 가능 잔액이 모자랍니다.',
  NO_RESPONSE: '결제사의 답을 받지 못했습니다.',
};

export interface BatchAlert {
  batchId: string;
  tone: 'danger' | 'warning';
  title: string;
  text: string;
}

/** 지급이 실패했거나 늦어지는 묶음의 배너. 아무 일이 없으면 null */
export function batchAlert(batch: BatchRow): BatchAlert | null {
  const name = `${storeLabel(batch)} 묶음`;
  if (batch.status === 'PARTIAL_FAILED') {
    return { batchId: batch.batchId, tone: 'danger', title: '지급에 실패한 건이 있습니다', text: `${name}에서 결제사가 일부 지급을 하지 못했습니다. 묶음 상세에서 실패한 건을 보고 CS 처리함의 '지급 실패' 건에서 처리합니다.` };
  }
  if (batch.lastSubmitError && batch.status !== 'COMPLETED') {
    const cause = SUBMIT_ERROR[batch.lastSubmitError] ?? '결제사가 지급 요청을 받지 않았습니다.';
    const next = batch.nextSubmitAt
      ? `${formatKst(batch.nextSubmitAt)}에 저절로 다시 보냅니다${batch.submitDeadlineAt ? `(마감 ${formatKst(batch.submitDeadlineAt)})` : ''}.`
      : "저절로 다시 보내지 않습니다. CS 처리함의 '지급 요청 오류' 건에서 처리합니다.";
    return { batchId: batch.batchId, tone: 'danger', title: '지급이 늦어지고 있습니다', text: `${name}: ${cause} ${next}` };
  }
  if (batch.status === 'EXPIRED') {
    return { batchId: batch.batchId, tone: 'warning', title: '승인 기한이 지났습니다', text: `${name}을 기한까지 승인하지 않아 지급을 다음 영업일로 미뤘습니다.` };
  }
  return null;
}

/** '지급 42건 · 맞음 41 · 다름 0 · 없음 1'. 견준 지급 건이 하나도 없으면 null */
export function transferCheckSummary(payouts: readonly PayoutRow[]): string | null {
  if (payouts.every((p) => transferCheckLabel(p.transferCheck) === null)) return null;
  const count = (check: string) => payouts.filter((p) => p.transferCheck === check).length;
  return `지급 ${payouts.length}건 · 맞음 ${count('MATCHED')} · 다름 ${count('MISMATCH')} · 없음 ${count('MISSING')}`;
}
