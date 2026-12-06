// 결정 기록 도메인(F-04-21, OPS-250, 계획 docs/review/plans/F-04-21-decisions.md §3.2).
// 정본: docs/features/analytics.md §8.2·§10.3(542행), docs/data.md decision_record,
// docs/api/openapi.yaml DecisionRecord·DecisionRecordInput, docs/api/guidelines.md §12(강한 ETag·If-Match).
// 응답 모양(DecisionView)은 계약 생성물을 모르는 도메인 타입이다. 받는 층이 계약 Zod로 검사한다.
import { DecisionProblem, type DecisionProblemType } from './ports.js';

export const DECISION_STAGES = ['R0', 'R1', 'R2', 'R3'] as const;
export type DecisionStage = (typeof DECISION_STAGES)[number];
export type DecisionKind = 'OPERATING_DEFAULT' | 'PRODUCT' | 'SALES_POLICY' | 'BOT_POLICY' | 'PARTNER_RECOMMENDATION' | 'TARGET';
export type DecisionStatus = 'AWAITING_CHECK' | 'CHECKED' | 'WITHDRAWN';
export type EvidenceStrength = 'WEAK' | 'MEDIUM' | 'STRONG';
export type CheckResult = 'MET' | 'NOT_MET' | 'INCONCLUSIVE';
export type PartnerResponse = 'ACCEPTED' | 'DECLINED' | 'NONE';
export type TriggerVerdict = 'TRIGGERED' | 'NOT_TRIGGERED' | 'DEFERRED';

export interface DecisionExpectedEffect {
  readonly metric: string;
  readonly target: string;
  readonly checkAfterEvents: number;
}

/** 저장·도메인이 쓰는 결정 기록. 시각은 밀리초(커서와 같은 정밀도)다 */
export interface DecisionRecord {
  readonly decisionId: string;
  readonly eventId: string;
  readonly triggerRule: string;
  readonly triggerStage: DecisionStage;
  readonly kind: DecisionKind;
  readonly summary: string;
  readonly decision: string;
  readonly evidenceStrength: EvidenceStrength;
  readonly expectedEffect: DecisionExpectedEffect;
  readonly revertCondition: string;
  readonly ref?: string;
  readonly partnerResponse: PartnerResponse;
  readonly status: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly decidedBy: string;
  readonly decidedAtMs: number;
  readonly version: number;
}

export type NewDecision = Pick<
  DecisionRecord,
  'eventId' | 'triggerRule' | 'triggerStage' | 'kind' | 'summary' | 'decision' | 'evidenceStrength' | 'expectedEffect' | 'revertCondition' | 'ref'
>;

/** PATCH가 바꿀 수 있는 세 칸뿐이다(계약 PATCH 본문, 계획 §2.3) */
export interface DecisionPatch {
  readonly checkResult?: CheckResult;
  readonly partnerResponse?: PartnerResponse;
  readonly status?: 'WITHDRAWN';
}

/** 응답 모양. decidedAt은 계약의 date-time이고 version은 강한 ETag가 된다 */
export interface DecisionView {
  readonly decisionId: string;
  readonly eventId: string;
  readonly triggerRule: string;
  readonly triggerStage: DecisionStage;
  readonly kind: DecisionKind;
  readonly summary: string;
  readonly decision: string;
  readonly evidenceStrength: EvidenceStrength;
  readonly expectedEffect: DecisionExpectedEffect;
  readonly revertCondition: string;
  readonly ref?: string;
  readonly partnerResponse: PartnerResponse;
  readonly status: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly decidedBy: string;
  readonly decidedAt: string;
  readonly version: number;
}

// UUID(모양만 본다. 회차 ID는 v4·v7이 섞여 있다)
export const DECISION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 오류 이름별 상태·제목. openapi x-peaket-problem-types와 같은 제목을 쓴다 */
const PROBLEMS = {
  'trigger-deferred': { status: 409, title: '판정 보류 중인 지표입니다' },
  'decision-rule-unknown': { status: 422, title: '계기 규칙을 찾지 못했습니다' },
  'decision-update-not-applicable': { status: 409, title: '지금 상태에서는 결정을 고칠 수 없습니다' },
  'precondition-required': { status: 428, title: '고칠 판(If-Match)을 보내 주세요' },
  'precondition-failed': { status: 412, title: '다른 사람이 먼저 고쳤습니다' },
  'not-found': { status: 404, title: '찾을 수 없습니다' },
  'invalid-body': { status: 400, title: '요청 본문이 올바르지 않습니다' },
  'dependency-unavailable': { status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' },
  'idempotency-key-reused': { status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' },
  'idempotency-request-in-progress': { status: 409, title: '같은 요청을 아직 처리하고 있습니다' },
} as const satisfies Record<DecisionProblemType, { readonly status: DecisionProblem['status']; readonly title: string }>;

export function decisionProblem(type: DecisionProblemType, retryAfterSeconds?: number): DecisionProblem {
  const p = PROBLEMS[type];
  return new DecisionProblem(type, p.status, p.title, retryAfterSeconds);
}

/** 새 기록은 늘 확인 대기·파트너 응답 없음·판 1로 시작한다. 입력이 서버 칸을 덮지 못한다 */
export function createDecision(input: NewDecision, q: { id: string; actorId: string; nowMs: number }): DecisionRecord {
  return {
    decisionId: q.id,
    eventId: input.eventId,
    triggerRule: input.triggerRule,
    triggerStage: input.triggerStage,
    kind: input.kind,
    summary: input.summary,
    decision: input.decision,
    evidenceStrength: input.evidenceStrength,
    expectedEffect: {
      metric: input.expectedEffect.metric,
      target: input.expectedEffect.target,
      checkAfterEvents: input.expectedEffect.checkAfterEvents,
    },
    revertCondition: input.revertCondition,
    ...(input.ref !== undefined ? { ref: input.ref } : {}),
    partnerResponse: 'NONE',
    status: 'AWAITING_CHECK',
    decidedBy: q.actorId,
    decidedAtMs: q.nowMs,
    version: 1,
  };
}

/**
 * 상태 전이(계획 §3.2·§3.4). 확인 대기에서만 확인 완료·철회로 간다.
 * 빈 패치, 철회와 확인 결과를 함께 보낸 패치는 400이다. 유효한 패치마다 판이 1 오른다.
 */
export function patchedDecision(record: DecisionRecord, patch: DecisionPatch, _nowMs?: number): DecisionRecord {
  if (record.status !== 'AWAITING_CHECK') throw decisionProblem('decision-update-not-applicable');

  const hasCheck = patch.checkResult !== undefined;
  const withdraw = patch.status === 'WITHDRAWN';
  const hasResponse = patch.partnerResponse !== undefined;
  if (!hasCheck && !withdraw && !hasResponse) throw decisionProblem('invalid-body');
  if (withdraw && hasCheck) throw decisionProblem('invalid-body');

  const status: DecisionStatus = withdraw ? 'WITHDRAWN' : hasCheck ? 'CHECKED' : record.status;
  const checkResult: CheckResult | undefined = withdraw ? undefined : hasCheck ? patch.checkResult : record.checkResult;
  const { checkResult: _previous, ...base } = record;
  return {
    ...base,
    partnerResponse: patch.partnerResponse ?? record.partnerResponse,
    status,
    ...(checkResult !== undefined ? { checkResult } : {}),
    version: record.version + 1,
  };
}

/** 판정→오류 순수 함수. DEFERRED만 막고, 안 걸린 규칙(NOT_TRIGGERED)도 결정의 계기가 될 수 있다 */
export function triggerProblemOf(verdict: TriggerVerdict | undefined): DecisionProblem | null {
  if (verdict === 'DEFERRED') return decisionProblem('trigger-deferred');
  if (verdict === undefined) return decisionProblem('decision-rule-unknown');
  return null;
}

/** 강한 ETag는 자원의 판을 큰따옴표로 감싼 것이다(예: \"7\", guidelines §12) */
export function decisionEtag(version: number): string {
  return `"${version}"`;
}

/** If-Match 값이 `"<정수>"` 꼴이면 판을 돌려주고, 없거나 약한 태그·따옴표 없음이면 null이다 */
export function parseIfMatch(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const m = /^"(\d+)"$/.exec(raw.trim());
  if (!m) return null;
  const version = Number(m[1]);
  return Number.isSafeInteger(version) && version >= 1 ? version : null;
}

/** 요청 본문의 최소 규칙(계약이 이미 닫힌 모양·길이를 본다. 여기서는 UUID와 확인 회차 수만 더 본다) */
export function validateNewDecision(input: NewDecision): void {
  if (!DECISION_UUID.test(input.eventId)) throw decisionProblem('invalid-body');
  const checkAfterEvents = input.expectedEffect?.checkAfterEvents;
  if (!Number.isInteger(checkAfterEvents) || checkAfterEvents < 1) throw decisionProblem('invalid-body');
}

/** 목록 커서: `decidedAtMs|decisionId`를 base64url로 감싼다(계획 §2.1) */
export function encodeDecisionCursor(decidedAtMs: number, decisionId: string): string {
  return Buffer.from(`${decidedAtMs}|${decisionId}`, 'utf8').toString('base64url');
}

export function decodeDecisionCursor(cursor: string): { decidedAtMs: number; decisionId: string } {
  let text: string;
  try {
    text = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    throw decisionProblem('invalid-body');
  }
  const m = /^(\d+)\|([A-Za-z0-9_-]{1,64})$/.exec(text);
  if (!m) throw decisionProblem('invalid-body');
  const decidedAtMs = Number(m[1]);
  if (!Number.isSafeInteger(decidedAtMs) || decidedAtMs < 0) throw decisionProblem('invalid-body');
  return { decidedAtMs, decisionId: m[2]! };
}

/** 저장 기록→응답. 선택 칸(ref·checkResult)은 값이 있을 때만 싣는다 */
export function decisionViewOf(record: DecisionRecord): DecisionView {
  return {
    decisionId: record.decisionId,
    eventId: record.eventId,
    triggerRule: record.triggerRule,
    triggerStage: record.triggerStage,
    kind: record.kind,
    summary: record.summary,
    decision: record.decision,
    evidenceStrength: record.evidenceStrength,
    expectedEffect: {
      metric: record.expectedEffect.metric,
      target: record.expectedEffect.target,
      checkAfterEvents: record.expectedEffect.checkAfterEvents,
    },
    revertCondition: record.revertCondition,
    ...(record.ref !== undefined ? { ref: record.ref } : {}),
    partnerResponse: record.partnerResponse,
    status: record.status,
    ...(record.checkResult !== undefined ? { checkResult: record.checkResult } : {}),
    decidedBy: record.decidedBy,
    decidedAt: new Date(record.decidedAtMs).toISOString(),
    version: record.version,
  };
}
