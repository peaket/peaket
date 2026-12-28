// SCR-046 정산서 수기 조정 요청 양식의 값 해석(F-06-3 S3, settlement §4.3·§9, d5 §7.7).
// 이의 인정 조정 다섯 코드는 CS 처리함 '정산 이의' 건에서만 쓰고, 이 양식은 이의 없는 세 코드만 다룬다.
// 브라우저 저장소·서버 원문을 쓰지 않고, 보낼 본문과 화면 문구만 만든다.
import type { SettlementBrief } from './live';

export type AdjustmentReasonCode = 'LEDGER_ERROR' | 'CONTRACT_CORRECTION' | 'AGREED_DEDUCTION';

/** 이의 없는 조정 사유 셋(순서가 화면 선택 순서다). 이의 코드 다섯은 넣지 않는다 */
export const ADJUSTMENT_REASON_OPTIONS: readonly { code: AdjustmentReasonCode; label: string }[] = [
  { code: 'LEDGER_ERROR', label: '원장 오류 정정' },
  { code: 'CONTRACT_CORRECTION', label: '계약 수수료율 정정' },
  { code: 'AGREED_DEDUCTION', label: '합의한 차감' },
];

export type StatementIdResult = { ok: true; value: string } | { ok: false; text: string };

/** 정산서 ID는 trim 뒤 1~64자다(경로 파라미터와 같은 길이) */
export function statementIdOf(raw: string): StatementIdResult {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value.length < 1 || value.length > 64) return { ok: false, text: '정산서 ID를 1~64자로 넣어 주세요' };
  return { ok: true, value };
}

export interface AdjustmentDraftInput {
  statementId: string;
  amount: string;
  reasonCode: string;
  evidenceNote: string;
}

/** 생성 조정 요청 본문. disputeId는 없다(이의 인정 조정은 CS 처리함 '정산 이의' 건에서 한다) */
export interface AdjustmentDraft {
  statementId: string;
  amount: number;
  reasonCode: AdjustmentReasonCode;
  evidenceNote: string;
}

export type AdjustmentDraftResult = ({ ok: true } & AdjustmentDraft) | { ok: false; field: 'statementId' | 'amount' | 'reasonCode' | 'evidenceNote'; text: string };

const isReasonCode = (value: string): value is AdjustmentReasonCode => ADJUSTMENT_REASON_OPTIONS.some((o) => o.code === value);

/** 쉼표를 뺀 금액 글자를 0이 아닌 안전 정수로 읽는다(＋·− 부호는 받는다) */
function amountOf(text: string): number | null {
  const compact = text.replaceAll(',', '').trim();
  if (!/^[+-]?\d+$/.test(compact)) return null;
  const value = Number(compact);
  if (!Number.isSafeInteger(value) || value === 0) return null;
  return value;
}

/**
 * 입력을 생성 클라이언트 본문으로 바꾼다. 사유 코드는 셋만, 금액은 0이 아닌 안전 정수, 근거 메모는 trim 1~2,000자다.
 * 실패하면 화면이 보일 첫 오류 칸과 문구를 준다(서버에 보내지 않는다).
 */
export function adjustmentDraftOf(input: AdjustmentDraftInput): AdjustmentDraftResult {
  const statementId = statementIdOf(input.statementId);
  if (!statementId.ok) return { ok: false, field: 'statementId', text: statementId.text };
  const amount = amountOf(input.amount);
  if (amount === null) return { ok: false, field: 'amount', text: '금액은 0이 아닌 정수(안전 정수)로 적어 주세요' };
  if (!isReasonCode(input.reasonCode)) return { ok: false, field: 'reasonCode', text: '사유 코드를 골라 주세요' };
  const evidenceNote = input.evidenceNote.trim();
  if (evidenceNote.length < 1 || evidenceNote.length > 2_000) return { ok: false, field: 'evidenceNote', text: '근거 메모를 1~2,000자로 적어 주세요' };
  return { ok: true, statementId: statementId.value, amount, reasonCode: input.reasonCode, evidenceNote };
}

/** 같은 초안인지 가르는 키. 전송 본문을 정해진 키 순서로 직렬화한다 */
export const adjustmentDraftKey = (draft: AdjustmentDraft): string => JSON.stringify([draft.statementId, draft.amount, draft.reasonCode, draft.evidenceNote]);

export interface SubmissionKey {
  draftKey: string;
  key: string;
}

/**
 * 같은 초안을 다시 보내면 네트워크·5xx 재시도에도 같은 Idempotency-Key를 쓴다.
 * 초안이 바뀌면 새 키를 만든다(같은 키로 다른 본문을 보내면 서버가 409/422로 거절한다).
 */
export function submissionKeyOf(prev: SubmissionKey | null, draftKey: string, make: () => string): string {
  return prev !== null && prev.draftKey === draftKey ? prev.key : make();
}

/**
 * 상태 라벨은 live.ts의 statementStatusLabel과 같은 값이다. 이 파일은 node --test가 .ts를 직접 적재하므로
 * 런타임 가져오기(확장자 없는 소스 import)를 두지 않고, 타입만 가져온다. 값이 갈라지지 않게 두 곳을 함께 고친다.
 */
const STATUS_LABELS: Record<string, string> = {
  CALCULATED: '계산됨',
  NOTIFIED: '통지됨',
  DISPUTED: '이의 중',
  CONFIRMED: '확정',
  HELD: '보류',
  SCHEDULED: '지급 예정',
  FAILED: '지급 실패',
  PAID: '지급 완료',
  CARRIED_OVER: '다음 정산서로 이월',
  SUPERSEDED: '새 판으로 대체됨',
};
const statusLabel = (status: string): string => (Object.hasOwn(STATUS_LABELS, status) ? (STATUS_LABELS[status] ?? '상태 확인 필요') : '상태 확인 필요');

/** 브리프 상태로 조정 요청을 열 수 있는지와 막는 까닭. SCHEDULED·PAID·FAILED는 d5 문구 그대로다 */
export function briefAllowsAdjustment(brief: Pick<SettlementBrief, 'status'>): { allowed: boolean; text: string | null } {
  if (brief.status === 'NOTIFIED' || brief.status === 'CONFIRMED') return { allowed: true, text: null };
  if (brief.status === 'SCHEDULED' || brief.status === 'PAID' || brief.status === 'FAILED') return { allowed: false, text: '지급을 요청한 정산서는 조정할 수 없습니다' };
  if (brief.status === 'DISPUTED') return { allowed: false, text: "이의 중인 정산서입니다. CS 처리함 '정산 이의' 건에서 처리해 주세요" };
  return { allowed: false, text: `${statusLabel(brief.status)} 상태의 정산서는 조정할 수 없습니다` };
}

const problemSlugOf = (problem: unknown): string => {
  if (typeof problem !== 'object' || problem === null) return '';
  const type = (problem as { type?: unknown }).type;
  return typeof type === 'string' ? (type.split('/').pop() ?? '') : '';
};

/** 브리프 읽기 실패 문구. 서버 detail 원문은 옮기지 않는다 */
export function briefProblemOf(problem: unknown, status: number): { kind: string; text: string } {
  const slug = problemSlugOf(problem);
  if (status === 404 || slug === 'not-found') return { kind: 'not-found', text: '정산서를 찾지 못했습니다. 정산서 ID를 확인해 주세요' };
  if (status === 403) return { kind: 'role', text: '이 정산서를 볼 역할이 아닙니다' };
  if (status === 503 || slug === 'settlement-dependency-unavailable') return { kind: 'unavailable', text: '정산서를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요' };
  return { kind: 'unknown', text: '정산서를 불러오지 못했습니다. 다시 시도해 주세요' };
}

export interface AdjustmentProblem {
  kind: string;
  text: string;
  /** 브리프를 다시 읽어 상태·금액을 서버 값으로 맞춘다 */
  reloadBrief: boolean;
  /** 같은 Idempotency-Key로 다시 보내도 된다(네트워크·5xx) */
  retrySameKey: boolean;
}

const ADJUSTMENT_PROBLEM_TEXTS: Record<string, string> = {
  'settlement-adjustment-not-allowed': '지급을 요청했거나 조정할 수 없는 정산서입니다. 정산서 상태를 다시 확인해 주세요',
  'settlement-adjustment-pending': '이미 처리 중인 조정이 있습니다. 목록을 새로 고쳐 확인해 주세요',
  'settlement-adjustment-applied': '이미 적용된 조정입니다. 목록을 새로 고쳐 확인해 주세요',
  'settlement-adjustment-void': '반려·만료된 조정입니다. 정산서를 다시 불러와 확인해 주세요',
  'idempotency-key-reused': '같은 요청 키로 다른 내용을 보냈습니다. 정산서를 다시 불러와 확인해 주세요',
  'settlement-adjustment-dispute-in-progress': '정산서 상태가 바뀌었습니다. CS 처리함 정산 이의 건에서 처리해 주세요',
  'settlement-adjustment-dispute-not-open': '이의가 이미 닫혔거나 이의 중인 정산서가 아닙니다. 정산서를 다시 확인해 주세요',
  'settlement-adjustment-dispute-mismatch': '고른 사유가 이의 내용과 맞지 않습니다. 사유를 다시 확인해 주세요',
  'settlement-adjustment-note-required': '이 사유는 근거 메모가 필요합니다',
  'invalid-query': '요청 값을 확인해 주세요',
  'invalid-body': '입력 값을 확인해 주세요',
  'approval-role-required': '이 업무를 처리할 역할이 아닙니다',
  'reauth-required': '다시 인증이 필요합니다. 화면을 새로 고친 뒤 다시 시도해 주세요',
  'settlement-dependency-unavailable': '정산 서비스에 연결하지 못했습니다. 잠시 뒤 같은 요청으로 다시 시도해 주세요',
};

/** 조정 요청 실패를 화면 문구와 다음 행동(브리프 다시 읽기·같은 키 재시도)으로 가른다 */
export function adjustmentProblemOf(problem: unknown, status: number): AdjustmentProblem {
  const slug = problemSlugOf(problem);
  const kind = slug !== '' ? slug : status === 503 ? 'settlement-dependency-unavailable' : 'unknown';
  return {
    kind,
    text: ADJUSTMENT_PROBLEM_TEXTS[kind] ?? '조정 요청을 처리하지 못했습니다. 다시 확인해 주세요',
    reloadBrief: status === 409 || slug === 'idempotency-key-reused' || slug === 'settlement-adjustment-dispute-mismatch',
    retrySameKey: status === 503 || slug === 'settlement-dependency-unavailable',
  };
}

export type AdjustmentOutcome = { ok: true; approvalId: string } | { ok: false; text: string };

/** 202 ApprovalRequest가 정산 조정 승인 업무일 때만 성공으로 읽는다(모양이 다르면 접수 불확실로 닫는다) */
export function adjustmentOutcomeOf(raw: unknown): AdjustmentOutcome {
  if (typeof raw !== 'object' || raw === null) return { ok: false, text: '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.' };
  const r = raw as Record<string, unknown>;
  const approvalId = typeof r.approvalId === 'string' ? r.approvalId : '';
  if (!approvalId || r.kind !== 'SETTLEMENT_ADJUSTMENT' || r.status !== 'PENDING_APPROVAL') {
    return { ok: false, text: '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.' };
  }
  return { ok: true, approvalId };
}
