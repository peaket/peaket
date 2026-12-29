// 판매자 정보 변경 요청의 값·검사(openapi SellerChangeRequest, createPartnerSellerProfileChangeRequest, F-07-3).
// 지금 값은 promoter에 두고 요청만 seller_profile_change에 쌓는다. 파일은 받지 않고 근거 서류 참조값만 받는다.
// 순수 함수만 둔다(프레임워크·플랫폼 형 없음).
import type { SellerRow } from './event-detail.js';

export const SELLER_PROFILE_FIELDS = ['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo'] as const;
export type SellerProfileField = (typeof SELLER_PROFILE_FIELDS)[number];

export const SELLER_CHANGE_MAX_ITEMS = 7;
export const SELLER_EVIDENCE_MAX = 500;
const FIELD_MAX: Record<SellerProfileField, number> = {
  legalName: 200,
  representative: 100,
  address: 200,
  phone: 30,
  email: 254,
  businessRegNo: 20,
  mailOrderReportNo: 100,
};

export interface SellerChangeItem {
  field: SellerProfileField;
  newValue: string;
}

export interface SellerChangeRequestInput {
  changes: readonly SellerChangeItem[];
  evidenceRef?: string;
}

/** 저장 모양(docs/data.md seller_profile_change.changes jsonb). 근거 서류 참조를 같은 값에 둔다. */
export interface StoredSellerChange {
  items: SellerChangeItem[];
  evidenceRef?: string;
}

/** openapi SellerChangeRequestState. 검토 중 요청 하나를 그대로 답한다. */
export interface SellerChangeState {
  requestId: string;
  status: 'IN_REVIEW' | 'APPLIED' | 'REJECTED';
  fields: string[];
  requestedAt: string;
  identityReviewRequired: boolean;
}

/** openapi SellerChangeSummary. 검토 중 요청의 바꿀 값과 근거 서류 참조를 함께 답한다(F-07-9). */
export interface SellerChangeSummaryState extends SellerChangeState {
  changes: SellerChangeItem[];
  evidenceRef?: string;
}

/** 이 가운데 하나라도 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인한다(ADR-0066 결정 12). 사업자 확인도 이 세 값을 본 것이다(ADR-0665 결정 3·5). */
export const IDENTITY_REVIEW_FIELDS = ['legalName', 'representative', 'businessRegNo'] as const satisfies readonly SellerProfileField[];
export const needsIdentityReview = (field: SellerProfileField): boolean => (IDENTITY_REVIEW_FIELDS as readonly SellerProfileField[]).includes(field);

// ---- 운영자 검토(APPLIED/REJECTED, F-07-9 남은 T2) ----
// 공개 계약(openapi)에 운영자 검토 경로가 아직 없어 받는 층은 두지 않는다. 규칙만 순수 함수로 두어
// 계약이 정해진 뒤 저장소·화면이 같은 판정을 쓰게 한다. 2인 규칙은 계획·정본에 없다(POL-038 ⑨는 계약 조건 변경만).

/** 검토 결정(openapi SellerChangeRequestState.status의 APPLIED·REJECTED). */
export type SellerChangeDecision = 'APPLIED' | 'REJECTED';

/** 반려할 때 고르는 사유 범주. 파트너에게 보이는 글은 settlement §6 표가 정본이다(ADR-0460 결정 1). */
export const SELLER_REJECTION_CATEGORIES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'] as const;
export type SellerRejectionCategory = (typeof SELLER_REJECTION_CATEGORIES)[number];

/** openapi SellerChangeOutcome. 파트너에게 보일 결정 하나의 여섯 칸이다(ADR-0460 결정 2). */
export interface SellerChangeOutcome {
  requestId: string;
  status: SellerChangeDecision;
  fields: string[];
  requestedAt: string;
  decidedAt: string;
  /** 저장된 범주 그대로다(이 판이 모르는 값도 좁히지 않는다, ADR-0460 결정 5). 승인과 범주를 두기 전의 옛 반려는 null */
  reasonCategory: string | null;
}

/** 반려·승인 사유의 최대 길이. 계약 조건 변경의 2,000자와 달리 판매자 정보는 500자로 둔다. */
export const SELLER_DECISION_REASON_MAX = 500;

/** 판매자 정보 검토 역할(d5 §7.13·§3.3). CS 두 역할과 viewer는 읽기만 한다. */
export const SELLER_REVIEW_ROLES = ['operator', 'commander'] as const;

export interface SellerChangeReviewer {
  accountId: string;
  /** operator·commander만 결정할 수 있다. */
  role: string;
}

export interface SellerChangeDecisionInput {
  requestId: string;
  /** 저장된 요청의 지금 상태. IN_REVIEW여야 결정한다. */
  status: string;
  /** 저장된 changes jsonb(`{ items, evidenceRef? }`). */
  changes: unknown;
  /** 지금 promoter 값. APPLIED면 이 값 위에 덮는다. */
  current: SellerRow;
  decision: SellerChangeDecision;
  reason: string;
  /** 반려면 하나가 있어야 하고 승인이면 없어야 한다. */
  reasonCategory?: SellerRejectionCategory | null;
  reviewer: SellerChangeReviewer;
  now: Date;
  /** 이미 결정된 요청을 같은 결정으로 다시 부를 때의 결정 시각(없으면 now). */
  decidedAt?: Date | null;
  /** 이미 결정된 요청을 같은 결정으로 다시 부를 때 저장된 결정 사유(없으면 이번 사유). 응답을 처음과 같게 만든다. */
  decidedReason?: string | null;
  /** 이미 결정된 요청에 저장된 사유 범주. 같은 결정을 다시 받으면 이번 범주가 아니라 이 값을 그대로 답한다. */
  decidedReasonCategory?: string | null;
}

export interface SellerChangeDecisionResult {
  /** decided: 이번에 바꿨다. already: 같은 결정을 다시 받아 처음 결과를 그대로 답한다. */
  kind: 'decided' | 'already';
  requestId: string;
  status: SellerChangeDecision;
  decidedAt: Date;
  reviewer: SellerChangeReviewer;
  reason: string;
  /** 저장된(또는 이번에 저장할) 반려 사유 범주. 승인과 범주가 없는 옛 반려는 null */
  reasonCategory: string | null;
  /** APPLIED면 실제로 덮은 칸, REJECTED면 빈 배열. */
  fields: SellerProfileField[];
  /** APPLIED면 바꿀 칸. 저장소가 promoter에 덮는다. */
  patch: Partial<Pick<SellerRow, SellerProfileField>>;
  /** 결정 뒤 promoter 값. APPLIED면 새 값, REJECTED면 지금 값. */
  seller: SellerRow;
}

/** 판매자 정보 검토는 operator·commander만 한다(ASVS 8.2.3, d5 §7.13). */
export function assertSellerReviewer(role: string): void {
  if (!(SELLER_REVIEW_ROLES as readonly string[]).includes(role)) {
    throw new SellerProfileProblem('seller-review-role-required', 403, '판매자 정보를 검토할 수 없는 역할입니다');
  }
}

/** 승인·반려 사유는 비울 수 없고 500자 이하다. 앞뒤 공백은 지운다. */
export function validateSellerDecisionReason(reason: string): string {
  const text = reason.trim();
  if (text.length < 1) throw new SellerProfileProblem('seller-change-reason-required', 422, '판매자 정보 변경을 승인하거나 반려한 사유를 적어 주세요');
  if (text.length > SELLER_DECISION_REASON_MAX) throw new SellerProfileProblem('seller-change-reason-required', 422, `사유는 ${SELLER_DECISION_REASON_MAX}자 이하여야 합니다`);
  return text;
}

/** 반려에는 사유 범주가 하나 있고 승인에는 없다(settlement §6, ADR-0460 결정 1). */
function validateRejectionCategory(decision: SellerChangeDecision, category: SellerRejectionCategory | null): SellerRejectionCategory | null {
  if ((decision === 'REJECTED') !== (category !== null)) {
    throw new SellerProfileProblem('seller-change-category-invalid', 422, '반려에는 사유 범주를 하나 고르고, 승인에는 고르지 않습니다');
  }
  return category;
}

/** 저장된 변경 항목을 promoter에 덮을 칸으로 바꾼다. 저장 때 검사를 마쳤어도 옛 행을 믿지 않고 모양을 다시 본다. */
export function appliedSellerPatch(items: readonly SellerChangeItem[]): Partial<Pick<SellerRow, SellerProfileField>> {
  const patch: Partial<Pick<SellerRow, SellerProfileField>> = {};
  for (const item of items) {
    if (!isSellerField(item.field)) continue;
    const value = item.newValue.trim();
    if (value.length < 1 || value.length > FIELD_MAX[item.field]) throw sellerChangeInvalid(`${item.field} 값의 길이가 맞지 않습니다`);
    patch[item.field] = value;
  }
  if (Object.keys(patch).length === 0) throw sellerChangeInvalid('바꿀 수 있는 항목이 없습니다');
  return patch;
}

/**
 * 검토 결정을 판정한다. 상태 전이는 IN_REVIEW → APPLIED|REJECTED 한 번뿐이고,
 * 같은 결정을 다시 받으면 처음 결정 시각으로 같은 결과를 답한다(멱등). 다른 결정은 저장된 상태와 범주를 실은 409다.
 * 범주는 이미 결정된 요청을 가른 뒤에 본다: 범주를 모르는 이전 판 콘솔이 다시 보낸 같은 반려도 처음 결과를 받는다.
 * 저장소는 이 결과의 `patch`를 promoter에, `status`·`decidedAt`을 seller_profile_change에 쓴다.
 */
export function planSellerChangeDecision(input: SellerChangeDecisionInput): SellerChangeDecisionResult {
  assertSellerReviewer(input.reviewer.role);
  const reason = validateSellerDecisionReason(input.reason);
  const items = storedItems(input.changes);
  if (items.length === 0) throw sellerChangeInvalid('변경 항목이 없는 요청은 결정할 수 없습니다');

  if (input.status !== 'IN_REVIEW') {
    if (input.status === input.decision) {
      const patch = input.decision === 'APPLIED' ? appliedSellerPatch(items) : {};
      return {
        kind: 'already',
        requestId: input.requestId,
        status: input.decision,
        decidedAt: input.decidedAt ?? input.now,
        reviewer: input.reviewer,
        reason: input.decidedReason ?? reason,
        reasonCategory: input.decidedReasonCategory ?? null,
        fields: Object.keys(patch) as SellerProfileField[],
        patch,
        seller: input.current,
      };
    }
    // 관제 화면이 먼저 저장된 결정을 알리는 데 쓴다. 저장된 내부 사유와 결정한 사람은 싣지 않는다(계획 §3.6 IR-02)
    throw new SellerProfileProblem('seller-change-decided', 409, '이미 결정된 판매자 정보 변경 요청입니다', undefined, {
      decidedStatus: input.status,
      decidedReasonCategory: input.decidedReasonCategory ?? null,
    });
  }

  const reasonCategory = validateRejectionCategory(input.decision, input.reasonCategory ?? null);
  if (input.decision === 'REJECTED') {
    return {
      kind: 'decided',
      requestId: input.requestId,
      status: 'REJECTED',
      decidedAt: input.now,
      reviewer: input.reviewer,
      reason,
      reasonCategory,
      fields: [],
      patch: {},
      seller: input.current,
    };
  }

  const patch = appliedSellerPatch(items);
  return {
    kind: 'decided',
    requestId: input.requestId,
    status: 'APPLIED',
    decidedAt: input.now,
    reviewer: input.reviewer,
    reason,
    reasonCategory,
    fields: Object.keys(patch) as SellerProfileField[],
    patch,
    seller: { ...input.current, ...patch },
  };
}

export class SellerProfileProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
    readonly detail?: string,
    /** 그 응답에만 싣는 확장 칸(openapi Problem) */
    readonly extensions?: Readonly<Record<string, unknown>>,
  ) {
    super(title);
    this.name = 'SellerProfileProblem';
  }
}

export const sellerChangeInvalid = (detail: string) => new SellerProfileProblem('seller-change-invalid', 422, '판매자 정보 변경 요청을 확인해 주세요', detail);

const isSellerField = (value: string): value is SellerProfileField => (SELLER_PROFILE_FIELDS as readonly string[]).includes(value);

const emailLooksValid = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** 사업자등록번호는 하이픈을 뺀 숫자 10자리다(예 123-45-67890). */
export const businessNoLooksValid = (value: string): boolean => /^\d{3}-?\d{2}-?\d{5}$/.test(value);

/** 숫자 10자리인 사업자등록번호를 저장 꼴(000-00-00000)로 맞춘다. 자릿수는 받는 층이 먼저 본다(ADR-0656) */
export function formatBusinessRegNo(value: string): string {
  const digits = value.replaceAll('-', '');
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

/** 전화번호는 숫자·하이픈·괄호·더하기·공백만 받는다. 형식은 통신사마다 달라 길이만 본다. */
const phoneLooksValid = (value: string): boolean => /^[0-9+()\-\s]+$/.test(value);

/** 같은 값인가. 앞뒤 공백은 빼고, 사업자등록번호는 숫자만 견준다(하이픈을 넣고 뺀 것은 같은 번호다) */
export function isSameSellerValue(field: SellerProfileField, a: string | null, b: string | null): boolean {
  const comparable = (value: string | null): string => (field === 'businessRegNo' ? (value ?? '').replaceAll(/\D/g, '') : (value ?? '').trim());
  return comparable(a) === comparable(b);
}

/**
 * 본문을 검사해 저장할 값과 응답에 실을 상태를 만든다. `current`는 지금 promoter 행이다.
 * 형식 오류·같은 값만 있는 요청은 422다. 계약의 1~7개·정의 밖 필드 검사는 받는 층이 먼저 한다.
 */
export function validateSellerChange(input: SellerChangeRequestInput, current: SellerRow): {
  stored: StoredSellerChange;
  fields: string[];
  identityReviewRequired: boolean;
} {
  if (input.changes.length < 1 || input.changes.length > SELLER_CHANGE_MAX_ITEMS) throw sellerChangeInvalid(`바꿀 항목은 1~${SELLER_CHANGE_MAX_ITEMS}개여야 합니다`);
  const seen = new Set<SellerProfileField>();
  const items: SellerChangeItem[] = [];
  for (const item of input.changes) {
    if (!isSellerField(item.field)) throw sellerChangeInvalid('바꿀 수 없는 항목입니다');
    if (seen.has(item.field)) throw sellerChangeInvalid('같은 항목을 두 번 보낼 수 없습니다');
    seen.add(item.field);
    const value = item.newValue.trim();
    if (value.length < 1 || value.length > FIELD_MAX[item.field]) throw sellerChangeInvalid(`${item.field} 값의 길이가 맞지 않습니다`);
    if (item.field === 'email' && !emailLooksValid(value)) throw sellerChangeInvalid('이메일 형식이 맞지 않습니다');
    if (item.field === 'businessRegNo' && !businessNoLooksValid(value)) throw sellerChangeInvalid('사업자등록번호는 숫자 10자리여야 합니다');
    if (item.field === 'phone' && !phoneLooksValid(value)) throw sellerChangeInvalid('전화번호 형식이 맞지 않습니다');
    items.push({ field: item.field, newValue: item.field === 'businessRegNo' ? formatBusinessRegNo(value) : value });
  }
  if (items.every((item) => isSameSellerValue(item.field, current[item.field], item.newValue))) throw sellerChangeInvalid('지금 값과 같은 값만 있습니다');
  const evidenceRef = input.evidenceRef?.trim();
  if (evidenceRef !== undefined && (evidenceRef.length < 1 || evidenceRef.length > SELLER_EVIDENCE_MAX)) throw sellerChangeInvalid(`근거 서류 참조는 1~${SELLER_EVIDENCE_MAX}자여야 합니다`);
  return {
    stored: { items, ...(evidenceRef ? { evidenceRef } : {}) },
    fields: items.map((item) => item.field),
    identityReviewRequired: items.some((item) => needsIdentityReview(item.field)),
  };
}

/** 저장된 요청을 응답 상태로 푼다. 모양이 깨진 옛 행은 빈 항목으로 읽는다. */
export function sellerChangeState(id: string, changes: unknown, status: string, requestedAt: Date): SellerChangeState {
  const items = storedItems(changes);
  return {
    requestId: id,
    status: status === 'APPLIED' || status === 'REJECTED' ? status : 'IN_REVIEW',
    fields: items.map((item) => item.field),
    requestedAt: requestedAt.toISOString(),
    identityReviewRequired: items.some((item) => needsIdentityReview(item.field)),
  };
}

/** 저장된 요청을 검토 화면용 요약(openapi SellerChangeSummary)으로 푼다. 바꿀 값과 근거 서류 참조를 함께 싣는다. */
export function sellerChangeSummary(id: string, changes: unknown, status: string, requestedAt: Date): SellerChangeSummaryState {
  const evidenceRef = storedEvidenceRef(changes);
  return {
    ...sellerChangeState(id, changes, status, requestedAt),
    changes: storedItems(changes),
    ...(evidenceRef ? { evidenceRef } : {}),
  };
}

/**
 * 저장된 결정 하나 → 파트너에게 보일 여섯 칸(ADR-0460 결정 2). 검토 중이거나 결정 시각이 없으면 null이다.
 * 운영자가 쓴 글·결정한 사람·감사 칸이 나가지 않게 저장소 행을 펼치지 않고 칸마다 새로 만든다.
 */
export function sellerChangeOutcome(row: {
  id: string;
  changes: unknown;
  status: string;
  requestedAt: Date;
  decidedAt: Date | null;
  reasonCategory: string | null;
}): SellerChangeOutcome | null {
  if ((row.status !== 'APPLIED' && row.status !== 'REJECTED') || row.decidedAt === null) return null;
  return {
    requestId: row.id,
    status: row.status,
    fields: storedItems(row.changes).map((item) => item.field),
    requestedAt: row.requestedAt.toISOString(),
    decidedAt: row.decidedAt.toISOString(),
    reasonCategory: row.reasonCategory,
  };
}

/** 저장된 changes jsonb의 근거 서류 참조. 없거나 모양이 다르면 undefined */
export function storedEvidenceRef(changes: unknown): string | undefined {
  if (typeof changes !== 'object' || changes === null) return undefined;
  const evidenceRef = (changes as { evidenceRef?: unknown }).evidenceRef;
  return typeof evidenceRef === 'string' && evidenceRef.trim() !== '' ? evidenceRef : undefined;
}

export function storedItems(changes: unknown): SellerChangeItem[] {
  if (typeof changes !== 'object' || changes === null) return [];
  const items = (changes as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): SellerChangeItem[] => {
    if (typeof item !== 'object' || item === null) return [];
    const o = item as { field?: unknown; newValue?: unknown };
    return typeof o.field === 'string' && isSellerField(o.field) && typeof o.newValue === 'string' ? [{ field: o.field, newValue: o.newValue }] : [];
  });
}
