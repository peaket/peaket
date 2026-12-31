// 결정 기록 모듈의 포트(docs/features/analytics.md §10.3, 계획 F-04-21-close §3.3). 저장소·계기 판정·시계를 바깥으로 둔다.
import type { CheckResult, DecisionRecord, DecisionStage, DecisionStatus } from './decision.js';

/** 도메인은 프레임워크를 모른다. uuidv7이 요구하는 두 시계 함수만 포트로 둔다 */
export interface DecisionClock {
  now(): number;
  monotonicMs(): number;
}

export interface DecisionListQuery {
  readonly eventId?: string;
  readonly status?: DecisionStatus;
  readonly checkResult?: CheckResult;
  /** 이 자리 뒤(decided_at desc, id desc). 커서를 푼 값이다 */
  readonly after?: { readonly decidedAtMs: number; readonly id: string };
  readonly limit: number;
}

/** 공용 멱등 기록의 범위(계정 × 작업 × 키)와 요청 지문(platform @Idempotent) */
export interface DecisionIdempotency {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}

/** 작성·고치기와 같은 트랜잭션에 남기는 감사 한 줄(기록 종류·대상·글 원문 없는 payload) */
export interface DecisionAudit {
  readonly recordType: string;
  readonly payload: Record<string, unknown>;
  readonly nowMs: number;
}

export interface DecisionStore {
  /**
   * 처음 온 요청이면 넣고 감사를 남긴 뒤 그 기록을, 같은 키·같은 지문으로 다시 온 요청이면 처음 기록을 돌려준다.
   * 같은 키·다른 지문은 422 idempotency-key-reused, 첫 요청이 처리 중이면 409 idempotency-request-in-progress를 던진다
   */
  create(record: DecisionRecord, idem: DecisionIdempotency, audit: DecisionAudit): Promise<DecisionRecord>;
  get(id: string): Promise<DecisionRecord | null>;
  /** 판이 expectedVersion이고 확인 대기일 때만 next로 바꾸고 감사를 남긴다. 아니면 null(부르는 쪽이 다시 읽어 404·412·409로 가른다) */
  update(next: DecisionRecord, expectedVersion: number, audit: DecisionAudit): Promise<DecisionRecord | null>;
  /** limit건까지(부르는 쪽이 limit + 1로 다음 쪽을 안다) */
  list(query: DecisionListQuery): Promise<readonly DecisionRecord[]>;
  /** excludeEventId가 아닌 회차에서 beforeMs 전에 만든 확인 대기 결정, 결정 시각이 늦은 차례로 limit건 */
  awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<readonly DecisionRecord[]>;
  /** 파트너에게 보일 글이 있고 철회하지 않은 권고, 최신순 */
  partnerVisible(eventId: string): Promise<readonly DecisionRecord[]>;
  /** 같은 회차·계기 단계의 철회되지 않은 결정, 규칙마다 가장 늦은 것 */
  latestPerRule(eventId: string, stage: DecisionStage): Promise<readonly DecisionRecord[]>;
}

export type TriggerVerdict = 'TRIGGERED' | 'NOT_TRIGGERED' | 'DEFERRED';

/** 계기 판의 규칙 판정(저장된 리포트 판). 판·규칙이 없으면 undefined, 읽지 못하면 던진다 */
export interface DecisionTriggerSource {
  verdictOf(i: { readonly eventId: string; readonly stage: DecisionStage; readonly rule: string }): Promise<TriggerVerdict | undefined>;
}

/** 계기로 쓸 수 있는 규칙 돌려 보기인가: 그 회차의, 끝난 시험. 읽지 못하면 던진다 */
export interface RuleTrialTriggerSource {
  isFinished(i: { readonly eventId: string; readonly trialId: string }): Promise<boolean>;
}

export interface DecisionRecordsDeps {
  readonly store: DecisionStore;
  readonly triggers: DecisionTriggerSource;
  /** 없으면 규칙 돌려 보기를 계기로 받지 않는다 */
  readonly trials?: RuleTrialTriggerSource;
  readonly clock: DecisionClock;
}
