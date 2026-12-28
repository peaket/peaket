// 현장 확인 건(FLAGGED, SUSPECT·UNDETERMINED)을 남용 표시(ABUSE_FLAG)로 넘기는 값과 포트(GAT-310, ADR-0532, transfer-refund §7.1).
import { randomUUID } from 'node:crypto';
import type { AuditRecord } from '../../audit/index.js';
import type { CsCase, CsCaseOpenInput } from './cs-case.js';

/** 현장 책임자의 확인 결과로 열린 건의 category */
export const ENTRY_REVIEW_CATEGORIES: ReadonlySet<string> = new Set(['SUSPECT', 'UNDETERMINED']);
/** 사람이 현장 확인 건에서 넘긴 남용 표시의 category */
export const ENTRY_SUSPECT_CATEGORY = 'ENTRY_SUSPECT';
/** 넘기는 사유 글자 수 상한(코드 포인트, openapi createOpsCaseAbuseFlagHandover) */
export const HANDOVER_REASON_MAX = 1_000;
/** 남용 표시 상세에 싣는 넘어온 건 수 상한 [가정] */
export const HANDED_OVER_FROM_MAX = 20;

const HANDOVER_KEY_PREFIX = 'abuse-handover:';
/** 넘긴 관계를 cs_case_request에 남기는 열쇠. 현장 확인 건마다 하나라 남용 표시도 하나다 */
export const handoverEventKey = (flaggedCaseId: string): string => `${HANDOVER_KEY_PREFIX}${flaggedCaseId}`;
export const flaggedCaseIdOfKey = (eventKey: string): string | undefined => (eventKey.startsWith(HANDOVER_KEY_PREFIX) ? eventKey.slice(HANDOVER_KEY_PREFIX.length) : undefined);
export const HANDOVER_KEY_PATTERN = `${HANDOVER_KEY_PREFIX}%`;

export const isEntryReviewCase = (c: Pick<CsCase, 'kind' | 'category'>): boolean => c.kind === 'FLAGGED' && ENTRY_REVIEW_CATEGORIES.has(c.category);

export interface GateFlagReviewScan {
  readonly scannedAt: string;
  readonly gateZone: string;
  readonly direction: string;
  readonly method: string;
  readonly result: string;
  readonly reason: string | null;
  readonly keyNumber: number | null;
  readonly inFlag: boolean;
}

/** 사후 검토하는 예외 통과(openapi CsCaseEntryReview.override). 책임자는 그 회차 안의 차례 번호로만 온다 */
export interface GateFlagReviewOverride {
  readonly reason: string | null;
  readonly note: string | null;
  readonly leadNumber: number | null;
  readonly leadPasses: number;
  readonly leadSameReasonPasses: number;
}

/** ticket-svc가 준 대조 자료(openapi CsCaseEntryReview의 AVAILABLE 칸) */
export interface GateFlagReview {
  readonly flagKind: string;
  readonly flagStatus: string;
  readonly note: string | null;
  readonly resolvedAt: string | null;
  readonly ticketId: string;
  readonly eventId: string;
  readonly seatLabel: string;
  readonly gateZone: string;
  readonly ticketStatus: string;
  readonly accountId: string | null;
  readonly scans: readonly GateFlagReviewScan[];
  readonly keys: readonly { readonly number: number; readonly reason: string; readonly registeredAt: string; readonly revokedAt: string | null; readonly byAccount: boolean }[];
  readonly transfers: readonly { readonly status: string; readonly createdAt: string; readonly decidedAt: string | null }[];
  readonly override: GateFlagReviewOverride | null;
}

/** 대조 자료 읽기(ticket-svc GateFlagReviewService). 없는 표시면 undefined, 닿지 못하면 던진다 */
export interface GateFlagReviews {
  get(flagId: string): Promise<GateFlagReview | undefined>;
}

/** 남용 표시의 cs_lead 확인 승인 업무 쪽(investigations 모듈이 구현하고 시작 조립이 꽂는다) */
export interface AbuseConfirmations {
  /** 그 계정이 지금 예매 제한 중인가 */
  restricted(accountId: string, nowMs: number): Promise<boolean>;
  /** 이 남용 표시 건의 승인 업무가 끝났거나 기한이 지나 더 확인할 수 없는가 */
  closed(abuseCaseId: string, nowMs: number): Promise<boolean>;
  /** 건 저장소의 트랜잭션(tx) 안에서 확인 승인 업무를 만든다. 이미 있으면 그대로 둔다 */
  requestIn(tx: unknown, i: { readonly abuseCaseId: string; readonly accountId: string; readonly requestedBy: string; readonly requesterRole: string; readonly reasonText: string; readonly nowMs: number }): Promise<void>;
}

export interface HandoverWrite {
  /** 해결한 현장 확인 건(판 = expectedVersion + 1) */
  readonly resolved: CsCase;
  readonly expectedVersion: number;
  readonly open: CsCaseOpenInput;
  readonly audit: (abuseCase: CsCase) => AuditRecord;
  /** 같은 트랜잭션에서 이어 쓸 것(확인 승인 업무) */
  readonly inTx: (tx: unknown, abuseCase: CsCase) => Promise<void>;
}

export interface AbuseHandoverStore {
  /** 건 해결·남용 표시 건·넘긴 기록·inTx·감사를 한 트랜잭션에 쓴다. 판이 다르면 아무것도 쓰지 않고 undefined */
  handOver(w: HandoverWrite): Promise<{ readonly abuseCase: CsCase; readonly opened: boolean } | undefined>;
  /** 이 현장 확인 건을 넘긴 남용 표시 건 */
  handoverOf(flaggedCaseId: string): Promise<CsCase | undefined>;
  /** 이 남용 표시로 넘어온 현장 확인 건(넘긴 차례) */
  handedOverTo(abuseCaseId: string, limit: number): Promise<CsCase[]>;
}

export const newCaseId = (): string => randomUUID();
