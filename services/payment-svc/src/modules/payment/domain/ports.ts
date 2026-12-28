// 승인 명령 접수와 결과 조회의 포트(docs/features/payment.md §2 '승인 명령 접수의 첫 구현', BUILD_ORDER PRF-180).
import type { ConfirmPaymentCommand, GetPaymentKey, PaymentDetailRow, PaymentLedgerStatus, PaymentRecord, PaymentState } from './confirm-command.js';
import type { ConfirmFinish, ConfirmJob, ConfirmTarget, PaymentConfirmOutcome, PaymentEventMessage } from './confirm-runner.js';
import type { MismatchCancelClaim, MismatchCancelEvent } from './mismatch-cancel.js';
import type { FailureCategory, PayMethod, PaymentGatewayPort, PgName, WebhookInvalidReason, WebhookTrigger } from './payment-gateway.js';
import type { PaymentMethodRefMissingReason } from './payment-method-ref.js';
import type { EntryPauseReason, EntryPauses, EntryPauseStage } from './entry-pause.js';
import type { ClusterPauseReading, EntryPauseProbeOutcome, EntryPauseRecord, EntryPauseWrite, EntryTrialFirstResult, EntryTrialRow } from './entry-pause-judge.js';
import type { PgSelectionState, PgSwitchRow, PgUnavailableReason } from './pg-selection.js';
import type { PgLimitKind, PgSaturationReason } from './pg-call-guard.js';
import type { PgChannelLimitRow, PgLimitLowering } from './pg-channel-limit.js';
import type { DepositCancelBegin, DepositCancelTarget, DepositCancelOutcome } from './deposit-cancel.js';
import type { CancelBalanceMismatchPlace, ClosedCancelReconcile, ConfirmedCancelBegin, ConfirmedCancelFinish, ConfirmedCancelInProgress, ConfirmedCancelKept, ConfirmedCancelSettle, ConfirmedCancelTarget, PaymentCancelStatus } from './confirmed-cancel.js';
import type { NewOnsitePayment, OnsitePaymentRecord } from './onsite-payment.js';
import type { QueryStatus } from './payment-gateway.js';
import type { ReconCanceledLedger, ReconDiffKind, ReconDiffState, ReconLedger, ReconRunRef, ReconRunStatus, ReconSeen, ReconStage } from './reconciliation.js';
import type { PaymentUnknownQueryOutcome, ResolvedFinish, UnknownQueryJob } from './unknown-resolver.js';
import type { VirtualAccountFieldReason } from './virtual-account.js';
import type { PaymentWebhookOutcome, WebhookDecision, WebhookRoute } from './webhook-receipt.js';

/** 새 결제를 쓸 때 쓰임새가 만들어 넘기는 값 */
export interface NewPaymentValues {
  /** payment.id(UUIDv7) */
  readonly paymentId: string;
  /** 이력 첫 행의 event_key(UUIDv7) */
  readonly eventKey: string;
  /** 지금(epoch ms). created_at·status_changed_at·occurred_at·next_attempt_at */
  readonly nowMs: number;
}

/** 이 호출에 남은 시간. gRPC 데드라인에서 잰 값이고 데드라인 없는 호출은 Infinity다. 저장소가 연결을 기다린 시간을 빼고 문장 시간 한도를 정한다 */
export interface CallBudget {
  readonly remainingMs: number;
}

/**
 * 승인 명령 저장 결과.
 * - CREATED: 처음 받았다(원장·이력 첫 행·승인 명령을 한 트랜잭션으로 썼다)
 * - EXISTING: 같은 order_id의 행이 이미 있다(다시 왔거나 겹침). 아무것도 쓰지 않았다
 */
export type StoreCommandResult = { readonly kind: 'CREATED'; readonly record: PaymentRecord } | { readonly kind: 'EXISTING'; readonly record: PaymentRecord };

export interface PaymentCommandStore {
  /**
   * `INSERT payment … ON CONFLICT (order_id) DO NOTHING`. 넣었으면 같은 트랜잭션에서 payment_event(순번 1, 종류 ACCEPTED, exported false)와
   * payment_confirm_job(next_attempt_at = nowMs)을 쓴다. 0행이면 있는 행을 읽어 EXISTING으로 돌려준다.
   * 결제 참조는 pg_payment_ref(토스 paymentKey·포트원 paymentId), 포트원 토큰은 pg_confirm_token, 포트원 결제 시도 ID는 pg_tx_id에 적는다. idempotency_key = confirm-{orderId}.
   * 트랜잭션은 READ COMMITTED이고, 문장 시간 한도는 min(200ms [가정], 연결을 받은 뒤 budget에 남은 시간)이다.
   * @throws PaymentDeadlineError 연결을 받고 보니 남은 시간이 MIN_CALL_REMAINING_MS보다 모자람(아무것도 쓰지 않는다)
   */
  store(command: ConfirmPaymentCommand, values: NewPaymentValues, budget?: CallBudget): Promise<StoreCommandResult>;
}

/** 매표소 단말기 결제의 원장(상점 ONSITE, ADR-0648). 문장 시간 한도는 min(400ms [가정], budget에 남은 시간)이다 */
export interface OnsitePaymentStore {
  /**
   * 원장에 결과 모름(UNKNOWN)으로 적는다: 결제 참조 onsite_{주문 ID}, 첫 조회는 1초 [가정] 뒤, 이력 첫 행(순번 1, 종류 ACCEPTED, exported false). 승인 명령(payment_confirm_job)은 만들지 않는다.
   * 같은 주문 ID가 이미 있으면 아무것도 쓰지 않고 그 행을 준다. 그 행이 온라인 결제면 OTHER_STORE다.
   * @throws PaymentDeadlineError 남은 시간이 모자람(쓰지 않는다)
   */
  open(payment: NewOnsitePayment, budget?: CallBudget): Promise<OnsitePaymentRecord | 'OTHER_STORE'>;
  /** 단말기 결제가 아니거나 없으면 undefined */
  find(orderId: string, budget?: CallBudget): Promise<OnsitePaymentRecord | undefined>;
  /** 결과 모름이면 다음 조회를 지금으로 당긴다. 이미 끝났으면 바꾸지 않는다 */
  queryNow(paymentId: string, nowMs: number, budget?: CallBudget): Promise<void>;
}

/** 매표소 단말기 결제의 로그. 주문 ID와 결제사 코드만 싣는다. 던지지 않는다 */
export interface OnsitePaymentLog {
  /** 결제사가 단말기 요청을 받지 않았다(없는 단말기, 그만둔 결제). 원장은 남고 결과는 조회가 정한다 */
  rejected(e: { readonly orderId: string; readonly code: string }): void;
}

export interface PaymentStateReader {
  /**
   * 주문들의 결제 행과 마지막 수출 사건을 한 문장으로 읽는다(LATERAL, 쓰기 인스턴스, 일반 풀, 문장 시간 한도 min(400ms [가정], 연결을 받은 뒤 budget에 남은 시간)). 없는 주문은 결과에 없다.
   * 결제사는 부르지 않는다(ADR-0140 결정 3).
   * @throws PaymentDeadlineError 연결을 받고 보니 남은 시간이 MIN_CALL_REMAINING_MS보다 모자람(읽지 않는다)
   */
  batchGet(orderIds: readonly string[], budget?: CallBudget): Promise<PaymentState[]>;
}

/** 결제사 선택 재료 읽기(BUILD_ORDER PRF-190) */
export interface PgSelectionReader {
  /**
   * 그 회차의 전환 행·플랫폼 전환 행·회차 지정 사본을 읽는다. 결제사는 부르지 않는다.
   * @throws PaymentDeadlineError 연결을 받고 보니 남은 시간이 MIN_CALL_REMAINING_MS보다 모자람(읽지 않는다)
   */
  read(eventId: string, budget?: CallBudget): Promise<PgSelectionState>;
}

/** 여러 회차의 결제사 선택 재료 읽기(GetNewPaymentPause, BUILD_ORDER PRF-201 코드 리뷰). 파드 캐시를 거치지 않는다 */
export interface PgSelectionBatchReader {
  /**
   * 회차 목록의 지정 사본·회차 전환 행과 플랫폼 전환 행 하나를 한 문장으로 읽어 회차마다 돌려준다. 행이 없는 회차도 키는 있다. 결제사는 부르지 않는다.
   * @throws PaymentDeadlineError 연결을 받고 보니 남은 시간이 MIN_CALL_REMAINING_MS보다 모자람(읽지 않는다)
   */
  readMany(eventIds: readonly string[], budget?: CallBudget): Promise<ReadonlyMap<string, PgSelectionState>>;
}

/** 새 결제 일시 정지 행 읽기(BUILD_ORDER PRF-201) */
export interface EntryPauseReader {
  /**
   * 결제사별 정지 행(channel = 'ALL')을 읽는다. 결제사는 부르지 않는다.
   * @throws PaymentDeadlineError 연결을 받고 보니 남은 시간이 MIN_CALL_REMAINING_MS보다 모자람(읽지 않는다)
   */
  read(budget?: CallBudget): Promise<EntryPauses>;
}

/** 시험 재개로 받은 주문 읽기(BUILD_ORDER PRF-201). 쓰기는 PRF-202다 */
export interface EntryTrialReader {
  /** 그 결제사의 이번 시험 재개로 이미 받은 주문인가(admitted_at >= 정지 행의 trial_started_at. 앞 시험 재개의 행이나 시작 시각이 빈 행은 아니다, BUILD_ORDER PRF-201 코드 리뷰) */
  isAdmitted(orderId: string, pg: PgName, budget?: CallBudget): Promise<boolean>;
}

/** 시험 재개에서 받은 주문 쓰기(BUILD_ORDER PRF-202) */
export interface EntryTrialStore extends EntryTrialReader {
  /**
   * 받은 주문을 적는다. 앞 시험의 행(admitted_at < 지금 정지 행의 trial_started_at)이 남아 있으면 이번 시험의 값으로 덮어쓴다. 이미 이번 시험의 행이면 그대로 둔다.
   * @throws PaymentDeadlineError·저장소 오류(부르는 쪽이 받지 않는다)
   */
  admit(orderId: string, pg: PgName, nowMs: number, budget?: CallBudget): Promise<void>;
}

/** 첫 승인 호출의 결과 쓰기(BUILD_ORDER PRF-202) */
export interface EntryTrialResults {
  /** `first_call_at IS NULL` 조건으로 첫 승인 호출을 시작한 시각을 쓴다(호출을 늦추지 않게 짧은 문장 한도). 이번에 썼으면 참이다 */
  recordFirstCall(orderId: string, atMs: number): Promise<boolean>;
  /** `first_result IS NULL` 조건으로 쓴다. 이번에 썼으면 참이다(시험 행이 없거나 이미 있으면 거짓) */
  recordFirstResult(orderId: string, result: { readonly firstResult: EntryTrialFirstResult; readonly atMs: number; readonly callMs: number }): Promise<boolean>;
}

/** 판정자·해제가 쓰는 저장소(BUILD_ORDER PRF-202). 캐시를 거치지 않는다 */
export interface EntryPauseStore {
  /** channel = 'ALL' 행. 없으면 undefined(열림) */
  readRecord(pg: PgName): Promise<EntryPauseRecord | undefined>;
  /** 앞 행이 없으면 판 번호 1의 INSERT(겨루면 거짓), 있으면 읽은 판 번호 조건의 UPDATE(판 번호 + 1). 썼으면 참이다 */
  write(previous: EntryPauseRecord | undefined, next: EntryPauseWrite): Promise<boolean>;
  /** 이번 시험에서 첫 승인 호출을 시작한 행(first_call_at >= 시험 시작)을 시작 순으로 limit개 읽는다. 결과가 없는 행도 읽는다 */
  readTrialResults(pg: PgName, trialStartedAtMs: number, limit: number): Promise<EntryTrialRow[]>;
  /** 그 결제사의 때가 된, 임대되지 않은 승인 명령 수(cap에서 멈춘다) */
  countWaitingConfirms(pg: PgName, nowMs: number, cap: number): Promise<number>;
}

/** 클러스터 Prometheus 입력(BUILD_ORDER PRF-202) */
export interface EntryPauseClusterInputs {
  /** 값이 없으면(실패·빈 결과) undefined다. 던지지 않는다. p99WindowMs가 없으면 p99를 묻지 않는다 */
  read(pg: PgName, o: { readonly p99WindowMs?: number }): Promise<ClusterPauseReading | undefined>;
}

/** 판정자를 돌려도 되는가(LeaseElector) */
export interface EntryPauseLeadership {
  isLeader(): boolean;
}

/** payment_entry_pause_judge_errors_total{what}의 값 */
export type EntryPauseJudgeErrorWhat = 'read' | 'write' | 'channel' | 'trial';

/** 판정자 지표. 던지지 않는다 */
export interface EntryPauseJudgeSignals {
  /** payment_pg_probe_total{pg, outcome} */
  probe(pg: PgName, outcome: EntryPauseProbeOutcome): void;
  /** payment_entry_pause_write_conflicts_total{pg} */
  writeConflict(pg: PgName): void;
  /** payment_entry_pause_judge_errors_total{what} */
  judgeError(what: EntryPauseJudgeErrorWhat): void;
}

/** payment_entry_trial_total{outcome}의 값 */
export type EntryTrialOutcome = 'admitted' | 'rejected' | 'success' | 'failure';

/** 시험 재개 지표. 던지지 않는다 */
export interface EntryTrialSignals {
  /** payment_entry_trial_total{pg, outcome} */
  trial(pg: PgName, outcome: EntryTrialOutcome): void;
  /** payment_entry_trial_write_failed_total{step} */
  trialWriteFailed(step: 'admit' | 'call' | 'result'): void;
}

/** 판정자·해제 로그(결제사·단계·행위자·오류 코드만 싣는다. 해제 사유 글과 확인 호출 응답은 싣지 않는다). 던지지 않는다 */
export interface EntryPauseJudgeLog {
  /** 단계가 바뀌었다(kind payment-entry-pause-transition) */
  transition(e: { readonly pg: PgName; readonly from: EntryPauseStage; readonly to: EntryPauseStage; readonly reason: EntryPauseReason; readonly actor: string }): void;
  /** 확인 호출의 고정 번호에 결제가 있다고 답했다(kind payment-entry-pause-probe-found) */
  probeFound(e: { readonly pg: PgName }): void;
  /** 판정 틱의 읽기·쓰기가 실패했다(kind payment-entry-pause-judge-error) */
  judgeError(e: { readonly what: EntryPauseJudgeErrorWhat; readonly pg: PgName; readonly err: unknown }): void;
  /** commander가 풀었다(kind payment-entry-pause-released) */
  released(e: { readonly pg: PgName; readonly actor: string }): void;
}

/** 정지 행 읽기 지표. 던지지 않는다 */
export interface EntryPauseReadSignals {
  /** 읽기가 실패했다(마지막 값을 썼는지와 상관없이 한 번) */
  entryPauseReadFailed(): void;
}

/** 전환 쓰기(제어 수신 OPS-310과 재생 시험 PRF-210이 쓴다, BUILD_ORDER PRF-190) */
export interface PgSwitchStore {
  /** 판 번호가 지금보다 클 때만 쓴다. 썼으면 참, 옛 판이면 거짓이다 */
  applySwitch(row: PgSwitchRow): Promise<boolean>;
}

/** payment_checkout_prepared_total의 outcome */
export type PrepareCheckoutOutcome = 'ok' | 'switched' | 'invalid' | 'pg_unavailable' | 'method_unsupported' | 'new_payment_paused' | 'error';

/** 결제창 준비 지표. 던지지 않는다 */
export interface PrepareCheckoutSignals {
  prepared(pg: PgName | 'none', outcome: PrepareCheckoutOutcome): void;
}

/** 결제창 준비 로그. 던지지 않는다 */
export interface PrepareCheckoutLog {
  /** 고른 결제사를 쓸 수 없다(SEV2, kind payment-pg-unavailable). 결제사·까닭마다 1분 [가정]에 한 번 불린다 */
  pgUnavailable(e: { readonly pg: PgName; readonly reason: Exclude<PgUnavailableReason, 'METHOD_UNSUPPORTED'>; readonly eventId: string | null }): void;
  /** 고른 결제사가 그 수단을 받지 않는다(결제사 장애가 아니라 경고 한 줄, kind payment-pg-method-unsupported). 결제사·수단마다 1분 [가정]에 한 번 불린다(BUILD_ORDER PRF-190 코드 리뷰) */
  methodUnsupported(e: { readonly pg: PgName; readonly payMethod: PayMethod; readonly eventId: string | null }): void;
}

/** GetPayment의 저장소(BUILD_ORDER HOT-151) */
export interface PaymentDetailReader {
  /**
   * 결제 ID나 주문 ID로 한 행을 읽는다(쓰기 인스턴스, 일반 풀, 문장 시간 한도 min(400ms [가정], 연결을 받은 뒤 budget에 남은 시간)). 없으면 undefined. 결제사는 부르지 않는다.
   * @throws PaymentDeadlineError 연결을 받고 보니 남은 시간이 MIN_CALL_REMAINING_MS보다 모자람(읽지 않는다)
   */
  getDetail(key: GetPaymentKey, budget?: CallBudget): Promise<PaymentDetailRow | undefined>;
}

/** payment_get_requests_total의 outcome */
export type GetPaymentOutcome = 'ok' | 'not_found' | 'invalid' | 'error';

/** GetPayment 지표. 던지지 않는다 */
export interface PaymentGetSignals {
  getPayment(outcome: GetPaymentOutcome): void;
}

/** 입금 대기 쓰기의 로그(주문 ID와 닫힌 까닭만 싣는다. 계좌번호·secret은 싣지 않는다). 던지지 않는다 */
export interface PaymentDepositLog {
  /** 입금 대기 답에 발급 정보나 기한이 없다(SEV2, kind payment-deposit-info-missing) */
  infoMissing(e: { readonly orderId: string }): void;
  /** 계좌번호를 저장하지 못했다(SEV2, kind payment-virtual-account-unsaved) */
  accountUnsaved(e: { readonly orderId: string; readonly reason: VirtualAccountFieldReason }): void;
  /** 저장한 계좌번호를 열지 못했다(SEV2, kind payment-virtual-account-unopened) */
  accountUnopened(e: { readonly orderId: string; readonly reason: VirtualAccountFieldReason }): void;
}

/** 입금 대기 쓰기의 지표. 던지지 않는다 */
export interface PaymentDepositSignals {
  /** payment_virtual_account_field_failures_total{op, reason}를 1 올린다 */
  fieldFailure(op: 'seal' | 'open', reason: VirtualAccountFieldReason): void;
  /** payment_deposit_cancel_total{outcome}를 1 올린다(BUILD_ORDER HOT-152) */
  cancel?(outcome: DepositCancelOutcome): void;
  /** 결제사가 준 입금 기한이 입장 시작 24시간 전을 넘어 잘랐다. payment_deposit_due_capped_total을 1 올린다(BUILD_ORDER PRF-190 코드 리뷰) */
  dueCapped?(): void;
}

/** 승인 명령 접수의 로그(주문 ID만 싣는다. 결제 키·토큰·금액은 싣지 않는다). 던지지 않는다 */
export interface PaymentCommandLog {
  /** 이미 있는 결제와 다른 명령을 거절했다(SEV2, kind payment-confirm-mismatch) */
  mismatch(e: { readonly orderId: string }): void;
}

/** payment_confirm_commands_total의 outcome */
export type ConfirmCommandOutcome = 'accepted' | 'replayed' | 'mismatch' | 'invalid' | 'error';
/** payment_batch_get_requests_total의 outcome */
export type BatchGetOutcome = 'ok' | 'invalid' | 'error';

/** 지표. 던지지 않는다 */
export interface PaymentCommandSignals {
  confirmCommand(outcome: ConfirmCommandOutcome): void;
  batchGet(outcome: BatchGetOutcome): void;
}

// ---- 승인 실행기(BUILD_ORDER PRF-181, docs/features/payment.md §2 '승인 실행기의 첫 구현') ----

/** markSent 결과: MARKED 표시를 썼다, ALREADY 이미 있었다(그대로 다시 보낸다), LEASE_LOST 임대를 잃었다(부르지 않는다), STALE 원장이 ACCEPTED가 아니다(부르지 않는다) */
export type MarkConfirmSentResult = 'MARKED' | 'ALREADY' | 'LEASE_LOST' | 'STALE';

/** finish 결과: APPLIED 원장·사건·Outbox·명령 행 지움을 커밋했다, STALE 원장이 ACCEPTED가 아니라 명령 행만 지웠다 */
export type FinishConfirmResult = 'APPLIED' | 'STALE';

/**
 * 승인 명령 저장소(모든 쓰기는 READ COMMITTED, 문장 시간 한도 CONFIRM_RUNNER_STATEMENT_TIMEOUT_MS).
 * 잠금 차례는 payment 행 → payment_confirm_job 행이다(잡기는 명령 행만 잠근다).
 */
export interface PaymentConfirmJobs {
  /**
   * 짧은 트랜잭션 하나에서 그 결제사의 `next_attempt_at <= 지금 AND (lease_until IS NULL OR lease_until < 지금)`인 행을 `payment_confirm_job_claim_idx`로 `FOR UPDATE SKIP LOCKED`(결제 표는 조인하지 않는다)로 limit개 골라
   * lease_owner = owner, lease_until = 지금 + leaseMs를 쓰고 커밋한다(attempts는 올리지 않는다). 고른 차례(next_attempt_at, 같으면 payment_id)로 돌려준다.
   * hadPreviousOwner는 쓰기 전의 lease_owner가 차 있었는가다.
   * @throws RangeError limit·leaseMs가 1 이상의 정수가 아님, owner가 빈 글
   */
  claimDue(pg: PgName, limit: number, owner: string, leaseMs: number): Promise<ConfirmJob[]>;

  /**
   * 승인 기한이 지난 행만 limit개 잡는다(벌크헤드·토큰과 상관없이 부르지 않고 끝내는 길, BUILD_ORDER PRF-183 코드 리뷰). 조건은 claimDue에 `payment.authenticated_at <= 지금 − deadlineMs`를 더한 것이고 명령 행만 잠근다.
   * 표 앞쪽 CONFIRM_EXPIRED_SCAN행만 원장과 대조한다.
   * @throws RangeError limit·leaseMs·deadlineMs가 1 이상의 정수가 아님, owner가 빈 글
   */
  claimExpired(pg: PgName, limit: number, owner: string, leaseMs: number, deadlineMs: number): Promise<ConfirmJob[]>;

  /** 그 채널에 지금 잡을 수 있는 행이 있는가(여유가 0인 틱에서 상한에 막혔는지 가린다) */
  hasDue(pg: PgName): Promise<boolean>;

  /** 원장 행과 CONFIRM_SENT 표시 유무를 한 문장으로 읽는다. 행이 없으면 undefined */
  read(paymentId: string): Promise<ConfirmTarget | undefined>;

  /**
   * 승인 호출 앞의 표시이자 임대 확인(명세 `send`). 처음이든 재전송이든 부르기 전에 한 번 부른다. 한 트랜잭션: payment 행 FOR UPDATE → status가 ACCEPTED가 아니면 STALE → 명령 행을 자기 임대 조건(lease_owner·lease_until)으로 FOR UPDATE, 없으면 LEASE_LOST
   * → CONFIRM_SENT가 있으면 ALREADY → 없으면 payment_event에 다음 순번(max(seq) + 1), 종류 CONFIRM_SENT, exported false, event_key = paymentEventKey를 쓰고 MARKED.
   * MARKED를 돌려줄 때 이미 커밋되어 있다(결제사 호출은 그 뒤에 한다).
   */
  markSent(job: ConfirmJob): Promise<MarkConfirmSentResult>;

  /**
   * 답 반영(명세 `respond`·`timeout`·`restart`·`expireCommand`). 한 트랜잭션: payment 행 FOR UPDATE → status가 ACCEPTED가 아니면 명령 행만 지우고 STALE
   * → 다음 순번(max(seq) + 1)으로 payment_event(type = finish.status, exported true, event_key, occurred_at)
   * → payment(status, status_changed_at = 지금. APPROVED는 approved_at, FAILED는 failure_category. APPROVED·FAILED·AWAITING_DEPOSIT이면 pg_confirm_token을 지운다, UNKNOWN은 남긴다)
   * → 명령 행 지우기 → Outbox `trade.payments`(키 = 회차 ID, 값 = buildPaymentEvent, 트랜잭션의 마지막 문장).
   * 임대를 조건으로 보지 않는다(늦은 답도 원장이 ACCEPTED이면 쓴다. 겹침은 payment 행 잠금이 가른다).
   * @param target read가 돌려준 값. 사건의 칸을 채운다
   */
  finish(target: ConfirmTarget, finish: ConfirmFinish): Promise<FinishConfirmResult>;

  /**
   * 명령 행을 자기 임대 조건으로 미룬다: next_attempt_at = nextAtMs, lease_owner·lease_until 비움. 임대를 잃었으면 false.
   * countRetry가 참이면(결제사 답이 처리 중·한도 초과) attempts를 1 올린다. 어댑터 없음·서킷으로 미룰 때는 거짓이다.
   * queued가 참이면(서킷이 열려 미룸, BUILD_ORDER PRF-200) queued_at을 처음 한 번 지금으로 적는다.
   * clearSent가 참이면 같은 트랜잭션에서 CONFIRM_SENT 표시를 지운다(이번에 쓴 표시 뒤 서킷이 끊어 부르지 않았을 때, 코드 리뷰)
   */
  reschedule(job: ConfirmJob, nextAtMs: number, o: { readonly countRetry: boolean; readonly queued?: boolean; readonly clearSent?: boolean }): Promise<boolean>;

  /** 자기 임대 조건으로 명령 행을 지운다(원장이 ACCEPTED가 아닐 때). 임대를 잃었으면 false */
  dropJob(job: ConfirmJob): Promise<boolean>;

  /** 임대만 놓는다(lease_owner·lease_until 비움, 자기 임대 조건). 임대를 잃었으면 false */
  release(job: ConfirmJob): Promise<boolean>;

  /**
   * 임대 **시간만** 지금으로 당긴다(lease_owner는 남긴다). 결과를 원장에 못 쓴 채 두 번 다시 시도해도 실패했을 때,
   * 다음 실행기가 75초 임대가 끝나기를 기다리지 않고 바로 잡게 한다(BAT-031). 소유자를 남기므로 다음 실행기는
   * 앞 소유자가 있던 잔해로 보고 결제사를 다시 부르지 않고 단독 조회로 결과를 맞춘다(confirmGateOf의 UNKNOWN_RESTART).
   * 자기 임대 조건. 임대를 잃었으면 false
   */
  releaseLease(job: ConfirmJob): Promise<boolean>;
}

/** 승인의 경로(BUILD_ORDER PRF-200): direct 재시도 큐를 거치지 않음, retry_queue 여유 부족으로 미뤄진 적이 있음 */
export type ConfirmPath = 'direct' | 'retry_queue';

/** 결제 확정 소요(접수부터 승인 결과가 정해질 때까지, payment_confirm_resolution_seconds{pg, path}, docs/observability.md). 던지지 않는다 */
export interface PaymentResolutionSignals {
  resolutionSeconds(pg: PgName, path: ConfirmPath, seconds: number): void;
}

/** 라벨 키 pay가 없어 연결값을 비운 까닭(ADR-0428 결정 2): 설정 없음 NO_KEY, KMS에서 받지 못함 KMS_ERROR, KMS 한도 초과 THROTTLED */
export type PayLabelKeyMissing = 'NO_KEY' | 'KMS_ERROR' | 'THROTTLED';

/** 결제 수단 연결값의 invRef 계산(라벨 키 pay, BUILD_ORDER HOT-145·HOT-146). 값은 로그에 싣지 않는다. 던지지 않는다 */
export interface PaymentMethodRefs {
  /** invRef("pay", 값). 라벨 키가 없거나 수명이 지났으면 undefined */
  ref(value: string): string | undefined;
  /** ref가 undefined를 돌려준 바로 뒤에 부른다. 없으면 부르는 쪽이 NO_KEY로 센다 */
  missingReason?(): PayLabelKeyMissing;
}

/** 결제 수단 연결값 지표(inv_ref_missing_total{service, label, reason}). 던지지 않는다 */
export interface PaymentMethodRefSignals {
  /** 계산하지 못한 까닭을 1 올린다 */
  missing(reason: PaymentMethodRefMissingReason): void;
}

/** 결제사 어댑터 등록부. 이 단계는 시뮬레이터 하나다(토스 PRF-184, 포트원 HOT-140) */
export interface PaymentGateways {
  /** 그 결제사의 어댑터. 없으면 undefined(부르지 않고 미룬다) */
  of(pg: PgName): PaymentGatewayPort | undefined;
}

/** trade.payments 값의 바이트를 만든다(운영은 공용 Avro 인코더, adapters/payment-events.ts). 계약을 채우지 못하면 던진다 */
export interface PaymentEventCodec {
  encode(message: PaymentEventMessage): Uint8Array;
}

/** 실행기의 로그(주문 ID·결제사만 싣는다. 결제 키·토큰·금액은 싣지 않는다). 던지지 않는다 */
export interface PaymentConfirmLog {
  /** 승인 금액이 원장과 다르거나 답에 없다(SEV1, kind payment-confirm-amount-mismatch). 주문 ID와 금액 차이 여부만 싣는다 */
  amountMismatch(e: { readonly orderId: string }): void;
  /** 결제사 어댑터가 없다(파드당 1분에 경고 한 줄, 실행기가 조절한다) */
  noAdapter(e: { readonly pg: PgName }): void;
  /** 쓰기가 다시 해도 실패했다(행을 그대로 둔다, 임대가 끝나면 UNKNOWN으로 맞춰진다) */
  writeFailed(e: { readonly orderId: string; readonly stage: 'mark' | 'finish' | 'reschedule' | 'drop'; readonly code: string }): void;
  /** 답을 쓰려니 원장이 ACCEPTED가 아니었다(늦은 답, 경고 한 줄) */
  staleAnswer(e: { readonly orderId: string }): void;
  /** 실행기 안의 예상 못 한 오류(what = claim·read·call). 어댑터가 safeErrorCode만 싣는다 */
  runError(e: { readonly what: 'claim' | 'read' | 'call'; readonly orderId?: string; readonly err: unknown }): void;
  /** 결제사가 PG_ERROR로 거절했다(키 폐기·IP 변경 등을 찾는 단서, 채널당 1분에 한 줄, 실행기가 조절한다). 결제사와 결제사 코드만 싣고, 코드는 안전한 글자 모양일 때만 어댑터가 싣는다 */
  pgError(e: { readonly pg: PgName; readonly pgCode?: string }): void;
}

/**
 * 퍼널 단계 approved 셈(docs/observability.md §5 '처리량 급감 신호', OPS-140). 결제 행을 처음 승인으로 바꾼 커밋 뒤 회차마다 한 번 센다.
 * 승인 실행기와 결과 모름 해소가 같은 객체 하나를 나눠 쓴다(운영은 @peaket/platform FunnelStageSignals). 던지지 않는다
 */
export interface PaymentApprovedFunnel {
  count(eventId: string, stage: 'approved'): void;
}

/** 실행기 지표(docs/observability.md, BUILD_ORDER PRF-181). 던지지 않는다 */
export interface PaymentConfirmSignals {
  /** payment_confirm_total{pg, outcome}를 1 올린다 */
  outcome(pg: PgName, outcome: PaymentConfirmOutcome): void;
  /** payment_confirm_declined_total{pg, category}를 1 올린다(결제사가 거절로 답한 호출 수, BUILD_ORDER PRF-184) */
  declined(pg: PgName, category: FailureCategory): void;
  /** payment_confirm_seconds{pg}에 결제사 호출 시간을 더한다(던진 호출도 잰다) */
  callSeconds(pg: PgName, seconds: number): void;
  /** payment_confirm_in_flight를 지금 돌고 있는 승인 호출 수로 둔다 */
  inFlight(count: number): void;
  /** payment_confirm_write_failures_total을 1 올린다(쓰기가 다시 해도 실패했을 때) */
  writeFailure(): void;
}

// ---- UNKNOWN 해소(BUILD_ORDER PRF-182, docs/features/payment.md §2 'UNKNOWN 해소의 첫 구현') ----

/** resolve 결과: APPLIED 원장·사건·Outbox를 커밋했다, STALE 원장이 잡을 때의 상태(UNKNOWN·입금 대기)가 아니라 아무것도 쓰지 않았다 */
export type ResolveUnknownResult = 'APPLIED' | 'STALE';

export interface RescheduleQueryOptions {
  readonly refundAttempt?: boolean;
  readonly resetAttempts?: boolean;
  readonly cardDeclinedAtMs?: number;
}

/** 단독 조회 저장소(UNKNOWN과 입금 대기 행, BUILD_ORDER PRF-182·HOT-151. 모든 쓰기는 READ COMMITTED, 문장 시간 한도 CONFIRM_RUNNER_STATEMENT_TIMEOUT_MS) */
export interface PaymentUnknownQueries {
  /**
   * 짧은 트랜잭션 하나에서 그 결제사의 `(status IN ('UNKNOWN', 'AWAITING_DEPOSIT') OR (status IN ('FAILED', 'APPROVED') AND next_query_at IS NOT NULL)) AND next_query_at <= 지금`인 행을 `FOR UPDATE SKIP LOCKED`로 limit개 고르고(next_query_at 차례. FAILED 행은 늦은 입금 확인 한 번이다),
   * 행마다 next_query_at = 지금 + unknownQueryClaimHoldMs(query_attempts + 1), query_attempts + 1, query_touched_at = 지금을 쓴 뒤 커밋한다. 고른 차례로 돌려준다.
   * @throws RangeError limit이 1 이상의 정수가 아님
   */
  claimDueQueries(pg: PgName, limit: number): Promise<UnknownQueryJob[]>;

  /** 그 채널에 지금 조회할 행이 있는가(토큰이 없는 틱에서 상한에 막혔는지 가린다) */
  hasDueQueries(pg: PgName): Promise<boolean>;

  /**
   * 답을 본 뒤 그대로 둘 때의 다음 조회 시각을 쓴다. 조건은 `status = 잡을 때의 상태 AND next_query_at = 이 잡기가 쓴 값`이다(늦은 답이 다른 파드의 잡기를 덮어쓰지 않는다). 썼으면 true.
   * refundAttempt가 참이면 잡을 때 올린 query_attempts를 1 되돌린다(토큰이 없어 부르지 않은 행의 간격이 늘지 않게, BUILD_ORDER PRF-183).
   * resetAttempts가 참이면 query_attempts를 0으로 둔다(입금 대기가 그대로라는 답, BUILD_ORDER HOT-151).
   * cardDeclinedAtMs가 있으면 매표소 단말기가 카드를 거절한 시각으로 함께 적는다(ADR-0648).
   */
  rescheduleQuery(job: UnknownQueryJob, nextAtMs: number, o?: RescheduleQueryOptions): Promise<boolean>;

  /** `status = 잡을 때의 상태 AND anomaly_logged_at IS NULL` 조건으로 anomaly_logged_at = 지금을 쓴다. 이번에 썼으면 true(그때만 SEV1 로그를 낸다) */
  markAnomalyLogged(job: UnknownQueryJob): Promise<boolean>;

  /** 입금 오류 확인이 1시간 [가정]을 넘겼다: `status = 'APPROVED' AND overdue_at IS NULL` 조건으로 overdue_at = 지금을 쓴다. 이번에 썼으면 true(그때만 SEV1 로그를 낸다, BUILD_ORDER HOT-152 코드 리뷰) */
  markReversalOverdue(job: UnknownQueryJob): Promise<boolean>;

  /** 입금 오류 확인을 끝낸다: `status = 'APPROVED' AND next_query_at = 이 잡기가 쓴 값` 조건으로 next_query_at·deposit_notified_at을 비운다. 이번에 썼으면 true(BUILD_ORDER HOT-152) */
  finishReversalCheck(job: UnknownQueryJob): Promise<boolean>;

  /**
   * 입금 오류 되돌림 한 트랜잭션: payment 행 FOR UPDATE → 'APPROVED'가 아니면 STALE → 다음 순번으로 DEPOSIT_REVERSED 수출 사건 → 원장 AWAITING_DEPOSIT(approved_at 비움, 가상계좌 칸, next_query_at = 새 기한 + 10분) → Outbox `trade.payments`(마지막 문장, BUILD_ORDER HOT-152).
   */
  reverseDeposit(job: UnknownQueryJob, finish: Extract<ConfirmFinish, { status: 'AWAITING_DEPOSIT' }>): Promise<ResolveUnknownResult>;

  /**
   * 입금을 되돌렸는데 입장이 2시간 [가정] 안이라 다시 입금할 수 없다(BUILD_ORDER PRF-190 코드 리뷰). 한 트랜잭션: payment 행 FOR UPDATE → 'APPROVED'가 아니면 STALE → DEPOSIT_REVERSED 사건(T21) → 다음 순번으로 FAILED 사건(T17) → 원장 FAILED(가상계좌 칸·next_query_at 비움) → Outbox `trade.payments` 두 행을 그 차례로(마지막 문장).
   */
  closeReversedDeposit(job: UnknownQueryJob, reversed: Extract<ConfirmFinish, { status: 'AWAITING_DEPOSIT' }>, failed: Extract<ConfirmFinish, { status: 'FAILED' }>): Promise<ResolveUnknownResult>;

  /** 늦은 입금 확인을 끝낸다: `status = 'FAILED' AND next_query_at = 이 잡기가 쓴 값` 조건으로 next_query_at을 비운다. 이번에 썼으면 true(그때만 SEV1 로그를 낸다, 원장의 다른 칸은 바꾸지 않는다) */
  finishLateDepositCheck(job: UnknownQueryJob): Promise<boolean>;

  /**
   * 잡기와 별개의 1시간 표시. 한 문장으로 `status = 'UNKNOWN' AND status_changed_at < 지금 − 1시간 AND overdue_at IS NULL`인 행을 `FOR UPDATE SKIP LOCKED`로 limit개까지 골라 overdue_at = 지금을 쓴다.
   * @returns 이번에 표시한 행의 주문 ID(행마다 로그·지표를 낸다)
   * @throws RangeError limit이 1 이상의 정수가 아님
   */
  markOverdueBatch(limit: number): Promise<string[]>;

  /**
   * 승인 중(ACCEPTED)인 채 1시간 [가정]이 지난 결제의 표시(소유자 결정 D25-8 라4). 승인 기한은 인증 + 10분이라 이만큼 남아 있으면 실행기가 끝내지 못한 것이다.
   * markOverdueBatch와 같은 방법으로 overdue_at을 한 번만 쓴다. 결과 모름으로 넘어가면 비워, 그 뒤 1시간 표시가 다시 선다
   * @returns 이번에 표시한 행의 주문 ID
   */
  markStuckApprovals?(limit: number): Promise<string[]>;
  /** 자동 취소를 보낸 지 10분 [가정]이 지나도 결과 모름인 결제에 mismatch_cancel_alerted_at을 한 번만 쓴다(ADR-0565). 돌려주는 값은 이번에 쓴 주문 ID다 */
  markUnconfirmedMismatchCancels?(limit: number): Promise<string[]>;

  /**
   * 답 반영(명세 `query`). 한 트랜잭션: payment 행 FOR UPDATE → status가 잡을 때의 상태가 아니면 STALE
   * → 다음 순번으로 결과 사건(exported true), UNKNOWN을 떠날 때만 그다음 순번으로 RESOLVED 사건(exported true. 입금 대기의 T16·T17은 내지 않는다)
   * → payment(status, status_changed_at = 지금, APPROVED는 approved_at, FAILED는 failure_category, pg_confirm_token 지움, next_query_at 비움. 입금 대기를 쓰면 가상계좌 칸과 입금 기한 + 10분의 next_query_at, 그 밖은 가상계좌 칸을 지운다)
   * → Outbox `trade.payments`(키 = 회차 ID, 결과 사건, RESOLVED 차례, 트랜잭션의 마지막 문장).
   */
  resolve(job: UnknownQueryJob, finish: ResolvedFinish): Promise<ResolveUnknownResult>;
}

/** 금액이 다른 결제의 자동 취소가 쓰는 포트(ADR-0565). 없으면 자동으로 취소하지 않고 사람이 본다 */
export interface PaymentMismatchCancels {
  /**
   * 한 트랜잭션: 멈춤 행을 잠그고 읽는다 → 최근 한 시간 상한을 센다(넘으면 멈춤을 쓴다) → `status = 'UNKNOWN' AND amount_mismatch_cancel_at IS NULL`일 때 지금을 쓴다.
   * 멈춤 행을 잠그므로 파드가 여럿이어도 상한을 함께 넘지 못한다. 멈춤 행이 없으면 멈춘 것으로 본다
   */
  claim(job: UnknownQueryJob): Promise<MismatchCancelClaim>;
  /** 멈춰 있는가. 멈췄으면 두 번째 조회도 부르지 않는다(결제사 호출을 아낀다). 잠그지 않으므로 마지막 판정은 claim이 한다 */
  stopped(): Promise<boolean>;
  /** 결제사가 처리하지 않은 것이 분명할 때(429)만 표시를 지운다. 다음 조회가 처음부터 다시 확인하고 같은 멱등키로 보낸다 */
  release(job: UnknownQueryJob, atMs: number): Promise<void>;
}

/** 자동 취소의 로그와 지표. 주문 ID만 싣고 결제 키는 싣지 않는다. 금액은 지표의 합에만 쓴다. 던지지 않는다 */
export type MismatchCancelReport = (e: { readonly event: MismatchCancelEvent; readonly orderId: string; readonly amount?: number }) => void;

/** UNKNOWN 해소의 로그(주문 ID·결제사·오류 코드만 싣는다. 결제 키·토큰·금액은 싣지 않는다). 던지지 않는다 */
export interface PaymentUnknownLog {
  /** 승인 중인 채 1시간이 지났다(SEV2, kind payment-approval-stuck). 주문 ID만 싣고 결제마다 한 번이다 */
  approvalStuck?(e: { readonly orderId: string }): void;
  /** 조회 답의 금액이 원장과 다르다(SEV1, kind payment-unknown-amount-mismatch). 결제마다 한 번이다 */
  amountMismatch(e: { readonly orderId: string }): void;
  /** 조회 답의 주문 ID가 원장과 다르다(SEV1, kind payment-unknown-order-mismatch). 결제마다 한 번이다 */
  orderMismatch(e: { readonly orderId: string }): void;
  /** 승인을 기록한 적 없는 결제를 결제사가 취소했다(SEV1, kind payment-unknown-cancelled-at-pg, csCase PAYMENT_UNKNOWN). 주문 ID만 싣고 결제마다 한 번이다 */
  cancelledAtPg(e: { readonly orderId: string }): void;
  /** FAILED로 끝난 결제에 입금이 확인됐다(SEV1, kind payment-late-deposit, csCase PAYMENT_LATE_DEPOSIT). 주문 ID만 싣고 결제마다 한 번이다 */
  lateDeposit(e: { readonly orderId: string }): void;
  /** UNKNOWN이 1시간 [가정] 넘었다(SEV2, kind payment-unknown-overdue, csCase PAYMENT_UNKNOWN). 주문 ID만 싣는다 */
  overdue(e: { readonly orderId: string }): void;
  /** 결제사 어댑터가 없다(파드당 1분에 경고 한 줄, 실행기가 조절한다) */
  noAdapter(e: { readonly pg: PgName }): void;
  /** 답 반영 쓰기가 실패했다(밀어 둔 간격 뒤 다시 조회한다) */
  writeFailed(e: { readonly orderId: string; readonly code: string }): void;
  /** 답을 쓰려니 원장이 UNKNOWN이 아니었다(경고 한 줄) */
  staleAnswer(e: { readonly orderId: string }): void;
  /** 결제사 입금 오류를 확인해 입금 대기로 되돌렸다(kind payment-deposit-reversed, 주문 ID만, BUILD_ORDER HOT-152) */
  depositReversed(e: { readonly orderId: string }): void;
  /** 통보 뒤 10분 [가정]이 지나도 결제사가 입금 완료라고 답했다(지연된 통보로 끝낸다. kind payment-deposit-reversal-unconfirmed, 주문 ID만) */
  reversalUnconfirmed(e: { readonly orderId: string }): void;
  /** 통보 뒤 1시간 [가정]이 지나도 조회로 되돌림을 확인하지 못했다(SEV1, kind payment-deposit-reversal-overdue, 주문 ID만, BUILD_ORDER HOT-152 코드 리뷰) */
  reversalOverdue(e: { readonly orderId: string }): void;
  /** 입금을 되돌렸는데 입장이 2시간 [가정] 안이라 재입금 없이 실패로 끝냈다(SEV2, kind payment-deposit-reversal-no-time, csCase PAYMENT_DEPOSIT_REVERSED, 주문 ID만, BUILD_ORDER PRF-190 코드 리뷰) */
  reversalNoTime(e: { readonly orderId: string }): void;
  /** 실행기 안의 예상 못 한 오류(what = claim·gateway·call·anomaly·reschedule·overdue). 어댑터가 safeErrorCode만 싣는다 */
  runError(e: { readonly what: 'claim' | 'gateway' | 'call' | 'anomaly' | 'reschedule' | 'overdue'; readonly orderId?: string; readonly err: unknown }): void;
}

/** UNKNOWN 해소 지표(docs/observability.md, BUILD_ORDER PRF-182). 던지지 않는다 */
export interface PaymentUnknownSignals {
  /** payment_unknown_query_total{pg, outcome}를 1 올린다 */
  outcome(pg: PgName, outcome: PaymentUnknownQueryOutcome): void;
  /** payment_unknown_overdue_total을 1 올린다 */
  overdue(): void;
  /** payment_unknown_in_flight를 지금 돌고 있는 조회 수로 둔다 */
  inFlight(count: number): void;
  /** payment_unknown_write_failures_total을 1 올린다 */
  writeFailure(): void;
}

// ---- 일일 대사(BUILD_ORDER HOT-153, docs/features/payment.md §8 '대사의 첫 구현') ----

/** 대사 실행 표 한 행(시작·이어 하기) */
export interface ReconRun {
  readonly id: string;
  readonly pg: PgName;
  /** 대상 날짜(KST) */
  readonly date: string;
  /** 이 실행의 세대. 시작(beginRun)마다 1 오르고 쓰기·작업 표 읽기의 조건이다(BUILD_ORDER HOT-153 코드 리뷰 H1) */
  readonly generation: number;
  readonly stage: ReconStage;
  readonly pgCursor?: string;
  readonly compareAfter?: string;
  readonly ledgerAfter?: { readonly atMs: number; readonly id: string };
  readonly listedCount: number;
  readonly matchedCount: number;
  readonly mismatchCount: number;
}

/** 맞추기 묶음 한 줄 */
export interface ReconCompareRow extends ReconSeen {
  readonly ledger?: ReconLedger;
}

/** 원장 쪽 묶음 한 줄 */
export interface ReconLedgerRow extends ReconLedger {
  readonly approvedAtMs: number;
  /** 작업 표에 결제사 기록이 있다(불일치가 아니다). 승인 행을 먼저 잘라 읽으므로 묶음에 함께 온다(BUILD_ORDER HOT-153 코드 리뷰 M12) */
  readonly seen?: boolean;
}

/** reconciliation_diff 한 행의 입력 */
export interface ReconDiffInput {
  readonly pg: PgName;
  readonly orderRef: string;
  readonly paymentRef: string;
  readonly kind: ReconDiffKind;
  readonly state: ReconDiffState;
  readonly ledgerStatus?: PaymentLedgerStatus;
  readonly pgStatus?: QueryStatus;
  readonly ledgerAmount?: number;
  readonly pgAmount?: number;
}

/**
 * 대사 저장소(모든 문장이 READ COMMITTED 트랜잭션이고 문장 시간 한도 CONFIRM_RUNNER_STATEMENT_TIMEOUT_MS, BUILD_ORDER HOT-153 코드 리뷰 M12).
 * 실행의 쓰기는 세대를 조건으로 한다(H1): 세대가 다르면 ReconRunLostError를 던지고, 작업 표 읽기는 빈 답이다(지운 작업 표로 판단하지 않게).
 */
export interface PaymentReconciliationStore {
  /** 되돌아보는 기간 안의 실행 행을 읽는다(DONE 포함) */
  pendingDates(pg: PgName, fromDate: string): Promise<ReconRunRef[]>;
  /** fromDate 앞의 날짜 가운데 DONE이 아닌 날과 행이 없는 날(그 결제사의 첫 실행 뒤)을 오래된 차례로 31개까지 돌려준다(H4) */
  overdueDates(pg: PgName, fromDate: string): Promise<string[]>;
  /**
   * 그 날짜의 실행을 시작하거나 이어 간다(`status <> 'DONE'`이면 RUNNING으로 되돌리고 소유자를 쓰고 세대를 1 올린다). 이미 DONE이면 undefined.
   * @returns 저장된 단계·커서와 새 세대
   */
  beginRun(pg: PgName, date: string, nowMs: number, owner: string): Promise<ReconRun | undefined>;
  /**
   * 받기 묶음 한 트랜잭션: 세대 조건으로 커서·건수 쓰기(nextCursor가 없으면 단계 COMPARING, mismatched는 못 읽는 줄 수) → 작업 표 쓰기(결제 참조마다 대상 날짜 안의 줄을 앞세우고 같은 쪽이면 더 늦은 거래를 남긴다, M9).
   * @throws ReconRunLostError 세대가 다르다(아무것도 쓰지 않는다)
   */
  saveListedPage(run: ReconRun, items: readonly ReconSeenInput[], nextCursor: string | undefined, listed: number, mismatched?: number): Promise<void>;
  /** 맞추기 묶음을 읽는다(결제 참조 차례, 대상 날짜 범위 안의 거래만). 결제 참조가 같은 원장은 결제사가 같은 행을 먼저 고른다. 세대가 다르면 빈 답이다 */
  readCompareBatch(run: ReconRun, limit: number): Promise<ReconCompareRow[]>;
  /**
   * 그 결제의 누적 취소액과 진행 중인 취소(REQUESTED·CANCEL_PENDING)가 있는지를 한 문장으로 읽는다(ADR-0474 결정 10). 없으면 undefined.
   * 선택 메서드다(옛 시험 대역은 없으면 취소의 남은 금액을 견주지 않는다)
   */
  cancelState?(paymentId: string): Promise<{ readonly cancelledAmount: number; readonly inProgress: boolean } | undefined>;
  /**
   * 그 결제사의 결제 가운데 닫은 취소 시도와, beforeMs까지 만든 진행 중인 취소가 함께 있는 것을 거래 날짜와 상관없이 결제 ID 차례로 limit개 읽는다.
   * 세대가 다르면 빈 답이다. 선택 메서드다(옛 시험 대역은 없으면 보지 않는다)
   */
  readStaleCancels?(run: ReconRun, beforeMs: number, afterId: string | undefined, limit: number): Promise<ReconCanceledLedger[]>;
  /** 원장의 지금 상태를 읽는다(닫기가 STALE일 때 다시 본다, M7). 없으면 undefined */
  ledgerStatus(paymentId: string): Promise<PaymentLedgerStatus | undefined>;
  /** 불일치 기록 쓰기(UNIQUE 충돌은 건너뛴다). 이번에 쓴 행을 돌려준다(그 건만 SEV1을 낸다) */
  insertDiffs(run: ReconRun, diffs: readonly ReconDiffInput[]): Promise<ReconDiffInput[]>;
  /** next_query_at = 지금(UNKNOWN·AWAITING_DEPOSIT 행, 더 이른 시각은 건드리지 않는다). 쓴 행 수 */
  handOff(paymentIds: readonly string[], nowMs: number): Promise<number>;
  /** 닫은 전액 취소 건의 처리 상태를 CLOSED로 쓴다 */
  markClosed(pg: PgName, paymentRef: string, kind: ReconDiffKind): Promise<void>;
  /**
   * 맞추기 묶음 끝내기: 건수와 커서 쓰기(afterRef가 없으면 단계 LEDGER).
   * @throws ReconRunLostError 세대가 다르다
   */
  finishCompareBatch(run: ReconRun, afterRef: string | undefined, matched: number, mismatched: number): Promise<void>;
  /** 원장 쪽 묶음을 읽는다: 대상 날짜의 승인 행을 승인 시각·ID 차례로 limit개 잘라 읽고(M12) 행마다 작업 표에 있는지(seen)를 싣는다. 세대가 다르면 빈 답이다 */
  readLedgerBatch(run: ReconRun, limit: number): Promise<ReconLedgerRow[]>;
  /**
   * 원장 쪽 묶음 끝내기: 건수와 커서 쓰기(after가 없으면 단계 PULLING).
   * @throws ReconRunLostError 세대가 다르다
   */
  finishLedgerBatch(run: ReconRun, after: { readonly atMs: number; readonly id: string } | undefined, mismatched: number): Promise<void>;
  /** 그 결제사의 UNKNOWN 행 가운데 nowMs 앞에 건드리지 않은 행을 limit개까지 골라 다음 조회를 nowMs로 당긴다(§4.2 14번, M10. nowMs를 묶음마다 같은 값으로 주면 한 행을 두 번 당기지 않는다). 쓴 행 수 */
  pullUnknowns(pg: PgName, beforeMs: number, nowMs: number, limit: number): Promise<number>;
  /**
   * 실행을 끝낸다.
   * @throws ReconRunLostError 세대가 다르다
   */
  finishRun(run: ReconRun, status: Exclude<ReconRunStatus, 'RUNNING'>, nowMs: number): Promise<void>;
  /** 작업 표의 그 실행 행을 나눠 지운다 */
  clearSeen(run: ReconRun): Promise<number>;
}

/** 작업 표 reconciliation_seen의 입력(받기 단계) */
export interface ReconSeenInput {
  readonly paymentRef: string;
  readonly orderRef: string;
  readonly pgStatus: QueryStatus;
  readonly amount: number;
  readonly atMs: number;
}

/** 대사 로그(주문 ID·결제사·종류만 싣는다. 금액·결제 키는 싣지 않는다). 던지지 않는다 */
export interface PaymentReconciliationLog {
  /** 불일치(SEV1, 건마다 한 줄, kind payment-reconciliation-mismatch). csCase는 늦은 입금에만 있다 */
  mismatch(e: { readonly pg: PgName; readonly diffKind: ReconDiffKind; readonly orderId?: string; readonly csCase?: 'PAYMENT_LATE_DEPOSIT' }): void;
  /** 실행 실패(SEV2, kind payment-reconciliation-failed) */
  failed(e: { readonly pg: PgName; readonly date: string; readonly code: string }): void;
  /** 실행 끝(kind payment-reconciliation-done) */
  done(e: { readonly pg: PgName; readonly date: string; readonly listed: number; readonly matched: number; readonly mismatched: number; readonly seconds: number; readonly perSecond: number }): void;
  /** 온세일 일정을 읽지 못했다(일정 없음으로 본다, kind payment-reconciliation-calendar) */
  calendarUnavailable(e: { readonly code: string }): void;
  /** 되돌아보는 기간 앞에 끝내지 못한 날이 있다(SEV2, 결제사마다 실행에 한 줄, kind payment-reconciliation-overdue) */
  overdue(e: { readonly pg: PgName; readonly count: number; readonly oldest: string }): void;
  /** 다른 실행이 세대를 올려 이 실행을 멈췄다(kind payment-reconciliation-run-lost) */
  runLost(e: { readonly pg: PgName; readonly date: string }): void;
  /** 다시 확인 조회가 '없음'이라고 답해 그 줄을 판단하지 않았다(kind payment-reconciliation-recheck-missing, 주문 ID만) */
  recheckMissing(e: { readonly pg: PgName; readonly orderId: string }): void;
  /**
   * 오래 멈춘 취소의 남은 금액을 끝내 견주지 못했다(SEV2, 실행에 한 줄, kind payment-reconciliation-cancel-unchecked, ADR-0474 결정 10).
   * count는 모든 건수이고 orderIds는 결제 ID 차례로 앞 RECON_UNCHECKED_ORDER_IDS개다
   */
  cancelUnchecked(e: { readonly pg: PgName; readonly date: string; readonly count: number; readonly orderIds: readonly string[] }): void;
  /** SEV1 상한을 넘겨 건마다 내지 못한 수(SEV1, 실행에 한 줄, kind payment-reconciliation-mismatch-suppressed) */
  mismatchSuppressed(e: { readonly pg: PgName; readonly date: string; readonly suppressed: number }): void;
}

/** 대사 지표. 던지지 않는다 */
export interface PaymentReconciliationSignals {
  /** payment_reconciliation_runs_total{pg, result} */
  run(pg: PgName, result: 'done' | 'failed'): void;
  /** payment_reconciliation_last_transactions·last_mismatches·last_duration_seconds·last_throughput_per_second{pg} */
  lastRun(pg: PgName, v: { readonly transactions: number; readonly mismatches: number; readonly seconds: number; readonly perSecond: number }): void;
  /** payment_reconciliation_mismatches_total{pg, kind} */
  mismatch(pg: PgName, kind: ReconDiffKind): void;
  /** payment_reconciliation_overdue_dates{pg}를 그 수로 둔다 */
  overdueDates(pg: PgName, count: number): void;
}

/** 대형·중형 온세일 윈도우(T-10분~T+60분) 안인가. 일정을 읽지 못하면 던진다(부르는 쪽이 일정 없음으로 본다) */
export interface OnSaleCalendar {
  active(nowMs: number): Promise<boolean>;
}

// ---- 입금 전 취소(BUILD_ORDER HOT-152, docs/features/payment.md §6 '입금 전 취소와 입금 오류 되돌림의 첫 구현') ----

/** 입금 전 취소의 저장소(READ COMMITTED, 문장 시간 한도 min(CONFIRM_RUNNER_STATEMENT_TIMEOUT_MS, budget의 남은 시간)) */
export interface PaymentDepositCancels {
  /** 원장 행을 읽는다. 없으면 undefined */
  readCancelTarget(paymentId: string, budget?: CallBudget): Promise<DepositCancelTarget | undefined>;
  /** 답 반영이 STALE일 때 원장의 지금 상태를 다시 읽는다. 없으면 undefined(BUILD_ORDER HOT-152 코드 리뷰) */
  readCancelStatus(paymentId: string, budget?: CallBudget): Promise<PaymentLedgerStatus | undefined>;
  /**
   * 한 트랜잭션: payment 행 FOR UPDATE → 상태 확인 → 이 취소 ID의 내부 표시(DEPOSIT_CANCEL_SENT)가 없으면 쓴다.
   * BEGUN 처음이거나 이어서 부른다, DONE 그 취소 ID로 이미 FAILED로 끝났다, NOT_WAITING 그 밖의 상태다
   */
  beginDepositCancel(target: DepositCancelTarget, cancellationId: string, budget?: CallBudget): Promise<DepositCancelBegin>;
  /** 답 반영 한 트랜잭션: payment 행 FOR UPDATE → AWAITING_DEPOSIT이 아니면 STALE → 수출 사건 FAILED(DEPOSIT_CANCELED) → 원장 FAILED → Outbox(마지막 문장) */
  finishDepositCancel(target: DepositCancelTarget, budget?: CallBudget): Promise<ResolveUnknownResult>;
}

/** 가상계좌 환불 계좌 지표(BUILD_ORDER GAT-090). 계좌 값은 싣지 않는다. 던지지 않는다 */
export interface RefundAccountSignals {
  /** payment_cancel_refund_account_ignored_total{pg}를 1 올린다: 가상계좌가 아닌 결제에 온 계좌를 버렸다 */
  refundAccountIgnored(pg: PgName): void;
  /**
   * payment_cancel_supersede_total{result}를 1 올린다(BAT-425, ADR-0316). applied는 앞 행의 반영을 확인, not_applied는 FAILED(SUPERSEDED)로 닫음,
   * undecidable은 CANCEL_PENDING인데 반영 아님·진행 중 행 둘 이상·조회 실패·가를 수 없음·10분 안의 다른 환급·닫기 0행으로 새 전송을 보내지 않음이다(ADR-0474). 없으면 내지 않는다
   */
  cancelSuperseded?(result: 'applied' | 'not_applied' | 'undecidable'): void;
}

/**
 * 결제 후 일반 취소(부분·전액)의 원장 저장소(GAT-080, docs/features/payment.md §4.1).
 * payment 행을 FOR UPDATE로 잠그고 cancelled_amount를 더한다. 결제사 호출은 잠금 밖에서 한다.
 */
export interface PaymentConfirmedCancels {
  /** 원장 행을 읽는다. 없으면 undefined */
  readConfirmedCancelTarget(paymentId: string, budget?: CallBudget): Promise<ConfirmedCancelTarget | undefined>;
  /**
   * 한 트랜잭션(payment 행 FOR UPDATE): 이 취소 ID·시도 번호의 payment_cancel 행을 찾거나 처음이면 만든다(금액·사유·전액 여부·기대 잔액).
   * 결과의 뜻은 ConfirmedCancelBegin. 내부 표시(CONFIRMED_CANCEL_SENT)도 남긴다.
   * 같은 취소 ID의 앞 시도가 CANCELED면 새 행을 만들지 않고 DONE이다(BAT-425, ADR-0316).
   */
  beginConfirmedCancel(
    target: ConfirmedCancelTarget,
    /** hasRefundAccount: 모양이 맞는 환불 계좌가 왔다. 가상계좌 결제인데 거짓이고 행이 없으면 행을 만들지 않고 ACCOUNT_REQUIRED다(BUILD_ORDER GAT-090). attempt: 0~3 [가정] */
    q: { readonly cancellationId: string; readonly amount?: number; readonly reason: string; readonly hasRefundAccount?: boolean; readonly attempt?: number },
    budget?: CallBudget,
  ): Promise<ConfirmedCancelBegin>;
  /**
   * 결제사 취소 성공 반영. 금액은 그 행에서 읽는다. 행이 이미 CANCELED면 더하지 않고 APPLIED.
   * STALE이면 그사이 원장 상태가 바뀌었거나 다른 환급이 그 행을 닫았다(FAILED(SUPERSEDED)는 보낸 호출도 고치지 않는다, ADR-0474 결정 10)
   */
  finishConfirmedCancel(target: ConfirmedCancelTarget, cancellationId: string, budget?: CallBudget, attempt?: number): Promise<ConfirmedCancelFinish>;
  /**
   * 결제사 비동기 처리(CANCEL_PENDING)·업무 거절(FAILED)을 그 행에 남긴다. 원장은 바꾸지 않는다.
   * failReason은 FAILED의 개인정보 없는 까닭(계좌 거절 REFUND_ACCOUNT_INVALID, 앞 시도를 닫은 SUPERSEDED. payment_cancel.fail_reason 0023·0024)
   * @returns 행이 이미 CANCELED이거나 닫혀 있어(FAILED(SUPERSEDED)) 쓰지 않았으면 그 행의 상태. 썼으면 없다
   */
  markConfirmedCancel(target: ConfirmedCancelTarget, cancellationId: string, status: 'CANCEL_PENDING' | 'FAILED', budget?: CallBudget, failReason?: 'REFUND_ACCOUNT_INVALID' | 'SUPERSEDED', attempt?: number): Promise<ConfirmedCancelKept | void>;
  /**
   * 3시간 지난 재시도의 조회 결과를 결제 행 잠금 안에서 가른다(리뷰 B1): 행이 진행 중인지 → canSettleByBalance → settleByBalance 차례.
   * APPLIED면 같은 트랜잭션에서 finishConfirmedCancel처럼 반영한다. RESEND는 같은 본문으로 다시 보낸다, UNDECIDABLE은 결과 모름(결제사 0).
   * matchClosed면 그 행 하나로 설명되지 않는 잔액을 닫은 시도 하나와 함께 본다: 합이 맞으면 둘을 원장에 한 번씩 더한다(ADR-0474 결정 10)
   */
  settleConfirmedCancelByQuery(
    target: ConfirmedCancelTarget,
    cancellationId: string,
    balanceAmount: number,
    budget?: CallBudget,
    attempt?: number,
    matchClosed?: boolean,
  ): Promise<ConfirmedCancelSettle>;
  /**
   * 앞 시도 행(다른 멱등키)의 조회 결과를 같은 잠금 규칙으로 가른다(BAT-425, ADR-0316). 완성된 멱등키를 받는다.
   */
  settlePriorConfirmedCancel?(
    target: ConfirmedCancelTarget,
    idemKey: string,
    balanceAmount: number,
    budget?: CallBudget,
    matchClosed?: boolean,
  ): Promise<ConfirmedCancelSettle>;
  /**
   * 이 취소 ID·시도 번호의 행 상태. 없으면 undefined다(BAT-425, ADR-0316). 새 시도인지(재시도인지)를 가르는 데 쓴다.
   * 선택 메서드다(옛 시험 대역은 없으면 재시도로 보고 지금 그대로 간다).
   */
  findCancelStatus?(paymentId: string, idemKey: string, budget?: CallBudget): Promise<PaymentCancelStatus | undefined>;
  /**
   * 그 결제의 진행 중(REQUESTED·CANCEL_PENDING) 취소 행을 새 키를 빼고 모두 읽는다(BAT-425, ADR-0316).
   * 새 계좌 시도 전에 조회로 닫을 앞 행을 찾는다. 선택 메서드다(옛 시험 대역은 없으면 진행 중 0으로 본다).
   */
  listInProgressCancels?(paymentId: string, excludeIdemKey: string, budget?: CallBudget): Promise<readonly ConfirmedCancelInProgress[]>;
  /**
   * 앞 행의 반영으로 이 새 시도가 이미 끝났음을 `CANCELED` 행 하나로 남긴다(원장은 더하지 않는다, BAT-425 ADR-0316).
   * 같은 시도의 재시도가 결제사를 다시 부르지 않게 하는 표시다. 이미 그 시도의 행이 있으면 CANCELED일 때만 답한다.
   * 선택 메서드다(옛 시험 대역은 없으면 표시 없이 답한다).
   */
  satisfyWithPriorCancel?(
    target: ConfirmedCancelTarget,
    q: { readonly cancellationId: string; readonly attempt?: number; readonly amount?: number; readonly reason: string },
    prior: ConfirmedCancelInProgress,
    budget?: CallBudget,
  ): Promise<{ readonly cancelledAmount: number } | undefined>;
  /**
   * 앞 시도를 `FAILED(SUPERSEDED)`로 조건부로 닫는다(REQUESTED만, CANCEL_PENDING은 닫지 않는다). 0행이면 false다(BAT-425, ADR-0316).
   */
  closeSupersededCancel?(paymentId: string, idemKey: string, budget?: CallBudget): Promise<boolean>;
  /**
   * 이 결제에서 이 취소 ID의 시도가 이미 CANCELED로 끝났으면 지금 누적 취소액, 아니면 undefined다(ADR-0474 결정 10).
   * CANCELED는 벗어나지 않는 상태라 잠그지 않고 읽는다. 선택 메서드다(옛 시험 대역은 없으면 beginConfirmedCancel이 본다)
   */
  readFinishedRefund?(paymentId: string, cancellationId: string, budget?: CallBudget): Promise<{ readonly cancelledAmount: number } | undefined>;
  /**
   * 이 취소 ID의 새 시도를 보내기 전에 결제사 잔액을 맞춰야 하는가: 이 결제에 닫은 시도(FAILED(SUPERSEDED))가 있다.
   * 그 환급이 이미 CANCELED로 끝났으면 새 행을 만들지 않으므로 거짓이다. 선택 메서드다(옛 시험 대역은 없으면 맞추지 않는다)
   */
  needsClosedCancelReconcile?(paymentId: string, cancellationId: string, budget?: CallBudget): Promise<boolean>;
  /**
   * 결제사 잔액과 원장을 결제 행 잠금 안에서 맞춘다(ADR-0474 결정 10). 결과의 뜻은 ClosedCancelReconcile.
   * SETTLED일 때만 쓴다: 늦게 나간 닫은 시도를 CANCELED로 고치고 원장에 한 번 더한다.
   * idemKey는 보내려는 시도의 키, cancelledAmount는 balanceAmount를 조회하기 전에 읽은 누적 취소액(이번 호출이 더한 것 포함)이다
   */
  reconcileClosedCancels?(
    target: ConfirmedCancelTarget,
    q: { readonly cancellationId: string; readonly idemKey: string; readonly balanceAmount: number; readonly cancelledAmount: number },
    budget?: CallBudget,
  ): Promise<ClosedCancelReconcile>;
}

/** 결제 후 일반 취소의 로그. 던지지 않는다 */
export interface ConfirmedCancelLog {
  /** 결제사 잔액이 원장과 어긋났다(SEV1, kind payment-cancel-balance-mismatch, 주문 ID·결제사·자리만, ADR-0474 결정 10) */
  balanceMismatch(e: { readonly orderId: string; readonly pg: PgName; readonly place: CancelBalanceMismatchPlace }): void;
}

// ---- 결제사 호출 보호(BUILD_ORDER PRF-183, docs/features/payment.md §2 '결제사 호출 보호의 첫 구현') ----

/** 호출 보호 지표(docs/observability.md 같은 줄). 던지지 않는다 */
export interface PgCallGuardSignals {
  /** pg_throttled_total{pg, first}를 1 올린다 */
  throttled(pg: PgName, first: boolean): void;
  /** payment_pg_limit{pg, kind}를 둔다 */
  limit(pg: PgName, kind: PgLimitKind, value: number): void;
  /** payment_pg_inflight{pg}를 돌고 있는 승인 호출 수로 둔다 */
  inflight(pg: PgName, count: number): void;
  /** payment_pg_saturated_total{pg, reason}를 1 올린다 */
  saturated(pg: PgName, reason: PgSaturationReason): void;
  /** payment_pg_limit_ratio{pg}를 유효 비율(퍼센트)로 둔다(BUILD_ORDER PRF-203). 없으면 내지 않는다 */
  ratio?(pg: PgName, percent: number): void;
}

/** 호출 보호의 로그(결제사와 낮춘 뒤 상한만 싣는다). 던지지 않는다 */
export interface PgCallGuardLog {
  /** 첫 승인 호출이 429를 받아 상한을 낮췄다(SEV2, kind pg-throttled-first) */
  throttledFirst(e: { readonly pg: PgName; readonly rps: number; readonly concurrency: number }): void;
  /** 낮춘 상한이 만료돼 처음 상한으로 돌아갔다(INFO, kind pg-limit-restored, BUILD_ORDER PRF-203). 없으면 내지 않는다 */
  limitRestored?(e: { readonly pg: PgName; readonly rps: number; readonly concurrency: number }): void;
}

// ---- 낮춘 채널 상한의 표(BUILD_ORDER PRF-203, docs/features/payment.md §2 '낮춘 상한의 유지·전파·회복') ----

/** payment_channel_limit 읽기·쓰기(channel = 'ALL') */
export interface PgChannelLimitStore {
  /** 모든 결제사의 행(결제사 셋 이하) */
  readAll(budget?: CallBudget): Promise<ReadonlyMap<PgName, PgChannelLimitRow>>;
  /** 그 결제사의 행 하나. 없으면 undefined */
  read(pg: PgName): Promise<PgChannelLimitRow | undefined>;
  /**
   * 낮춘 값을 판 번호 조건으로 쓴다. basis가 없으면 판 번호 1의 INSERT(행이 있으면 0행), 있으면 basis.version이 그대로일 때만 UPDATE.
   * @returns 쓴 행. 0행이면 undefined
   */
  write(basis: PgChannelLimitRow | undefined, next: Pick<PgLimitLowering, 'pg' | 'ratioPercent' | 'loweredAtMs' | 'expiresAtMs'>, nowMs: number): Promise<PgChannelLimitRow | undefined>;
}

/** 표 맞추기 실패의 단계(read 읽기, write 쓰기, conflict 판 번호에 더 져서 그만둔 쓰기) */
export type PgChannelLimitSyncStep = 'read' | 'write' | 'conflict';

/** 표 맞추기 지표(payment_pg_limit_sync_failures_total{step}). 던지지 않는다 */
export interface PgChannelLimitSyncSignals {
  limitSyncFailed(step: PgChannelLimitSyncStep): void;
}

/** 표 맞추기 로그(kind pg-limit-sync-failed, 단계·결제사·안전한 오류 코드만). 던지지 않는다 */
export interface PgChannelLimitSyncLog {
  limitSyncFailed(e: { readonly step: PgChannelLimitSyncStep; readonly pg?: PgName; readonly code: string }): void;
}

// ---- 포트원 채널의 하위 결제사(BUILD_ORDER PRF-203, docs/features/payment.md §2.2 '하위 결제사 검사의 첫 구현') ----

/** 회차 지정 쓰기(event_pg_config) */
export interface EventPgAssignmentWrite {
  readonly eventId: string;
  readonly primary: PgName;
  readonly fallback?: PgName;
  readonly updatedAtMs: number;
}

/** 회차 지정 저장소. updatedAtMs가 표의 값보다 늦을 때만 쓴다 */
export interface EventPgAssignmentStore {
  /** @returns 썼으면 true(행이 없거나 표의 시각이 더 이르다) */
  assignEvent(w: EventPgAssignmentWrite): Promise<boolean>;
}

/**
 * 설정 사건 PG_ASSIGNMENT(명령 12) 처리의 로그(ADR-0349 결정 5, BUILD_ORDER BAT-360). 회차·명령 ID·안전한 오류 코드·걸린 까닭만 싣는다.
 * 값 원문·오류 글은 싣지 않는다(ASVS v5.0.0-16.2.5)
 */
export interface PgAssignmentSettingLog {
  /** 썼거나(written) 표의 지정이 같거나 더 늦어 건너뛰었다 */
  applied(e: { readonly eventId: string; readonly commandId: string; readonly written: boolean }): void;
  /** 입력 오류(field) 또는 하위 결제사 규칙(provider·reason)에 걸려 쓰지 않았다. 다시 하지 않는다 */
  rejected(e: { readonly eventId: string; readonly commandId: string; readonly field?: string; readonly provider?: string; readonly reason?: string }): void;
  /** 저장소 오류. retryInMs 뒤 다시 한다(그사이 같은 회차의 새 사건이 오면 새 사건으로 넘어간다) */
  storeFailed(e: { readonly eventId: string; readonly commandId: string; readonly attempt: number; readonly retryInMs: number; readonly err: unknown }): void;
}

/** 관측 하위 결제사 표(payment_pg_channel_observed) */
export interface PgChannelObservationReader {
  /** 채널 키 → 관측 하위 결제사 */
  readAll(budget?: CallBudget): Promise<ReadonlyMap<string, string>>;
}

export interface PgChannelObservationStore {
  /** 표의 값이 다를 때만 쓴다. @returns 썼으면 true */
  upsert(channelKey: string, pgProvider: string, atMs: number): Promise<boolean>;
}

/** 관측 결과(payment_pg_channel_observed_total{outcome}) */
export type PgChannelObservedOutcome = 'match' | 'mismatch' | 'unattributed' | 'unconfigured';

/** 관측 지표. 던지지 않는다 */
export interface PgChannelObservedSignals {
  channelObserved(outcome: PgChannelObservedOutcome): void;
  /** payment_pg_channel_observed_failures_total{step} */
  channelObservedFailed(step: 'read' | 'write'): void;
}

/** 관측 로그. 던지지 않는다 */
export interface PgChannelObserverLog {
  /** 설정 값과 다른 하위 결제사를 봤다(SEV2, kind pg-channel-provider-mismatch, 설정 값·관측 값·수단만) */
  providerMismatch(e: { readonly configured: string; readonly observed: string; readonly payMethods: readonly PayMethod[] }): void;
  /** 관측 표 쓰기·읽기 실패(경고, 안전한 오류 코드만) */
  observedFailed(e: { readonly step: 'read' | 'write'; readonly code: string }): void;
}

/**
 * 전환의 대체 후보에서 뺄 수단(결제창 준비가 전환으로 이 결제사를 고른 때와, 정지 조회가 전환 대상이 이 결제사인 회차를 볼 때만 읽는다).
 * pg가 판단하는 결제사이고, 다른 결제사로의 전환에는 읽지 않는다(코드 리뷰 F1)
 */
export interface FallbackExclusionReader {
  readonly pg: PgName;
  /** @param base 그 회차의 기준 결제사(회차 지정 → 플랫폼 기본). 하위 결제사 규칙이 이 결제사와 견준다 */
  read(base: PgName, budget?: CallBudget): Promise<ReadonlySet<PayMethod>>;
}

// ---- 웹훅 받기(BUILD_ORDER HOT-150, docs/features/payment.md §5 '웹훅 받기의 첫 구현') ----

/** 수신 기록과 조회 신호의 입력. 본문의 상태·금액은 받지 않는다 */
export interface WebhookReceiveRequest {
  /** 수신 기록의 결제사(본문을 읽은 어댑터) */
  readonly pg: PgName;
  readonly dedupKey: string;
  readonly paymentRef?: string;
  readonly orderRef?: string;
  /** 그 경로로 받는 결제사 */
  readonly allowedPgs: readonly PgName[];
  /** 서명으로 보낸 쪽을 확인한 경로인가. 거짓이면 원장을 못 찾은 웹훅의 수신 기록을 쓰지 않는다 */
  readonly signed: boolean;
  /** 토스 입금 통보의 secret을 해시한 값(BUILD_ORDER HOT-151). 있으면 대조를 지난 뒤에만 수신 기록을 쓴다 */
  readonly depositSecretHash?: Uint8Array;
  /** 결제사가 입금 완료를 알렸다(토스 입금 통보 DONE, 포트원 Transaction.Paid). 조회 간격과 끝난 원장의 늦은 입금 확인에만 쓴다 */
  readonly depositDone?: boolean;
  /** 결제사가 입금 완료를 되돌렸다고 알렸다(토스 입금 통보 WAITING_FOR_DEPOSIT, 포트원 Transaction.VirtualAccountIssued, BUILD_ORDER HOT-152). 승인 원장의 되돌림 확인에만 쓴다 */
  readonly depositReversed?: boolean;
  /** 지금(epoch ms). received_at과 next_query_at */
  readonly nowMs: number;
}

/** DUPLICATE: 같은 키의 수신 기록이 이미 있어 아무것도 쓰지 않았다. QUERY_SIGNAL_SKIPPED: 수신 기록은 썼지만 조회 시각을 당긴 행이 없다(최소 간격 안, 이미 더 이름, UNKNOWN을 떠남). 그 밖은 원장을 본 판단이다 */
export type WebhookReceiveResult = { readonly kind: 'DUPLICATE' } | { readonly kind: 'QUERY_SIGNAL_SKIPPED' } | WebhookDecision;

export interface PaymentWebhookStore {
  /**
   * 한 트랜잭션(READ COMMITTED, 문장 시간 한도 WEBHOOK_STATEMENT_TIMEOUT_MS, 문장 셋): 원장 찾기 한 문장(주문 참조가 UUID 모양이면 order_id를 먼저, 다음 결제 참조로 결제사 셋 모두, 경로가 받는 결제사의 행을 먼저)
   * 입금 통보(depositSecretHash가 있음)는 decideDepositCallback이고 secret 대조를 지난 뒤에만 수신 기록을 쓴다.
   * → decideWebhookLedger → 수신 기록 `INSERT … ON CONFLICT (pg, dedup_key) DO NOTHING`(0행이면 DUPLICATE. 서명 없는 경로에서 원장을 못 찾으면 쓰지 않고 LEDGER_NOT_FOUND)
   * → QUERY_SIGNAL이면 `next_query_at = 지금`(status IN ('UNKNOWN', 'AWAITING_DEPOSIT') AND next_query_at > 지금 AND 직전 신호·잡기로부터 WEBHOOK_QUERY_SIGNAL_MIN_INTERVAL_MS가 지남 조건, 0행이면 QUERY_SIGNAL_SKIPPED).
   * 보낸 쪽을 확인한(수신 기록을 쓴) 입금 대기의 입금 완료 통보는 deposit_notified_at을 처음 한 번 쓰고 next_query_at = least(지금 값, greatest(지금, 직전 신호·잡기 + 5초))다(지금으로 못 당겼으면 QUERY_SIGNAL_SKIPPED).
   * LATE_DEPOSIT_CHECK면 status = 'FAILED' AND deposit_notified_at IS NULL 조건으로 next_query_at·deposit_notified_at = 지금을 쓴다(0행이면 STATE_IGNORED).
   * REVERSAL_CHECK면 status = 'APPROVED' 조건으로 deposit_notified_at을 처음 한 번 쓰고 next_query_at = least(지금 값, greatest(지금, 직전 신호·잡기 + 5초))다(지금으로 못 당겼으면 QUERY_SIGNAL_SKIPPED, BUILD_ORDER HOT-152).
   * 원장을 찾지 못했거나 PG_MISMATCH면 수신 기록의 payment_id는 비운다.
   */
  receive(request: WebhookReceiveRequest): Promise<WebhookReceiveResult>;
}

/** 웹훅 거절의 까닭(어댑터의 까닭과 받는 쪽의 까닭) */
export type WebhookRejectReason = WebhookInvalidReason | 'NO_ADAPTER';

/** 웹훅 받기의 로그(경로·결제사·닫힌 까닭·코드와 어긋남의 주문 ID만 싣는다. 본문·머리 값·입금 secret은 싣지 않는다). 던지지 않는다 */
export interface PaymentWebhookLog {
  /** 거절했다(kind payment-webhook-invalid) */
  invalid(e: { readonly route: WebhookRoute; readonly pg: PgName; readonly reason: WebhookRejectReason }): void;
  /** 경로의 결제사와 원장의 결제사가 다르다(SEV2, kind payment-webhook-pg-mismatch) */
  pgMismatch(e: { readonly route: WebhookRoute; readonly pg: PgName; readonly ledgerPg: PgName; readonly orderId: string }): void;
  /** 수신 기록을 쓰지 못했다(kind payment-webhook-store-failed, 코드만) */
  storeFailed(e: { readonly route: WebhookRoute; readonly pg: PgName; readonly code: string }): void;
  /** 토스 입금 통보의 secret이 원장과 다르다(SEV3, kind payment-webhook-deposit-secret-mismatch, 경로·결제사·주문 ID만, BUILD_ORDER HOT-151) */
  depositSecretMismatch(e: { readonly route: WebhookRoute; readonly pg: PgName; readonly orderId: string }): void;
}

/** 웹훅 받기 지표(docs/observability.md). 던지지 않는다 */
export interface PaymentWebhookSignals {
  /** payment_webhook_received_total{pg, outcome}를 1 올린다 */
  outcome(pg: PgName, outcome: PaymentWebhookOutcome): void;
  /** payment_webhook_signature_total{result}를 1 올린다(토스 결제 웹훅) */
  signature?(result: NonNullable<WebhookTrigger['signature']>): void;
}
