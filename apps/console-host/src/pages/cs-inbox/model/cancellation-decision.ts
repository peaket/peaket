// SCR-045 취소 뒤 입장 건의 판정(d5 §7.6 '이상 표시' 행, openapi createOpsCaseCancellationDecision, ADR-0423 결정 1).
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다(CaseView는 타입만 가져온다).
import type { CaseView } from './live';

export type CancellationDecision = 'VOID' | 'REFUND';

export const isEntryAfterCancelCase = (c: Pick<CaseView, 'kind' | 'category'>): boolean => c.kind === 'FLAGGED' && c.category === 'ENTRY_AFTER_CANCEL';

export const DECISION_REASON_MAX = 2_000;

/** 누르기 전에 보이는 결과 */
export const DECISION_TEXTS: Readonly<Record<CancellationDecision, { action: string; title: string; effect: string; done: string }>> = {
  VOID: {
    action: '취소 무효 확정',
    title: '취소를 무효로 할까요?',
    effect: '입장한 기록이 있는 취소를 무효로 하고 환급하지 않습니다. 이 건은 해결로 닫히고 되돌릴 수 없습니다.',
    done: '취소를 무효로 하고 건을 닫았습니다.',
  },
  REFUND: {
    action: '환급 요청',
    title: '환급을 요청할까요?',
    effect: '입장 기록이 잘못됐다고 보고 남은 금액을 환급하는 승인 업무를 만듭니다. 요청한 분이 아닌 다른 CS 책임자가 승인해야 환급됩니다. 이 건은 해결로 닫히고 되돌릴 수 없습니다.',
    done: '환급 승인 업무를 만들고 건을 닫았습니다. 다른 CS 책임자(cs_lead)가 승인해야 환급됩니다.',
  },
};

export function decisionReasonIssue(reason: string): string | null {
  const length = reason.trim().length;
  if (length === 0) return '판정한 까닭을 적어 주세요';
  return length > DECISION_REASON_MAX ? '판정한 까닭은 2,000자까지입니다' : null;
}

export interface DecisionProblem {
  text: string;
  /** 이 건의 판정이 이미 끝나 창을 닫고 건을 다시 읽는다 */
  reload: boolean;
  /** 판정으로는 이 건을 끝낼 수 없다. 결과 메모를 적어 닫게 한다 */
  isUndecidable: boolean;
}

const REFUSALS: Readonly<Record<string, DecisionProblem>> = {
  'case-already-resolved': { text: '이미 해결한 건입니다.', reload: true, isUndecidable: false },
  'case-not-flagged': { text: '이 건 종류에는 이 판정이 없습니다.', reload: true, isUndecidable: false },
  'case-cancellation-not-voidable': { text: '이미 환급이 끝난 취소라 무효로 할 수 없습니다. 환급 내역을 확인한 뒤 결과 메모를 적어 건을 닫아 주세요.', reload: false, isUndecidable: true },
  'case-entry-record-missing': { text: '입장 기록이 없어 취소를 무효로 할 수 없습니다. 기록이 잘못된 것이면 환급을 요청해 주세요.', reload: false, isUndecidable: false },
  'case-cancellation-void-failed': { text: '취소를 무효로 끝내지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false, isUndecidable: false },
  'case-nothing-to-refund': { text: '환급할 남은 금액이 없습니다. 이미 환급한 취소인지 확인한 뒤 결과 메모를 적어 건을 닫아 주세요.', reload: false, isUndecidable: true },
  'approval-target-not-found': { text: '대상 취소를 찾지 못해 판정할 수 없습니다. 확인한 내용을 결과 메모에 적고 건을 닫아 주세요.', reload: false, isUndecidable: true },
};

/** 판정의 거절. 답을 듣지 못한 때는 부르는 쪽이 따로 알린다 */
export function decisionProblemOf(e: unknown): DecisionProblem {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const type = typeof p.type === 'string' ? (p.type.split('/').pop() ?? '') : '';
  const refusal = REFUSALS[type];
  if (refusal) return refusal;
  if (p.status === 403) return { text: '취소 뒤 입장의 판정은 CS 책임자(cs_lead)가 합니다.', reload: false, isUndecidable: false };
  if (p.status === 404) return { text: '없는 건입니다.', reload: true, isUndecidable: false };
  return { text: '판정하지 못했습니다. 같은 판정을 다시 눌러도 한 번만 처리됩니다. 잠시 뒤 다시 시도해 주세요.', reload: false, isUndecidable: false };
}
