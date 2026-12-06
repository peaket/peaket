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

export interface RecordJudgementCommand {
  readonly sampleId: string;
  readonly verdict: BotReviewVerdict;
  readonly evidenceKinds: readonly JudgementEvidenceKind[];
  readonly labelResult: LabelResultValue;
  readonly recordedAtMs: number;
  /** 판정 선점 ID. 기록할 때 이 선점이 아직 내 것이어야 한다(겹친 요청은 409) */
  readonly claimId?: string;
  /** 계정 × 작업 × 키 범위의 멱등 키. 같은 키·같은 본문 재시도는 같은 판정을 돌려준다 */
  readonly idem: JudgementIdempotency;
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
  /**
   * 같은 회차·같은 판정 사건 키를 가진 다른 표본(다른 배치)의 판정. 두 묶음에 같은 세션이 들어갔을 때
   * 앞 판정을 재사용하고 ApplyLabel을 두 번 부르지 않는 데 쓴다(F-11-2 §3.1.3, bot-defense §9).
   */
  findSessionJudgement(query: {
    readonly eventId: string;
    readonly verdictEventKey: string;
    readonly excludeSampleId: string;
  }): Promise<BotReviewJudgement | undefined>;
  countJudgements(batchId: string): Promise<{ readonly human: number; readonly bot: number; readonly undecided: number }>;
  /**
   * 표본 단위 판정 선점. ApplyLabel을 부르기 전에 한 요청만 참이 된다.
   * 이미 기록했거나 다른 요청이 선점 중(수명이 안 지남)이면 거짓이다.
   */
  claimJudgement(input: { readonly sampleId: string; readonly claimId: string; readonly nowMs: number; readonly expiresAtMs: number }): Promise<boolean>;
  /** 선점을 푼다. 내 선점일 때만 지운다(다른 요청의 선점을 지우지 않는다) */
  releaseJudgementClaim(input: { readonly sampleId: string; readonly claimId: string }): Promise<void>;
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
