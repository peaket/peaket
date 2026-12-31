// 파트너사·계약 저장소와 ops 승인 업무 클라이언트의 포트(BAT-615 LCH-070, ADR-0320).
// 관제 경로는 core_ops 풀로, 상품 게시의 수수료율 읽기는 core_partner 풀로 접속한다(ADR-0320 결정 8).
import type { ContractTerms, ContractTermsChange, PromoterContractPage, PromoterDetail, PromoterPage, PromoterSummary, PromoterContractPeriod } from './promoter-contract.js';
import type { SellerRow } from './event-detail.js';
import type { SellerChangeDecision, SellerProfileField, SellerRejectionCategory } from './seller-profile.js';
import type { ExtraOpenAuditRecord } from './extra-open.js';
import type { OpenDelayAuditRecord } from './open-delay.js';
import type { ScaleChangeAuditRecord } from './scale-change-audit.js';
import type { DecidedSellerChange, SellerChangeAuditRecord } from './seller-change-audit.js';
import type { BusinessVerification, SeenBusiness } from './business-verification.js';

/** 멱등 요청 값(플랫폼 IdempotencyRequest와 모양이 같다). 도메인 층이 바깥 의존을 모르게 구조로 받는다 */
export interface Once {
  accountRef: string;
  operation: string;
  key: string;
  requestHash: Uint8Array;
}

export interface OpsPromoterActor {
  accountId: string;
  role: string;
}

/** 등록할 때 받는 사업자등록증의 판매자 정보(openapi OpsPromoterBusiness, ADR-0656) */
export interface PromoterBusinessInput {
  businessRegNo: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  /** 신고 면제면 없다 */
  mailOrderReportNo?: string | undefined;
  /** 운영자가 사업자등록증과 국세청 사업자 상태를 대조했다. 참이면 저장소가 등록 시각을 사업자 확인 시각으로 남긴다 */
  isVerified: boolean;
}

export interface PromoterCreateInput extends ContractTerms {
  legalName: string;
  business: PromoterBusinessInput;
}

export interface PromoterTermsQuery {
  cursor?: string | undefined;
  limit: number;
}

/** 변경 요청을 예약한 결과. 값은 지금 계약의 조건과 기간이다 */
export interface ReservedContractChange {
  current: PromoterContractPeriod;
  requested: ContractTerms;
}

/** 같은 멱등 키·같은 본문으로 다시 온 요청. 처음 응답(JSON)을 그대로 돌려준다 */
export interface ReplayedChange {
  replay: string;
}

export type ReserveChangeResult = ReservedContractChange | 'not-found' | 'pending' | 'no-contract' | ReplayedChange;

/** 판매자 정보 변경 요청 결정 저장 입력(F-07-9). */
export interface SellerChangeDecisionWrite {
  promoterId: string;
  requestId: string;
  decision: SellerChangeDecision;
  /** 도메인이 trim·1~500자를 다시 본다. */
  reason: string;
  /** 반려 사유 범주. 반려에 없거나 승인에 있으면 도메인이 422로 막는다(ADR-0460). */
  reasonCategory?: SellerRejectionCategory;
  reviewer: OpsPromoterActor;
  now: Date;
}

/** 판매자 정보 변경 요청 결정 결과. before·seller는 감사 로그의 전후 값을 만드는 데 쓴다. */
export interface SellerChangeDecisionDone {
  kind: 'decided' | 'already';
  promoterId: string;
  requestId: string;
  status: SellerChangeDecision;
  decidedAt: Date;
  reason: string;
  /** 저장된 반려 사유 범주 그대로. 승인과 옛 반려는 null */
  reasonCategory: string | null;
  fields: SellerProfileField[];
  before: SellerRow;
  seller: SellerRow;
  /** 이번 승인으로 사업자 확인이 풀렸다(ADR-0665 결정 3) */
  verificationCleared: boolean;
}

/** 사업자 확인 저장 입력(ADR-0665) */
export interface BusinessVerificationWrite {
  promoterId: string;
  seen: SeenBusiness;
  actor: OpsPromoterActor;
  now: Date;
}

/** recorded: 이번에 남겼다. already: 이미 확인해 처음 기록을 그대로 답한다 */
export interface BusinessVerificationDone extends BusinessVerification {
  kind: 'recorded' | 'already';
}

export type SellerChangeDecisionOutcome = SellerChangeDecisionDone | 'not-found';

/** 결정된 요청 하나와 그 감사 보내기 상태(F-07-9-audit) */
export interface SellerChangeAuditState {
  change: DecidedSellerChange;
  /** 보낸 시각이 찼다(ops가 받았다) */
  sent: boolean;
  /** 거절 3번 [가정]으로 영구 실패 시각이 찼다 */
  failed: boolean;
}

/** 감사 보내기 지표의 원천(F-07-9-audit, settlement §11) */
export interface SellerChangeAuditBacklog {
  /** 영구 실패 시각이 찬 행 수 */
  failed: number;
  /** 아직 보내지 못한(보낸 시각·영구 실패 시각이 빈) 가장 오래된 결정 시각. 없으면 null */
  oldestUnsentDecidedAt: Date | null;
}

export interface PromoterStore {
  list(q: { q?: string | undefined; cursor?: string | undefined; limit: number }): Promise<PromoterPage>;
  /** 없으면 undefined(다른 테넌트라는 개념이 없는 관제 경로) */
  detail(promoterId: string): Promise<PromoterDetail | undefined>;
  terms(promoterId: string, q: PromoterTermsQuery): Promise<PromoterContractPage | undefined>;
  /** 첫 계약을 승인 업무 없이 만든다. 같은 멱등 키는 같은 파트너를 돌려준다 */
  create(input: PromoterCreateInput, actor: OpsPromoterActor, now: Date, once?: Once | undefined): Promise<PromoterDetail>;
  /**
   * 한 파트너에 열린 변경은 하나다. 지금 계약이 없거나 열린 변경이 있으면 그 뜻을 돌려준다.
   * `once`가 있으면 예약과 멱등 기록을 같은 트랜잭션에 쓰고, `render`가 처음 응답 JSON을 만든다. 같은 키 재요청은 그 JSON을 돌려준다.
   */
  reserveChange(promoterId: string, approvalId: string, requested: ContractTerms, now: Date, once?: Once | undefined, render?: (r: ReservedContractChange) => string): Promise<ReserveChangeResult>;
  /** 반려·철회·실패로 예약을 푼다. 같은 승인 ID가 아니면 아무것도 하지 않는다. `once`가 있으면 그 멱등 기록도 지워 재시도를 받는다 */
  clearPending(promoterId: string, approvalId: string, once?: Once | undefined): Promise<void>;
  /** 승인된 변경을 같은 승인 ID로 한 번만 적용한다. 바꿀 칸만 받아 지금 값 위에 덮는다. 지금 값이 그 사이 바뀌었으면 'conflict'다 */
  applyChange(promoterId: string, approvalId: string, requested: Partial<ContractTerms>, approvedAt: Date, approverId: string): Promise<{ kind: 'applied' | 'already'; validFrom: Date } | 'not-found' | 'conflict'>;
  /** 파트너사 상호만(계약이 없으면 undefined). 관제 목록과 같은 값이다 */
  summary(promoterId: string): Promise<PromoterSummary | undefined>;
  /** 그 파트너의 지금 계약 수수료율. 계약이 없으면 undefined(임의 1000bp를 만들지 않는다) */
  currentCommissionRateBp(promoterId: string): Promise<number | undefined>;
  /**
   * 판매자 정보 변경 요청을 승인(APPLIED)·반려(REJECTED)한다. 요청 행과 promoter 행을 잠그고,
   * 같은 결정 재요청은 처음 결정 시각으로 같은 결과를 돌려준다(도메인 planSellerChangeDecision).
   * 없는 파트너·요청이거나 다른 파트너의 요청이면 'not-found'다.
   */
  decideSellerChange(q: SellerChangeDecisionWrite): Promise<SellerChangeDecisionOutcome>;
  /** 사업자 확인을 남긴다. 파트너사 행을 잠그고 본 값과 저장된 값을 견준다(도메인 assertSeenBusiness). 없는 파트너면 'not-found'다 */
  verifyBusiness(q: BusinessVerificationWrite): Promise<BusinessVerificationDone | 'not-found'>;
  /**
   * ops 감사로 아직 보내지 못한 결정(결정 시각이 있고 보낸 시각·영구 실패 시각이 빈 행)을 결정 시각·요청 ID 차례로 limit개(F-07-9-audit).
   * 검토 중 요청은 없다
   */
  listUnsentSellerChangeAudits(limit: number): Promise<DecidedSellerChange[]>;
  /** 결정된 요청 하나와 감사 보내기 상태. 없거나 아직 검토 중이면 undefined */
  findSellerChangeAudit(requestId: string): Promise<SellerChangeAuditState | undefined>;
  /** 보낸 시각을 채운다. 이미 찼으면 바꾸지 않는다(처음 값만, 조건부 갱신) */
  markSellerChangeAuditSent(requestId: string, at: Date): Promise<void>;
  /**
   * 거절 한 번을 센다(도메인 nextSellerChangeAuditRefusal). 3번째면 영구 실패 시각을 `at`으로 채운다.
   * 그 사이 보냈거나 이미 영구 실패면 세지 않고 지금 값을 돌려준다
   */
  recordSellerChangeAuditRefusal(requestId: string, at: Date): Promise<{ refusedCount: number; failed: boolean }>;
  /** 지표 원천: 영구 실패 행 수와 가장 오래된 미전송 결정 시각 */
  sellerChangeAuditBacklog(): Promise<SellerChangeAuditBacklog>;
}

/** ops 감사 받기의 거절 까닭(202 accepted:false·400·422, guidelines §8.1). 그 밖의 실패는 일시 실패다 */
export type SellerChangeAuditRefusal = 'NOT_ACCEPTED' | 'HTTP_400' | 'HTTP_422';

/** ops 감사 받기가 본문을 거절했다(다시 보내도 같은 답일 것이라 센다) */
export class SellerChangeAuditRefused extends Error {
  constructor(readonly refusal: SellerChangeAuditRefusal) {
    super(`ops 감사 받기가 거절했다(${refusal})`);
    this.name = 'SellerChangeAuditRefused';
  }
}

/** core-svc → ops-svc 감사 기록 받기(`POST /internal/v1/ops/audit-records`, ADR-0341 결정 7) */
export interface SellerChangeAuditSink {
  /** 2xx이고 accepted가 참이면 끝. 거절은 SellerChangeAuditRefused, 그 밖(무응답·시간 초과·연결·401·429·5xx)은 다른 Error */
  send(record: SellerChangeAuditRecord | ScaleChangeAuditRecord | OpenDelayAuditRecord | ExtraOpenAuditRecord): Promise<void>;
}

/** core-svc가 ops-svc의 내부 승인 생성 경로를 부른다. 같은 승인 ID 재호출은 같은 답이다 */
export interface OpsApprovalClient {
  createContractTermsChange(input: {
    approvalId: string;
    promoterId: string;
    requestedBy: OpsPromoterActor;
    reasonText: string;
    current: ContractTerms & { validFrom: string };
    requested: ContractTerms;
  }): Promise<{ approvalId: string; status: string; requestedAt: string }>;
}

export const PROMOTER_STORE = Symbol('PROMOTER_STORE');
export const OPS_APPROVAL_CLIENT = Symbol('OPS_APPROVAL_CLIENT');
export const SELLER_CHANGE_AUDIT_SINK = Symbol('SELLER_CHANGE_AUDIT_SINK');
/**
 * 계약 변경 요청의 멱등 범위(계정이 아니라 작업). 콘솔은 같은 키를 다른 운영자 계정으로 다시 보낼 수 있고,
 * 그 재시도도 처음 202를 그대로 받아야 한다(RV-03). `idempotency_record.account_ref`에 이 값을 쓴다.
 */
export const CONTRACT_CHANGE_IDEMPOTENCY_SCOPE = 'ops-contract-change';
/** ops DB를 쓰지 않는 메모리 조립에서도 같은 저장소를 쓴다(시험 대역) */
export const COMMISSION_RATE_FALLBACK = Symbol('COMMISSION_RATE_FALLBACK');

export type { ContractTermsChange, PromoterContractPeriod, PromoterDetail, PromoterPage, PromoterSummary };
