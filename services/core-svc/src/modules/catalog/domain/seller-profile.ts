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

/** 상호·대표자를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인한다(ADR-0066 결정 12). */
export const IDENTITY_REVIEW_FIELDS: readonly SellerProfileField[] = ['legalName', 'representative'];

export class SellerProfileProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
    readonly detail?: string,
  ) {
    super(title);
    this.name = 'SellerProfileProblem';
  }
}

export const sellerChangeInvalid = (detail: string) => new SellerProfileProblem('seller-change-invalid', 422, '판매자 정보 변경 요청을 확인해 주세요', detail);

const isSellerField = (value: string): value is SellerProfileField => (SELLER_PROFILE_FIELDS as readonly string[]).includes(value);

const emailLooksValid = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** 사업자등록번호는 하이픈을 뺀 숫자 10자리다(예 123-45-67890). */
const businessNoLooksValid = (value: string): boolean => /^\d{3}-?\d{2}-?\d{5}$/.test(value);

/** 전화번호는 숫자·하이픈·괄호·더하기·공백만 받는다. 형식은 통신사마다 달라 길이만 본다. */
const phoneLooksValid = (value: string): boolean => /^[0-9+()\-\s]+$/.test(value);

const sameValue = (current: SellerRow, field: SellerProfileField, next: string): boolean => {
  const before = current[field];
  return (before ?? '') === next;
};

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
    items.push({ field: item.field, newValue: value });
  }
  if (items.every((item) => sameValue(current, item.field, item.newValue))) throw sellerChangeInvalid('지금 값과 같은 값만 있습니다');
  const evidenceRef = input.evidenceRef?.trim();
  if (evidenceRef !== undefined && (evidenceRef.length < 1 || evidenceRef.length > SELLER_EVIDENCE_MAX)) throw sellerChangeInvalid(`근거 서류 참조는 1~${SELLER_EVIDENCE_MAX}자여야 합니다`);
  return {
    stored: { items, ...(evidenceRef ? { evidenceRef } : {}) },
    fields: items.map((item) => item.field),
    identityReviewRequired: items.some((item) => IDENTITY_REVIEW_FIELDS.includes(item.field)),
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
    identityReviewRequired: items.some((item) => IDENTITY_REVIEW_FIELDS.includes(item.field)),
  };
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
