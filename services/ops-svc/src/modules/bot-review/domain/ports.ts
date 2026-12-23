// 표본 검토가 바깥과 닿는 자리(저장소·후보 원장·trust 라벨·지표·로그).
import type {
  AppliedVerdict,
  BotReviewBatch,
  BotReviewJudgement,
  BotReviewSample,
  BotReviewVerdict,
  JudgementEvidenceKind,
  LabelResultValue,
  ReviewBatch,
  ReviewKind,
  SampleStatus,
  SampleTimelineStep,
} from './bot-review.js';

/** 멱등 키(platform IdempotencyRequest와 같은 모양). 도메인은 프레임워크 타입을 모른다 */
export interface JudgementIdempotency {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}
/** 후보 원장(분석 저장소 bot_sample_review)의 한 줄. 읽기 계약이다(적재는 BotSampleLedger, ADR-0406) */
export interface BotReviewCandidate {
  readonly sessionRef: string;
  /** 적용 판 판정 기록 사건 키(UUID). ApplyLabel의 verdict_event_key다 */
  readonly verdictEventKey: string;
  /** 신뢰 라벨을 부를 때만 읽고 저장하지 않는다(POL-006) */
  readonly pid: string;
  readonly reviewBatch: ReviewBatch;
  readonly appliedVerdict: AppliedVerdict;
  readonly riskBand: string | null;
  readonly behaviorSummaryBand: string | null;
  readonly timeline: readonly SampleTimelineStep[];
  readonly evidenceAvailable: readonly string[];
  /** 후보가 생긴 때(정렬 기준) */
  readonly occurredAtMs: number;
  /** 회차 오픈 시각. 배치 기한(retention_until·r2_due_at)을 여기서 만든다 */
  readonly openAtMs: number;
}

/** 후보 원장 읽기. SQL은 고정 문장이고 값만 매개변수로 넘긴다 */
export interface BotReviewSource {
  /** 그 회차·종류(와 묶음)의 후보 수(모집단). 배정이 쓴다 */
  population(q: { readonly eventId: string; readonly reviewKind: ReviewKind; readonly bundle?: ReviewBatch }): Promise<number>;
  /** 후보를 무작위로 읽는다(원장이 섞는다). 배정이 다시 섞어서 뽑는다 */
  candidates(q: {
    readonly eventId: string;
    readonly reviewKind: ReviewKind;
    readonly bundle?: ReviewBatch;
    readonly limit: number;
  }): Promise<readonly BotReviewCandidate[]>;
  /** 판정할 때만 pid를 읽는다. 없으면 undefined */
  pidOf(q: { readonly eventId: string; readonly verdictEventKey: string }): Promise<string | undefined>;
}

export interface BotReviewStoreListQuery {
  readonly batchId: string;
  readonly status?: SampleStatus;
  /** 이 ordinal보다 큰 것만(커서) */
  readonly afterOrdinal?: number;
  readonly limit: number;
}

export interface BotReviewStorePage {
  readonly items: readonly BotReviewSample[];
  /** 더 있으면 다음 커서로 쓸 ordinal */
  readonly nextOrdinal: number | null;
}

/** 두 배치에 함께 들 수 있는 같은 세션. 판정과 라벨은 이 단위로 한 번이다(ADR-0529) */
export interface ReviewSession {
  readonly eventId: string;
  readonly verdictEventKey: string;
}

/**
 * ApplyLabel을 부르기 전에 적는 의도. 결과를 모르고 끝나면 남고, 다음 요청이 같은 건 ID(sampleId)·라벨·처리자로 이어 보낸다.
 * trust-svc는 같은 건 ID·판 1을 한 번만 반영하므로 이어 보내도 라벨이 늘지 않는다.
 */
export interface LabelIntent {
  readonly sampleId: string;
  readonly verdict: Exclude<BotReviewVerdict, 'UNDECIDED'>;
  readonly evidenceKinds: readonly JudgementEvidenceKind[];
  /** 처음 검토자의 멱등 키. accountRef가 처리자이고, 이어 끝낸 판정을 이 키로 기록해 그 검토자의 재시도가 같은 200을 받는다 */
  readonly idem: JudgementIdempotency;
}

export interface ClaimSessionInput {
  readonly session: ReviewSession;
  readonly sampleId: string;
  readonly claimId: string;
  readonly nowMs: number;
  readonly expiresAtMs: number;
  /** 새로 보낼 라벨. 라벨을 부르지 않는 판정(UNDECIDED)과 근거가 빠진 요청은 싣지 않는다 */
  readonly intent?: LabelIntent;
}

/**
 * 세션 선점의 답. NEW·REUSE·RESUME만 선점을 쥔다.
 * - BUSY: 다른 요청이 이 세션을 판정하는 중이다
 * - RECORDED: 이 표본은 이미 판정했다
 * - REUSE: 같은 세션의 다른 표본을 이미 판정했다. 그 판정을 옮겨 적는다
 * - RESUME: 앞 요청이 라벨을 보냈는지 모른 채 끝났다. 그 의도부터 끝낸다
 * - NEW: 처음이다. 넘긴 의도를 적었다
 */
export type SessionClaim =
  | { readonly kind: 'BUSY' }
  | { readonly kind: 'RECORDED' }
  | { readonly kind: 'REUSE'; readonly judgement: BotReviewJudgement }
  | { readonly kind: 'RESUME'; readonly intent: LabelIntent }
  | { readonly kind: 'NEW' };

export interface RecordJudgementCommand {
  readonly sampleId: string;
  readonly verdict: BotReviewVerdict;
  readonly evidenceKinds: readonly JudgementEvidenceKind[];
  readonly labelResult: LabelResultValue;
  readonly recordedAtMs: number;
  /** 세션 선점. 기록할 때 아직 내 것이어야 하고(겹친 요청은 409) 기록과 함께 지운다. 이미 끝난 표본의 재시도면 없다 */
  readonly claim?: { readonly session: ReviewSession; readonly claimId: string };
  /** 계정 × 작업 × 키 범위의 멱등 키. 같은 키·같은 본문 재시도는 같은 판정을 돌려준다. 이어 끝내는 판정의 키를 이미 다른 요청에 썼을 때만 없다 */
  readonly idem?: JudgementIdempotency;
}

export interface RecordJudgementResult {
  readonly kind: 'RECORDED' | 'REPLAYED';
  readonly judgement: BotReviewJudgement;
}

/**
 * ops DB의 표 셋 저장소. 기록은 판정 행과 표본 상태를 같은 트랜잭션에 쓴다.
 * 같은 표본에 두 판정이 겹치면 하나만 RECORDED이고 다른 하나는 BotReviewProblem(already-recorded)이다.
 */
export interface BotReviewStore {
  findBatch(eventId: string, reviewKind: ReviewKind): Promise<BotReviewBatch | undefined>;
  /** 표본 배치를 한 트랜잭션에 쓴다. (event_id, review_kind)가 이미 있으면 false */
  insertBatch(batch: BotReviewBatch, samples: readonly BotReviewSample[]): Promise<boolean>;
  listSamples(query: BotReviewStoreListQuery): Promise<BotReviewStorePage>;
  findSample(sampleId: string): Promise<{ readonly sample: BotReviewSample; readonly batch: BotReviewBatch } | undefined>;
  findJudgement(sampleId: string): Promise<BotReviewJudgement | undefined>;
  countJudgements(batchId: string): Promise<{ readonly human: number; readonly bot: number; readonly undecided: number }>;
  /** 세션 단위 판정 선점(짧은 트랜잭션 하나). 앞 판정·남은 의도 확인과 새 의도 적기를 선점과 함께 한다 */
  claimSession(input: ClaimSessionInput): Promise<SessionClaim>;
  /** 선점을 푼다. 내 선점일 때만 바꾼다. keepIntent면 의도를 남기고(라벨 결과를 모름) 아니면 줄째 지운다 */
  releaseSession(input: { readonly session: ReviewSession; readonly claimId: string; readonly keepIntent: boolean }): Promise<void>;
  recordJudgement(command: RecordJudgementCommand): Promise<RecordJudgementResult>;
}

/** trust-svc TrustLabelService.ApplyLabel에 SAMPLE_REVIEW로 보내는 값 */
export interface ApplySampleLabelInput {
  readonly sampleId: string;
  /** HUMAN·BOT만 온다. UNDECIDED는 부르지 않는다 */
  readonly label: 'HUMAN' | 'BOT';
  readonly eventId: string;
  readonly pid: string;
  readonly reviewBatch: ReviewBatch;
  readonly appliedVerdict: AppliedVerdict;
  readonly verdictEventKey: string;
  /** 요청자 관리 계정 ID. 내부 gRPC 처리자 증명에 쓴다 */
  readonly actedBy: string;
}

export interface AppliedSampleLabel {
  readonly changed: boolean;
  readonly blockList: 'NONE' | 'ADDED' | 'REMOVED' | 'DEVICE_NOT_FOUND';
}

export interface TrustLabels {
  apply(input: ApplySampleLabelInput): Promise<AppliedSampleLabel>;
}

/** 지표 두 개(ops_bot_review_judgements_total·ops_bot_review_label_failures_total) */
export interface BotReviewSignals {
  judgement(verdict: BotReviewVerdict, label: 'APPLIED' | 'UNCHANGED' | 'DEVICE_NOT_FOUND' | 'SKIPPED'): void;
  labelFailure(reason: 'unavailable' | 'invalid-argument' | 'already-exists' | 'device-not-found'): void;
}

/** 보안 로그 줄(ops_bot_review_judgement·ops_bot_review_label_failure). 원문 식별자는 싣지 않는다 */
export interface BotReviewLog {
  judgement(e: {
    readonly sampleId: string;
    readonly verdict: BotReviewVerdict;
    readonly reviewBatch: ReviewBatch;
    readonly label: LabelResultValue;
    readonly atMs: number;
    /** 처리자의 로그 가명. 없으면 싣지 않는다 */
    readonly accountRef?: string;
    /** 세션 판정을 재사용했으면 그 판정의 표본 ID(새 라벨을 부르지 않았다). 없으면 싣지 않는다 */
    readonly reusedFromSampleId?: string;
  }): void;
  labelFailure(e: { readonly sampleId: string; readonly reason: string; readonly atMs: number }): void;
}

/** 판정 사본 한 줄(trust.bot_sample_verdict, ADR-0406). 조사 칸(journeyId·deviceRef)은 없다 */
export interface BotSampleVerdictRow {
  readonly event_id: string;
  readonly event_key: string;
  /** 대기 번호. 없으면 빈 글 */
  readonly queue_entry_id: string;
  /** 사후 라벨처럼 pid로만 잇는 판정의 pid. 없으면 빈 글 */
  readonly pid: string;
  readonly category: string;
  readonly source: string;
  readonly shadow: 0 | 1;
  /** 그림자 판정이 짝을 이루는 적용 판정 키. 없으면 빈 글 */
  readonly paired_event_key: string;
  /** ISO 8601(UTC) */
  readonly occurred_at: string;
}

/** 대기 기록 사본 한 줄(trust.bot_sample_queue, ADR-0406) */
export interface BotSampleQueueRow {
  readonly event_id: string;
  readonly queue_entry_id: string;
  readonly pid: string;
  /** ISO 8601(UTC) */
  readonly entered_at: string;
  readonly event_key: string;
}

/**
 * 표본 후보 원장 쓰기(ADR-0406). 사본 적재 작업자와 배정 작업이 쓴다(사용자 bot_sample_writer).
 * 원장 만들기는 회차마다 한 번이고, 이미 있으면 다시 만들지 않는다.
 */
export interface BotSampleLedger {
  /** token이 같으면 서버가 같은 묶음을 거른다(적어도 한 번 전달) */
  insertVerdicts(rows: readonly BotSampleVerdictRow[], token: string): Promise<void>;
  insertQueue(rows: readonly BotSampleQueueRow[], token: string): Promise<void>;
  /** 오픈 시각(첫 실시간 적용 판정)이 [fromMs, toMs)인 회차 */
  openedEvents(q: { readonly fromMs: number; readonly toMs: number }): Promise<readonly { readonly eventId: string; readonly openAtMs: number }[]>;
  /** 원장에 그 회차 행이 없으면 사본 두 표를 이어 만든다. rows는 만든 뒤(또는 이미 있던) 원장 행 수 */
  build(eventId: string): Promise<{ readonly built: boolean; readonly rows: number }>;
}
