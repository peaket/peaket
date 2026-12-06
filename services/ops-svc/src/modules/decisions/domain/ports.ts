// 결정 기록 모듈의 포트와 오류(F-04-21, OPS-250, 계획 docs/review/plans/F-04-21-decisions.md §3.3).
// 도메인은 프레임워크·저장소·계약 생성물을 모른다. 받는 층이 이 오류를 Problem으로 바꾼다.
import type { CheckResult, DecisionRecord, DecisionStage, DecisionStatus, NewDecision, TriggerVerdict } from './decision.js';

/** 목록 필터. 정렬은 decided_at 내림차순, 같은 시각이면 id 내림차순 keyset이다(계획 §2.1) */
export interface DecisionListFilter {
  readonly eventId?: string;
  readonly status?: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly cursor?: string;
  readonly limit: number;
}

/** 멱등 범위: 계정 × 작업 × 키. requestHash는 요청 지문(SHA-256, 32바이트)이다 */
export interface DecisionIdempotency {
  readonly accountRef: string;
  readonly operation: 'CREATE_OPS_DECISION';
  readonly key: string;
  readonly requestHash: Uint8Array;
}

export interface DecisionStore {
  list(i: DecisionListFilter): Promise<{ items: readonly DecisionRecord[]; nextCursor: string | null }>;
  get(decisionId: string): Promise<DecisionRecord | null>;
  /** 같은 키·지문의 처음 결과. 없으면 null, 다른 지문이면 422, 첫 요청이 아직 커밋 전이면 409 */
  findIdempotent(idem: DecisionIdempotency): Promise<DecisionRecord | null>;
  /** 같은 키·같은 지문이면 처음 기록을 돌려준다. 다른 지문이면 422, 처리 중이면 409 */
  create(input: NewDecision, idem: DecisionIdempotency): Promise<DecisionRecord>;
  /** 낙관적 잠금. 지금 판이 아니면 null */
  update(next: DecisionRecord, expectedVersion: number): Promise<DecisionRecord | null>;
  /** 리포트의 decisionChecks: 확인 대기 중인 결정만. decided_at 오름차순 */
  awaitingForEvent(eventId: string): Promise<readonly DecisionRecord[]>;
  /** 리포트 ruleChecks의 decisionId: 같은 회차·단계·규칙의 가장 최근 결정. 없으면 null */
  decisionIdFor(i: { eventId: string; triggerStage: DecisionStage; triggerRule: string }): Promise<string | null>;
}

export interface DecisionTriggerSource {
  /** 규칙 판정. 원천에 그 규칙이 없으면 undefined, 읽지 못하면 던진다 */
  verdictOf(i: { eventId: string; stage: DecisionStage; rule: string }): Promise<TriggerVerdict | undefined>;
}

/** 도메인이 시각을 직접 읽지 않도록 넘기는 시계(플랫폼 Clock과 같은 모양) */
export interface DecisionClock {
  now(): number;
}

export type DecisionProblemType =
  | 'trigger-deferred'
  | 'decision-rule-unknown'
  | 'decision-update-not-applicable'
  | 'precondition-required'
  | 'precondition-failed'
  | 'not-found'
  | 'invalid-body'
  | 'dependency-unavailable'
  | 'idempotency-key-reused'
  | 'idempotency-request-in-progress';

export class DecisionProblem extends Error {
  constructor(
    readonly type: DecisionProblemType,
    readonly status: 400 | 404 | 409 | 412 | 422 | 428 | 503,
    title: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(title);
    this.name = 'DecisionProblem';
  }
}

/** Nest 주입 이름. 다른 모듈은 이 토큰으로 저장소를 받는다(리포트 생성 작업의 후속 몫) */
export const DECISION_STORE = Symbol('peaket.decisions.store');
export const DECISION_TRIGGER_SOURCE = Symbol('peaket.decisions.trigger-source');
