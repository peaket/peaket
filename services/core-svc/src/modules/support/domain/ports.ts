// F-04-15 support 포트. core DB appeal·문의·화면용 사본·ops 내부 연결의 경계다.
import type { AppealKind, AppealRecord, FraudAppealViewRecord } from './appeal.js';
import type { BookingRestrictionViewRecord } from './booking-restriction.js';
import type { InquiryCaseRequest, InquiryListPage, InquiryListQuery, InquiryMessageRecord, InquiryRecord, NewInquiry } from './inquiry.js';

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

export interface SupportAppealStore {
  put(a: AppealRecord, o?: { idem?: IdempotentWrite; result?: unknown }): Promise<{ replayed: boolean; result?: unknown }>;
  get(appealId: string): Promise<AppealRecord | null>;
  listByAccount(accountId: string, q: { cursor?: string; limit: number }): Promise<{ items: AppealRecord[]; nextCursor: string | null }>;
  update(a: AppealRecord): Promise<boolean>;
  findIdempotent(idem: IdempotentWrite): Promise<IdempotentLookup>;
  /** 있으면 업무 전에 키를 원자적으로 잡는다(IR-06). 없으면 findIdempotent→put으로 돌아간다. */
  claim?(idem: IdempotentWrite): Promise<IdempotentClaim>;
  finishClaim?(o: { record: AppealRecord; idem: IdempotentWrite; result: unknown }): Promise<void>;
  releaseClaim?(idem: IdempotentWrite): Promise<void>;
}

export interface FraudCaseAppeals {
  submit(i: { caseId: string; appealId: string; accountId: string; party: 'PAYER' | 'HOLDER'; submittedAt: string }): Promise<{ result: 'SUBMITTED' | 'OBJECTION_SUBMITTED' | 'EXPIRED' | 'INVALID' }>;
}

export interface AppealTargets {
  submit(i: { appealId: string; kind: AppealKind; targetId: string; accountId: string }): Promise<{ result: 'SUBMITTED' | 'UNAVAILABLE' }>;
}

export interface FraudAppealViews {
  set(v: FraudAppealViewRecord): Promise<void>;
  list(accountId: string): Promise<readonly FraudAppealViewRecord[]>;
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
  messages(inquiryId: string): Promise<readonly InquiryMessageRecord[]>;
  /** 팬이 상세를 열었다. 이미 더 늦은 시각이면 되돌리지 않는다. */
  markViewed(inquiryId: string, nowMs: number): Promise<void>;
  /** 계정당 하루 접수 한도(10건 [가정])를 세는 데 쓴다. */
  countCreatedSince(accountId: string, sinceMs: number): Promise<number>;
  /** 문의 행을 고친다(담당자 닫기 등). 없으면 false */
  update(inquiry: InquiryRecord): Promise<boolean>;
}

export interface AgentReplyInput {
  readonly inquiryId: string;
  readonly requestId: string;
  /** 요청 내용의 SHA-256(32바이트). 같은 request_id에 다른 값이면 ALREADY_EXISTS다. */
  readonly requestHash: Uint8Array;
  readonly message: InquiryMessageRecord;
  readonly nowMs: number;
}

export interface AgentReplyResult {
  /** 닫힌 문의면 message가 없고 inquiry.status가 CLOSED다. */
  readonly inquiry: InquiryRecord;
  readonly message?: InquiryMessageRecord;
  readonly replayed: boolean;
}

export interface CloseInquiryInput {
  readonly inquiryId: string;
  readonly requestId: string;
  readonly requestHash: Uint8Array;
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
  resolve(accountId: string, orderRef: string): Promise<{ summary: string } | null>;
}
