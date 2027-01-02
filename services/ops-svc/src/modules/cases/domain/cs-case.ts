// CS 처리함 건 계약(asyncapi support.cases-requested, openapi CsCase, docs/data.md cs_case·cs_case_request, docs/features/transfer-refund.md §7.1).
// F-06-2 GAT-280(ADR-0364): 받는 종류 아홉(결정 4), 종류별 두 기한(결정 2), 배정·판·해결 메모(결정 5), 기한 경보 표시(결정 3).
// 그 뒤 기능이 더한 종류가 있어, 지금 실제로 받는 목록은 아래 ACCEPTED_KINDS가 정본이다(각 줄의 기능·ADR 참고).
import type { AuditRecord } from '../../audit/index.js';

/** 건 종류 전체 목록(닫힌 집합). 받지 않는 종류도 들어 있으니 받는지는 ACCEPTED_KINDS로 본다 */
export const CS_CASE_KINDS = [
  'UNKNOWN_PAYMENT',
  'REFUND_FAILED',
  'FLAGGED',
  'REFUND_ACCOUNT_PENDING',
  'COMPENSATION_PENDING',
  'ABUSE_FLAG',
  'DISPUTE',
  'JUDGEMENT_PENDING',
  'STATEMENT_DISPUTE',
  'SELLER_KYC_REQUIRED',
  'PAYOUT_ERROR',
  'PAYOUT_FAILED',
  'PAYOUT_DELAYED',
  'PORTONE_PAYOUT_EXECUTION',
  'SCANNER_UNREPORTED',
  'KOPIS_REPORT_FAILED',
  'VERIFICATION_APPEAL',
  'APPROVAL_EXECUTION_FAILED',
  'RETURN_DELAYED',
  'MINOR_CONTRACT_CANCEL',
  'INQUIRY',
  'CONTENT_REPORT',
  'RIGHTS_REQUEST',
  'PORTONE_LEDGER_MISMATCH',
  'TICKET_NOT_ISSUED',
  'PG_BALANCE_MISMATCH',
  'APPEAL',
  'FRAUD_OBJECTION_COMPENSATION',
  // 알림 미도달(notify §4.10.1, ADR-0389). 대상 = deliveryId. 기한 1영업일 [가정]
  'NOTIFICATION_UNDELIVERED',
  // payment-svc 대사 미완 결제가 풀린 뒤의 조정 제안(F-07-8 I-05, ADR-0380 결정 7). 대상 = 정산서 ID. 조정 자체는 SETTLEMENT_ADJUSTMENT 2인 승인으로만 적용한다
  'SETTLEMENT_ADJUSTMENT_SUGGESTED',
  // 닫힌 주문에 과금(PRF-175, ADR-0106 결정 3, ADR-0400). 대상 = 주문 ID, category = 과금 사건 종류. 확인 4시간 [가정]
  'CHARGED_ON_CLOSED_ORDER',
] as const;
export type CsCaseKind = (typeof CS_CASE_KINDS)[number];

/**
 * ops-svc가 받는 종류(ADR-0364 결정 4의 아홉과 F-07-5의 정산 이의, F-06-5의 문의). 나머지는 그 건의 상세를 읽을 기능이 더한다
 * (소명 F-06-3·F-06-4, 게시물 신고 LCH-150, 결제 뒤 미발권 BAT-012 등).
 */
export const ACCEPTED_KINDS: ReadonlySet<CsCaseKind> = new Set<CsCaseKind>([
  'REFUND_FAILED',
  'FLAGGED',
  'JUDGEMENT_PENDING',
  'REFUND_ACCOUNT_PENDING',
  'COMPENSATION_PENDING',
  'VERIFICATION_APPEAL',
  'DISPUTE',
  'SCANNER_UNREPORTED',
  // 공연예술통합전산망 1일 전송이 다음 날까지 실패(F-07-16 G-2, transfer-refund §7.1, d5 §7.6).
  // 대상 = `${reportDate}:${eventId}`, category = REPORT_OVERDUE, 기한 없음(next_due_at infinity). 누락분은 다음 날 함께 보낸다
  'KOPIS_REPORT_FAILED',
  'APPROVAL_EXECUTION_FAILED',
  // payment-svc가 이의를 받은 뒤 여는 정산 이의(F-07-5 ADR-0368 결정 5, settlement §4.2)
  'STATEMENT_DISPUTE',
  // payment-svc 토스 지급 쪽 건(F-07-6 ADR-0369 결정 10, settlement §5.2·§5.5·§6·§12). 대상 = 묶음·지급 건·토스 셀러 ID·TOSS:{상점}
  'SELLER_KYC_REQUIRED',
  'PAYOUT_ERROR',
  'PAYOUT_FAILED',
  'PAYOUT_DELAYED',
  'PG_BALANCE_MISMATCH',
  // payment-svc 포트원 지급 쪽 건(F-07-7 ADR-0370 결정 7·8, settlement §5.3). 대상 = 묶음 ID(실행 건)·이체·파트너·정산서·묶음 ID(원장 불일치)
  'PORTONE_PAYOUT_EXECUTION',
  'PORTONE_LEDGER_MISMATCH',
  // payment-svc 대사 미완 결제 풀림의 조정 제안(F-07-8 I-05, ADR-0380 결정 7). 사건 키 reconciliation-resolved:{정산서 ID}:{결제 ID}, 대상 = 정산서 ID
  'SETTLEMENT_ADJUSTMENT_SUGGESTED',
  // 결제 뒤 미발권(F-06-3 IR-11, ADR-0106). 대상 = 주문 ID. 확인 4시간, 시스템 잘못 환불 승인 업무로 닫는다
  'TICKET_NOT_ISSUED',
  // 닫힌 주문에 과금(PRF-175, ADR-0400). purchase-svc가 결과를 보류한 뒤 연다. 대상 = 주문 ID, category = APPROVED·AWAITING_DEPOSIT.
  // 확인 4시간 [가정], TICKET_NOT_ISSUED와 같이 시스템 잘못 환불 승인 업무로 닫는다
  'CHARGED_ON_CLOSED_ORDER',
  // 고객 문의(F-06-5). 대상 = inquiry ID, category = 문의 유형. 답변 3영업일 [가정]
  'INQUIRY',
  // 미성년자 계약 취소(d5 §7.6, transfer-refund §7.1). 문의 유형 MINOR_CONTRACT_CANCEL로 접수한다. 대상 = inquiry ID. 결과 안내 3영업일
  'MINOR_CONTRACT_CANCEL',
  // 소명(F-06-4, transfer-refund §7.1). 대상 = 예매 제한 ID 또는 사건 ID, category = RESTRICTION·FRAUD_CASE. 결과 3영업일 [가정]
  'APPEAL',
  // 알림 미도달(F-06-9 T2, notify §4.10.1). core notify가 영구 반송·스팸 신고·DEAD·EXPIRED 때 연다. 대상 = deliveryId, 기한 1영업일 [가정]
  'NOTIFICATION_UNDELIVERED',
  // 게시물 신고(F-07-10·F-07-11, POL-044, d5 §7.6). core review가 신고 한 건을 같은 후기의 CS 건 하나로 모은다(대상 = 후기 ID)
  'CONTENT_REPORT',
  // 권리 침해 삭제 요청(F-07-10·F-07-11, POL-044, 정보통신망법 §44의2②). 대상 = 후기 ID, '지체 없이'=1영업일 [가정]
  'RIGHTS_REQUEST',
  // 부정 예매 이의 보상(POL-046 ⑦, transfer-refund §7.1). ops-svc 조사 모듈이 우선 구매를 줄 수 없는 표마다 연다. 대상 = 표 ID,
  // category NO_SEAT·ENTRY_STARTED, 결과 3영업일 [가정], 처리는 cs_lead(ADR-0619)
  'FRAUD_OBJECTION_COMPENSATION',
  // 고객 취소 남용 표시(F-06-4 남은 몫, ADR-0422 결정 4, transfer-refund §7.1 '남용 표시'). purchase-svc 릴레이가 보낸다. 대상 = 계정 ID,
  // category CANCEL_COUNT, 확인 1영업일. 건을 처음 열면 남용 제한 쪽이 cs_lead 확인 승인 업무(BOOKING_RESTRICTION)를 만든다(받은 뒤 처리기)
  'ABUSE_FLAG',
  // 굿즈 반품의 도착 확인이 늦은 건(ADR-0073, ADR-0628). core-svc shop이 보낸다. 대상 = 주문 항목 ID, category MERCH_RETURN, 결과 3영업일
  'RETURN_DELAYED',
]);

/** 거절된 매표소 환불(ADR-0690). 건 글에 운영 결제 도구가 물을 번호와 금액이 있다 */
export const WALKUP_REFUND_CATEGORY = 'WALKUP_REFUND';
/** 권한 시간이 끝났는데 끝나지 않은 매표소 판매(ADR-0690). 대상 = 회차 ID */
export const WALKUP_UNSETTLED_CATEGORY = 'WALKUP_UNSETTLED';
/** 종이 표로 접수한 회차 취소 배상(ADR-0691). 대상 = 배상 ID */
export const WALKUP_COMPENSATION_CATEGORY = 'WALKUP_COMPENSATION';

/** 받는 건인가. 결제 상태 불명은 매표소만 보낸다. 온라인 결제의 원천은 아직 없다 */
export const acceptsCase = (kind: CsCaseKind, category: string): boolean => ACCEPTED_KINDS.has(kind) || (kind === 'UNKNOWN_PAYMENT' && category === WALKUP_UNSETTLED_CATEGORY);

/**
 * 문의가 이어진 건(openapi createOpsCaseReply). 답변·진행 경과는 이 세 종류만 받는다.
 * DISPUTE는 문의 유형 SELLER_DISPUTE(category MERCH_RETURN은 굿즈 반품이라 문의가 없다. 판정은 isInquiryCase), MINOR_CONTRACT_CANCEL은 문의 유형 MINOR_CONTRACT_CANCEL로 접수된 건이다.
 */
export const INQUIRY_LINKED_KINDS: ReadonlySet<CsCaseKind> = new Set<CsCaseKind>(['INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL']);

/**
 * 묶어 답할 수 있는 문의 유형(ADR-0709). 자동화된 결정은 그 사람의 결정을 따로 설명해야 하고(개인정보 보호법 §37의2),
 * 분쟁과 미성년자 계약 취소는 건마다 확인하고 기한 안에 결과를 알려야 해서 뺀다. 게시물 조치 이의와 되팔이 신고도 답이 건마다 다르다.
 */
export const GROUP_REPLY_CATEGORIES = ['BOOKING_PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'MERCH', 'OTHER'] as const;
export type GroupReplyCategory = (typeof GROUP_REPLY_CATEGORIES)[number];
export const canGroupReply = (c: Pick<CsCase, 'kind' | 'category'>): boolean => c.kind === 'INQUIRY' && GROUP_REPLY_CATEGORIES.some((category) => category === c.category);

/**
 * 지급·대사·KYC 건(open-items 72번, openapi listOpsCases 설명). CS 담당자(cs_agent·cs_lead)의 목록·상세에 없고(404),
 * operator·commander만 보고 갱신한다(ADR-0364 결정 5)
 */
export const SETTLEMENT_OPS_KINDS: ReadonlySet<CsCaseKind> = new Set<CsCaseKind>([
  'SELLER_KYC_REQUIRED',
  'PAYOUT_ERROR',
  'PAYOUT_FAILED',
  'PAYOUT_DELAYED',
  'PORTONE_PAYOUT_EXECUTION',
  'PORTONE_LEDGER_MISMATCH',
  'PG_BALANCE_MISMATCH',
]);

/**
 * '승인 업무 실행 실패' 건 가운데 운영 쪽(operator·commander) 건의 category(승인 종류, ADR-0364 결정 5, 리뷰 RV-04).
 * 지급 묶음은 지급 건과 같이 operator·commander가 고치고, 관리 역할 변경·계약 조건 변경·부정 예매 조치(FRAUD_ACTION, ADR-0422 결정 1)는
 * 그 승인을 다시 실행하는 commander만 고친다(operator는 보기만). 넷 다 CS 담당자에게는 없는 건과 같은 404다. 그 밖 승인 종류(BOOKING_RESTRICTION 등)는 CS 건이다
 */
export const OPS_APPROVAL_FAILURE_CATEGORIES: ReadonlySet<string> = new Set(['PAYOUT_BATCH', 'COMMANDER_ROLE_CHANGE', 'CONTRACT_TERMS_CHANGE', 'FRAUD_ACTION']);
/** 그 가운데 commander만 고치는 category */
export const COMMANDER_APPROVAL_FAILURE_CATEGORIES: ReadonlySet<string> = new Set(['COMMANDER_ROLE_CHANGE', 'CONTRACT_TERMS_CHANGE', 'FRAUD_ACTION']);

/** 건을 볼 수 있는 역할이면 누구에게나 본문 글(detail)을 싣는 종류. 글을 적는 곳을 하나씩 보고 개인정보·계좌·금액이 없는 것만 넣었다(소유자 결정 D25-8 라6) */
const DETAIL_SHOWN_KINDS: ReadonlySet<CsCaseKind> = new Set<CsCaseKind>(['UNKNOWN_PAYMENT', 'REFUND_ACCOUNT_PENDING', 'NOTIFICATION_UNDELIVERED', 'PAYOUT_DELAYED', 'PORTONE_PAYOUT_EXECUTION', 'PORTONE_LEDGER_MISMATCH']);
/** 정산 조정 제안의 근거 금액(판매 대금·환급액·순액)을 보는 역할(소유자 결정 D25-31). cs_agent도 이 건을 열지만 금액은 받지 않는다 */
const ADJUSTMENT_AMOUNT_ROLES: ReadonlySet<string> = new Set(['cs_lead', 'operator', 'commander']);

/** 거절된 매표소 환불의 번호와 금액을 보는 역할. 운영 결제 도구로 넘기는 사람들이다 */
const WALKUP_REFUND_DETAIL_ROLES: ReadonlySet<string> = new Set(['cs_lead', 'operator', 'commander']);

/** 부정 예매 이의 보상은 사건 번호가 든 글을 처리자에게만 보인다 */
const COMPENSATION_DETAIL_ROLES: ReadonlySet<string> = new Set(['cs_lead', 'commander']);

/** 그 역할의 상세에 싣는 본문 글(openapi CsCaseDetail.detail). 모르는 종류와 모르는 역할에는 싣지 않는다 */
export function detailFor(c: Pick<CsCase, 'kind' | 'detail'> & Partial<Pick<CsCase, 'category'>>, role: string): { readonly detail?: string } {
  const roles = c.category === WALKUP_REFUND_CATEGORY ? WALKUP_REFUND_DETAIL_ROLES : c.kind === 'SETTLEMENT_ADJUSTMENT_SUGGESTED' ? ADJUSTMENT_AMOUNT_ROLES : c.kind === 'FRAUD_OBJECTION_COMPENSATION' ? COMPENSATION_DETAIL_ROLES : undefined;
  const shown = roles ? roles.has(role) : DETAIL_SHOWN_KINDS.has(c.kind);
  return shown && c.detail !== null ? { detail: c.detail } : {};
}

/** operator·commander의 건인가(지급·대사·KYC 건과 운영 쪽 승인 업무 실행 실패 건). CS 담당자에게는 없는 건이다 */
export function isOpsSideCase(c: Pick<CsCase, 'kind' | 'category'>): boolean {
  return SETTLEMENT_OPS_KINDS.has(c.kind) || (c.kind === 'APPROVAL_EXECUTION_FAILED' && OPS_APPROVAL_FAILURE_CATEGORIES.has(c.category));
}

/** commander만 고치는 건인가 */
export function isCommanderOnlyCase(c: Pick<CsCase, 'kind' | 'category'>): boolean {
  return c.kind === 'APPROVAL_EXECUTION_FAILED' && COMMANDER_APPROVAL_FAILURE_CATEGORIES.has(c.category);
}

export const CS_CASE_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED'] as const;
export type CsCaseStatus = (typeof CS_CASE_STATUSES)[number];

/** 해결 메모 글자 수 상한(코드 포인트, data.md cs_case.result_note) */
export const RESULT_NOTE_MAX = 2_000;
/** 건 요청 eventKey 글자 수 상한(cs_case_request.event_key CHECK) */
export const EVENT_KEY_MAX = 200;
/** 건 본문 글(detail) 글자 수 상한(코드 포인트, ops 0032 cs_case_detail_check, F-07-7 ADR-0370 결정 7) */
export const CASE_DETAIL_MAX = 2_000;

/** asyncapi support.cases-requested의 본문(개인정보·본문 없이 ID와 종류만) */
export interface CaseRequested {
  readonly eventKey: string;
  readonly kind: CsCaseKind;
  readonly sourceId: string;
  readonly category: string;
  readonly followUp?: boolean | undefined;
  readonly hold?: boolean | undefined;
  readonly createdAt: string;
  /** 기한을 세는 시작 시각(없으면 createdAt, ADR-0364 결정 2) */
  readonly dueBaseAt?: string | undefined;
  /** 건 본문 글(선택, 1~2,000자, F-07-7). 뺀 정산서·사유 등 ID와 종류만 싣는다. 처음 연 건에만 남는다 */
  readonly detail?: string | undefined;
  /** 처음 맡을 관리 계정(선택, 소명 FRAUD_CASE의 조사관). 내부 HTTP로만 받는다(R-T32 ④) */
  readonly assignee?: string | undefined;
  /** 그 건이 난 회차(ADR-0726). 모르면 없다 */
  readonly eventId?: string | undefined;
}

export interface CsCase {
  readonly caseId: string;
  readonly kind: CsCaseKind;
  readonly targetRef: string;
  readonly status: CsCaseStatus;
  readonly createdAtMs: number;
  /** 건 요청의 category. 없으면 빈 글 */
  readonly category: string;
  readonly progressDueAtMs: number | null;
  readonly resultDueAtMs: number | null;
  /** 담당 관리 계정 ID */
  readonly assignee: string | null;
  /** 판 번호(상태·결과·배정이 바뀔 때마다 1 오른다). 새 건은 1 */
  readonly version: number;
  readonly resultNote: string | null;
  readonly resolvedAtMs: number | null;
  readonly updatedAtMs: number;
  /** 기한 1영업일 전 경보를 연 마지막 기한 값(data.md due_soon_alerted_for) */
  readonly dueSoonAlertedForMs: number | null;
  /** 기한 넘김 경보를 연 마지막 기한 값(data.md overdue_alerted_for) */
  readonly overdueAlertedForMs: number | null;
  /** 처음 연 건 요청의 본문 글(ops 0032). 없으면 null */
  readonly detail: string | null;
}

/** 이른 기한(data.md next_due_at). 기한이 없으면 null('infinity') */
export function nextDueOf(c: Pick<CsCase, 'progressDueAtMs' | 'resultDueAtMs'>): number | null {
  const ds = [c.progressDueAtMs, c.resultDueAtMs].filter((d): d is number => d !== null);
  return ds.length === 0 ? null : Math.min(...ds);
}

/** 새 건을 여는 값 */
export interface CsCaseOpenInput {
  readonly caseId: string;
  readonly kind: CsCaseKind;
  readonly targetRef: string;
  readonly nowMs: number;
  readonly category?: string;
  readonly progressDueAtMs?: number | null;
  readonly resultDueAtMs?: number | null;
  /** 건 본문 글(선택). 새 건을 열 때만 남고 열린 건이 있으면 버린다 */
  readonly detail?: string | null;
  /** 처음 맡을 관리 계정(선택). 소명 FRAUD_CASE는 그 사건의 조사관을 넘긴다(R-T32 ④) */
  readonly assignee?: string | null;
  /** 그 건이 난 회차(선택). 이미 열린 건에 회차가 비었으면 채운다. 회차 집계(ops-records)만 읽어 건의 화면 값에는 없다 */
  readonly eventId?: string;
}

/** 새 건 값(메모리·DB 저장소가 같은 기본값을 쓴다) */
/** 회차 취소 확정 때 이미 공제하고 나간 취소의 차액(REFUND_FAILED의 분류) */
export const DEDUCTION_GAP_CATEGORY = 'DEDUCTION_GAP';

/**
 * 같은 대상의 열린 건이 있어도 따로 여는 건인가. 조정 제안은 결제마다, 공제 차액은 같은 취소의 환급 실패와 할 일이 달라 나눈다(소유자 결정 D25-8 라6).
 * 두 번 열리는 것은 eventKey가 막는다
 */
export const opensOwnCase = (i: Pick<CsCaseOpenInput, 'kind' | 'category'>): boolean => i.kind === 'SETTLEMENT_ADJUSTMENT_SUGGESTED' || (i.kind === 'REFUND_FAILED' && i.category === DEDUCTION_GAP_CATEGORY);

export function newCsCase(i: CsCaseOpenInput): CsCase {
  return {
    caseId: i.caseId,
    kind: i.kind,
    targetRef: i.targetRef,
    status: 'OPEN',
    createdAtMs: i.nowMs,
    category: i.category ?? '',
    progressDueAtMs: i.progressDueAtMs ?? null,
    resultDueAtMs: i.resultDueAtMs ?? null,
    assignee: i.assignee ?? null,
    version: 1,
    resultNote: null,
    resolvedAtMs: null,
    updatedAtMs: i.nowMs,
    dueSoonAlertedForMs: null,
    overdueAlertedForMs: null,
    detail: i.detail ?? null,
  };
}

/** 건 요청 하나의 결과. opened 새 건, existing 같은 (종류, 대상)의 열린 건, duplicate 이미 받은 eventKey */
export type CsCaseReceiveResult = 'opened' | 'existing' | 'duplicate';

/** 목록 조건(정렬은 next_due_at·caseId 차례, 기한 없는 건은 끝) */
export interface CsCaseListQuery {
  readonly statuses: readonly CsCaseStatus[];
  /** 이 종류만(없으면 전부) */
  readonly kinds?: readonly CsCaseKind[];
  /** 이 종류는 뺀다(CS 담당자의 지급·대사·KYC 건) */
  readonly excludeKinds?: readonly CsCaseKind[];
  /** 이 종류의 이 category들은 뺀다(CS 담당자의 운영 쪽 승인 업무 실행 실패 건) */
  readonly excludeCategories?: { readonly kind: CsCaseKind; readonly categories: readonly string[] };
  /** 이른 기한이 이 시각 이하인 건만(기한 없는 건은 빠진다) */
  readonly dueAtOrBeforeMs?: number;
  /** 이 (이른 기한, ID) 다음부터. nextDueMs null은 기한 없음('infinity') */
  readonly after?: { readonly nextDueMs: number | null; readonly caseId: string };
  readonly limit: number;
}

/** 목록 정렬 비교(next_due_at·id, 기한 없음은 끝). 메모리 저장소와 커서가 쓴다 */
export function compareByDue(a: { nextDueMs: number | null; caseId: string }, b: { nextDueMs: number | null; caseId: string }): number {
  const da = a.nextDueMs ?? Number.POSITIVE_INFINITY;
  const db = b.nextDueMs ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da < db ? -1 : 1;
  return a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : 0;
}

export interface CsCaseStore {
  /** 같은 kind·targetRef의 열린 건이 있으면 그것을 돌려준다(멱등). eventKey 기록 없이 연다 */
  open(input: CsCaseOpenInput): Promise<CsCase>;
  /**
   * 건 요청을 받는다(한 트랜잭션): eventKey를 이미 받았으면 그 건(duplicate, 해결된 건이어도 새 건을 열지 않는다),
   * 아니면 같은 (종류, 대상)의 열린 건(existing)이나 새 건(opened)을 돌려주고 eventKey를 cs_case_request에 한 번 적는다
   */
  receive(input: CsCaseOpenInput & { readonly eventKey: string }): Promise<{ result: CsCaseReceiveResult; case: CsCase }>;
  find(caseId: string): Promise<CsCase | undefined>;
  /** 같은 (종류, 대상)의 열린 건 */
  findOpen(kind: CsCaseKind, targetRef: string): Promise<CsCase | undefined>;
  /** 이 대상들의 열린 건(차례는 정하지 않는다) */
  openByTargets(kind: CsCaseKind, targetRefs: readonly string[]): Promise<CsCase[]>;
  list(q: CsCaseListQuery): Promise<CsCase[]>;
  /** 끝나지 않은 건을 종류마다 센다(그 종류의 열린 건이 없으면 싣지 않는다) */
  countOpen(kinds: readonly CsCaseKind[]): Promise<ReadonlyMap<CsCaseKind, number>>;
  /** 판 조건부 갱신(next.version = expectedVersion + 1). 감사 기록은 같은 트랜잭션에 쓴다. 판이 다르면 false */
  update(next: CsCase, expectedVersion: number, audit?: AuditRecord): Promise<boolean>;
  /** 경보를 연 기한 값을 적는다(판은 바꾸지 않는다) */
  markAlerted(caseId: string, marks: { readonly dueSoonForMs?: number; readonly overdueForMs?: number }): Promise<void>;
  /** 해결됐는데 경보 표시가 남은 건(경보를 풀 대상) */
  resolvedWithAlerts(limit: number): Promise<CsCase[]>;
  /** 경보 표시를 지운다(경보를 푼 뒤) */
  clearAlerted(caseId: string): Promise<void>;
}

/**
 * 실패한 승인 업무의 건(ADR-0364 결정 6). 세 승인 모듈(계약 조건 변경·관리 역할 변경·지급 묶음)이 FAILED·DONE 자리에서 부른다.
 * kind는 승인 종류(건의 category), dueAtMs는 원래 승인 업무의 기한(없으면 null). 실패해도 승인 흐름을 막지 않게 부르는 쪽이 잡는다
 */
export interface ApprovalFailureCases {
  failed(a: { approvalId: string; kind: string; dueAtMs: number | null }, nowMs: number): Promise<void>;
  succeeded(approvalId: string, nowMs: number): Promise<void>;
}

/** 건 지표(transfer-refund §13 'CS 처리함 건' 행). 없으면 세지 않는다 */
export interface CsCaseSignals {
  /** ops_cs_case_requests_total{kind,result} */
  request(kind: string, result: 'opened' | 'existing' | 'duplicate' | 'ignored'): void;
  /** ops_cs_case_open{kind,due_state}: 한 바퀴에서 센 열린 건 수(전체를 다시 쓴다) */
  openCounts(counts: ReadonlyMap<string, number>): void;
  /** ops_cs_case_due_tick_seconds: 알림 작업 한 바퀴가 끝난 시각(초) */
  tickFinished(nowMs: number): void;
}

export interface CsActor {
  readonly accountId: string;
  readonly role: string;
}

/** 배정 대상이 활성 CS 담당자(cs_agent·cs_lead)인지. 확인하지 못하면 던진다(503) */
export interface CsAssigneeDirectory {
  isActiveCsAgent(adminAccountId: string): Promise<boolean>;
}

/**
 * 종류별 상세 칸(F-06-7 추가 검증 이의 등이 더한다, 계획 §12). 건 하나에 상세 객체를 붙인다.
 * 돌려준 칸은 응답에 그대로 더하므로 팬 이름·연락처·계좌를 싣지 않는다
 */
export interface CsCaseDetailReader {
  read(c: CsCase, actor: CsActor): Promise<Record<string, unknown>>;
}

/** 해결한 건의 기한 경보를 푼다(cs-case-deadline-tick.ts). 실패해도 갱신은 그대로이고 배경 작업이 다시 푼다 */
export interface CsCaseAlertRelease {
  release(c: CsCase, nowMs: number): Promise<void>;
}
