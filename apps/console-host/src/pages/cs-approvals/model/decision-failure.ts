// SCR-046 승인·반려가 실패했을 때 보일 글과, 서버 상태가 바뀌어 다시 읽어야 하는지. 계약 조건 변경의 것은 contract-approval.ts의 decisionFailureOf다.
import { restrictionErrorOf } from './booking-restriction';
import { errorOf } from './live';
import { paymentToolProblemOf } from './payment-tools';

export interface DecisionFailure {
  text: string;
  reload: boolean;
}

export const problemOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'problem' in e ? (e as { problem?: unknown }).problem : e);
const statusOfError = (e: unknown): number => (e as { status?: number }).status ?? 0;
const slugOfProblem = (problem: unknown): string => {
  if (typeof problem !== 'object' || problem === null) return '';
  const type = (problem as { type?: unknown }).type;
  return typeof type === 'string' ? (type.split('/').pop() ?? '') : '';
};

/**
 * 전용 화면이 없는 종류와 정산 조정. 403(권한·재인증)·400·422는 서버 상태가 그대로라 보던 값을 바꾸지 않는다(AC-08).
 * 409·412는 먼저 바뀌었고 5xx는 실행에 실패한 상태로 저장됐을 수 있다. 다시 읽지 않으면 옛 판으로 다시 눌러 412가 되풀이된다
 */
export function generalFailureOf(e: unknown): DecisionFailure {
  const status = statusOfError(e);
  return { text: errorOf(problemOf(e), status).text, reload: status === 404 || status === 409 || status === 412 || status >= 500 };
}

/** 예매 제한. 409(이미 처리·만료)·412(먼저 고침)는 서버 상태가 바뀌었으므로 다시 읽는다 */
export function restrictionFailureOf(e: unknown): DecisionFailure {
  const { kind, text } = restrictionErrorOf(problemOf(e), statusOfError(e));
  return { text, reload: kind === 'stale' || kind === 'not-pending' || kind === 'expired' };
}

export function paymentOpsFailureOf(e: unknown): DecisionFailure {
  const problem = problemOf(e);
  if (slugOfProblem(problem) === 'approval-not-pending') return { text: '이미 처리된 승인입니다. 목록을 새로 고쳐 확인해 주세요.', reload: true };
  return paymentToolProblemOf(problem, statusOfError(e));
}
