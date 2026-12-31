// F-04-15 support 포트. core DB appeal·문의·화면용 사본·ops 내부 연결의 경계다.
import type { AppealKind, AppealRecord, AppealResult, FraudAppealViewRecord } from './appeal.js';
import type { ReclaimAppealViewRecord } from './reclaim-appeal.js';
import type { BookingRestrictionViewRecord } from './booking-restriction.js';
import type { InquiryCaseRequest, InquiryListPage, InquiryListQuery, InquiryMessageRecord, InquiryRecord, InquiryRetentionHold, NewInquiry, UnansweredQuery } from './inquiry.js';

export interface IdempotentWrite {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}

export type IdempotentLookup =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly result: unknown }
  | { readonly kind: 'reused' }
  | { readonly kind: 'in_progress' };

/** 키를 먼저 잡는 결과. claimed면 업무를 한 번만 하고 finishClaim으로 결과를 채운다. */
export type IdempotentClaim = { readonly kind: 'claimed' } | Exclude<IdempotentLookup, { kind: 'none' }>;

export interface AppealDecision {
  readonly appealId: string;
  /** null은 따로 판단하지 않고 끝난 소명이다(받은 사람의 진술, 사건에서 뺀 계정) */
  readonly result: AppealResult | null;
  /** 팬에게 그대로 보이는 검토 사유 */
  readonly note: string | null;
  readonly decidedAtMs: number;
}

export interface SupportAppealStore {
  put(a: AppealRecord, o?: { idem?: IdempotentWrite; result?: unknown }): Promise<{ replayed: boolean; result?: unknown }>;
  get(appealId: string): Promise<AppealRecord | null>;
  listByAccount(accountId: string, q: { cursor?: string; limit: number }): Promise<{ items: AppealRecord[]; nextCursor: string | null }>;
  /** 아직 결정되지 않은 소명에만 결정을 적는다. 이미 결정됐거나 닫혔거나 없으면 false */
  decide(i: AppealDecision): Promise<boolean>;
  findIdempotent(idem: IdempotentWrite): Promise<IdempotentLookup>;
  /** 있으면 업무 전에 키를 원자적으로 잡는다(IR-06). 없으면 findIdempotent→put으로 돌아간다. */
  claim?(idem: IdempotentWrite): Promise<IdempotentClaim>;
  finishClaim?(o: { record: AppealRecord; idem: IdempotentWrite; result: unknown }): Promise<void>;
  releaseClaim?(idem: IdempotentWrite): Promise<void>;
}

/** ops 내부 소명 접수 결과. ACCEPTED는 조치 뒤 이의, HOLDER_STATEMENT는 받은 사람 진술이다(R-T32 ⑤⑦) */
export type FraudCaseAppealResult = 'SUBMITTED' | 'ACCEPTED' | 'HOLDER_STATEMENT' | 'EXPIRED' | 'INVALID';

export interface FraudCaseAppeals {
  submit(i: { caseId: string; appealId: string; accountId: string; party: 'PAYER' | 'HOLDER'; submittedAt: string }): Promise<{
    result: FraudCaseAppealResult;
    /** ops 사건 ID(응답에 있으면 core appeal.caseId에 남긴다) */
    caseId?: string;
    /** 그 사건의 조사관. CS 처리함 APPEAL·FRAUD_CASE 건의 첫 담당자다(R-T32 ④) */
    assigneeId?: string;
  }>;
}

/** 소명 대상 연결 결과. EXPIRED·INVALID면 소명을 닫고, UNAVAILABLE은 그 대상의 연결 경로가 아직 없다는 뜻이다 */
export interface AppealTargetResult {
  readonly result: 'SUBMITTED' | 'ACCEPTED' | 'EXPIRED' | 'INVALID' | 'UNAVAILABLE';
  readonly caseId?: string;
  readonly assigneeId?: string;
}

/** 예매 제한·양도 회수 대상 연결. RESTRICTION은 ops 내부 제한 ID 경로로 잇는다(F-06-4 R-T32 ⑥) */
export interface AppealTargets {
  submit(i: { appealId: string; kind: AppealKind; targetId: string; accountId: string; submittedAt: string }): Promise<AppealTargetResult>;
}

/**
 * CS 처리함 건 요청(asyncapi support.cases-requested 모양, ops 내부 POST /internal/v1/cs-cases).
 * ops는 Kafka 소비자와 같은 처리기로 받는다. assignee는 내부 HTTP로만 싣는다(계약의 Kafka 본문에는 그 칸이 없다).
 */
export interface CaseRequestInput {
  /** 중복 제거 키. 소명 ID를 쓴다 */
  readonly eventKey: string;
  readonly kind: 'APPEAL';
  readonly sourceId: string;
  /** 소명 종류(RESTRICTION·FRAUD_CASE). RECLAIM의 건은 ops-svc가 소명을 받을 때 연다(ADR-0623) */
  readonly category: AppealKind;
  readonly createdAtMs: number;
  /** 그 사건의 조사관. FRAUD_CASE 건은 이 사람에게만 보인다 */
  readonly assignee?: string;
}

export interface CaseRequests {
  request(i: CaseRequestInput): Promise<{ accepted: boolean; caseId?: string }>;
}

/** 소명 요청 알림의 전달 상태(ADR-0558) */
export interface FraudRequestDeliveryView {
  readonly status: 'NONE' | 'PENDING' | 'DELIVERED' | 'FAILED';
  readonly deliveredAt: Date | null;
}

/** 소명·조치 알림(notify 모듈 FraudAppealNotices) */
export interface FraudAppealNoticePort {
  apply(view: FraudAppealViewRecord): Promise<FraudRequestDeliveryView>;
  viewed(accountId: string, caseId: string): Promise<boolean>;
}

export interface FraudAppealViews {
  set(v: FraudAppealViewRecord): Promise<void>;
  list(accountId: string): Promise<readonly FraudAppealViewRecord[]>;
}

/** 양도 회수 예고의 화면용 사본(docs/data.md §3 sup:rcl:{account}, ADR-0623) */
export interface ReclaimAppealViews {
  /** 결과가 정해진 사본은 열린 사본으로 되돌아가지 않는다 */
  set(v: ReclaimAppealViewRecord): Promise<void>;
  list(accountId: string): Promise<readonly ReclaimAppealViewRecord[]>;
}

/** 회수 예고와 결과 알림(notify 모듈 ReclaimNotices). 같은 예고·결과는 한 번만 알린다 */
export interface ReclaimNoticePort {
  apply(v: ReclaimAppealViewRecord): Promise<void>;
}

/** 예매 제한과 그 소명의 결과 알림(notify 모듈 AppealNotices, ADR-0625). 같은 일은 한 번만 알린다 */
export interface RestrictionNoticePort {
  restricted(v: { accountId: string; restrictionId: string; endsAtMs: number | null; appealDueAtMs: number }): Promise<void>;
  appealDecided(a: { appealId: string; accountId: string; restrictionId: string }): Promise<void>;
}

/** 예매 제한의 화면용 사본(docs/data.md §3 sup:rst:{account}). 집행에는 쓰지 않는다. */
export interface BookingRestrictionViews {
  /** 판 번호가 저장된 값보다 클 때만 쓴다. 반영했으면 changed가 true다. */
  set(v: BookingRestrictionViewRecord): Promise<{ changed: boolean }>;
  /** 키가 없거나 읽을 수 없으면 null(제한 없음)이다. */
  get(accountId: string): Promise<BookingRestrictionViewRecord | null>;
}

export interface InquiryCreateInput {
  /** 접수 번호는 저장소가 만든다(월별 잠금·유일 제약). 상태는 RECEIVED다. */
  readonly inquiry: NewInquiry;
  readonly message: InquiryMessageRecord;
  /** 같은 트랜잭션의 Outbox에 넣는 CS 처리함 건 요청. 본문·제목·계정은 싣지 않는다. */
  readonly outbox: InquiryCaseRequest;
}

export interface InquiryAppendInput {
  /** 바꿀 문의 상태(팬 기록이면 IN_PROGRESS, 닫힘·보관 시각은 비운다). 저장소가 닫힌 문의는 거절한다. */
  readonly inquiry: InquiryRecord;
  readonly message: InquiryMessageRecord;
  readonly outbox: InquiryCaseRequest;
}

/** 문의·기록 저장과 멱등. 접수는 문의·첫 기록·Outbox를 한 트랜잭션에 쓴다. */
export interface InquiryStore {
  createInquiry(i: InquiryCreateInput, idem?: IdempotentWrite): Promise<{ inquiry: InquiryRecord; replayed: boolean }>;
  /** 문의 고치기·기록 넣기·Outbox를 한 트랜잭션에 쓴다. 닫힌 문의면 InquiryClosedError다. */
  appendMessage(i: InquiryAppendInput, idem?: IdempotentWrite): Promise<{ message: InquiryMessageRecord; replayed: boolean }>;
  /** ops 내부 답변·진행 경과. request_id가 같고 지문이 같으면 처음 기록을, 다르면 InquiryRequestConflictError를 돌려준다. */
  addAgentReply(i: AgentReplyInput): Promise<AgentReplyResult | null>;
  /** ops 내부 닫기. 이미 닫혔으면 지금 상태를 그대로 돌려준다. */
  closeByRequest(i: CloseInquiryInput): Promise<{ inquiry: InquiryRecord; replayed: boolean } | null>;
  get(inquiryId: string): Promise<InquiryRecord | null>;
  listByAccount(accountId: string, q: InquiryListQuery): Promise<InquiryListPage>;
  /** 답을 기다리는 문의를 오래된 차례로 준다 */
  listUnanswered(q: UnansweredQuery): Promise<readonly InquiryRecord[]>;
  messages(inquiryId: string): Promise<readonly InquiryMessageRecord[]>;
  /** 팬이 상세를 열었다. 이미 더 늦은 시각이면 되돌리지 않는다. */
  markViewed(inquiryId: string, nowMs: number): Promise<void>;
  /** 계정당 하루 접수 한도(10건 [가정])를 세는 데 쓴다. */
  countCreatedSince(accountId: string, sinceMs: number): Promise<number>;
  /** 문의 행을 고친다(담당자 닫기 등). 없으면 false */
  update(inquiry: InquiryRecord): Promise<boolean>;
  /**
   * 답변 시각이 기준보다 이르거나 같은 ANSWERED 문의를 한 묶음 닫는다(14일 자동 닫기, docs/data.md inquiry.closed_at).
   * 닫힌 시각·purge_at은 호출자가 준 nowMs로 같게 쓰고, 이미 닫혔거나 그 사이 추가 문의가 온 행은 건드리지 않는다.
   * 동시에 돌아도 행마다 한 번만 닫히며, 닫은 행 수를 돌려준다.
   */
  closeAnsweredBefore(answeredBeforeMs: number, nowMs: number, limit: number): Promise<number>;
  /** 보전 표시를 쓰거나(까닭) 푼다(null). 없는 문의면 null */
  setRetentionHold(inquiryId: string, hold: InquiryRetentionHold | null, nowMs: number): Promise<InquiryRecord | null>;
}

/** 보관 기간이 지난 문의 지우기(정비 역할 연결). 웹 요청의 저장소와 나눈다 */
export interface InquiryRetentionStore {
  /** 지워도 되는 문의(domain inquiryPurgeable)를 기록과 함께 limit개까지 지우고 지운 문의 ID를 준다 */
  purgeExpired(nowMs: number, limit: number): Promise<readonly string[]>;
}

export interface AgentReplyInput {
  readonly inquiryId: string;
  readonly requestId: string;
  /** 요청 내용의 SHA-256(32바이트). 같은 request_id에 다른 값이면 ALREADY_EXISTS다. */
  readonly requestHash: Uint8Array;
  /** true면 아직 답하지 않은 문의에만 남긴다(ADR-0709) */
  readonly onlyIfUnanswered: boolean;
  readonly message: InquiryMessageRecord;
  readonly nowMs: number;
}

export interface AgentReplyResult {
  /** 남기지 않았으면 message가 없다. 닫힌 문의면 inquiry.status가 CLOSED, 이미 답한 문의면 ANSWERED다 */
  readonly inquiry: InquiryRecord;
  readonly message?: InquiryMessageRecord;
  readonly replayed: boolean;
}

export interface CloseInquiryInput {
  readonly inquiryId: string;
  readonly requestId: string;
  readonly requestHash: Uint8Array;
  /** 담당자가 계약·분쟁과 관계없는 문의라고 확인했다(1년 보관, ADR-0551) */
  readonly generalConfirmed?: boolean;
  readonly nowMs: number;
}

/** 같은 request_id에 다른 내용(문의·종류·본문·담당자)을 보냈다. gRPC ALREADY_EXISTS다. */
export class InquiryRequestConflictError extends Error {
  constructor() {
    super('같은 request_id에 다른 내용을 보냈습니다');
    this.name = 'InquiryRequestConflictError';
  }
}

/** 문의가 닫힌 뒤 기록을 더하려 했다. 응답은 409 inquiry-closed다. */
export class InquiryClosedError extends Error {
  constructor() {
    super('닫힌 문의입니다');
    this.name = 'InquiryClosedError';
  }
}

/** 관련 주문 확인(purchase-svc). 이 계정의 주문이 아니거나 없으면 null이다. */
export interface InquiryOrders {
  /** eventId는 티켓 주문에만 있다 */
  resolve(accountId: string, orderRef: string): Promise<{ summary: string; eventId?: string } | null>;
  /**
   * 한 페이지의 서로 다른 예매번호·주문 UUID를 한 번에 읽는다(F-06-5 목록 N+1 제거).
   * 요청한 번호 가운데 이 계정의 주문이 아니거나 없는 것은 결과에서 빠진다.
   */
  resolveMany(accountId: string, orderRefs: readonly string[]): Promise<ReadonlyMap<string, { summary: string }>>;
}

/** 굿즈 주문번호 확인(core shop, ADR-0396 결정 7). 문의의 orderRef가 티켓 주문이 아닐 때 한 번 더 본다. */
export interface MerchInquiryOrders {
  /** 그 계정의 굿즈 주문번호(또는 주문 ID)면 표시를, 아니면 null. 원문 개인정보는 만들지 않는다 */
  resolve(accountId: string, orderRef: string): Promise<{ summary: string } | null>;
  /** 여러 주문번호를 한 번에. 없는·남의·모양이 틀린 값은 결과에서 빠진다 */
  resolveMany(accountId: string, orderRefs: readonly string[]): Promise<ReadonlyMap<string, { summary: string }>>;
}

/** 담당자가 남긴 답변·진행 경과를 팬에게 알리는 통지(notify 모듈 NotificationIntake). */
export interface InquiryReplyNotice {
  readonly inquiryId: string;
  readonly accountId: string;
  /** 접수 번호 Q-YYMM-NNNN. 제목·본문 원문은 싣지 않는다. */
  readonly number: string;
  readonly replyKind: 'ANSWER' | 'PROGRESS';
  /** ops 감사 기록 ID. 같은 요청을 다시 보내도 알림은 한 번이다(중복 키). */
  readonly requestId: string;
}

export interface InquiryReplyNotifier {
  notify(i: InquiryReplyNotice): Promise<void>;
}

/** 답변 뒤 14일 자동 닫기 지표. 0건이면 부르지 않는다. */
export interface InquiryAutoCloseSignals {
  autoClosed(count: number): void;
}
