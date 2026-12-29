// 판매 승인 요청에 적힌 판매자 정보를 저장된 값과 견준다(ADR-0665 결정 4).
// 비어 있던 칸은 바로 채우고, 이미 있는 값과 다르면 관제가 검토할 변경 요청으로 만든다. 순수 함수만 둔다.
import type { SellerRow } from './event-detail.js';
import type { SellerInfoInput } from './sale-review.js';
import { businessNoLooksValid, formatBusinessRegNo, isSameSellerValue, SELLER_PROFILE_FIELDS, sellerChangeInvalid, type SellerChangeItem, type SellerProfileField, SellerProfileProblem, storedItems, type StoredSellerChange, validateSellerChange } from './seller-profile.js';

/** 저장된 판매자 정보와 검토 중인 변경 요청(없으면 null) */
export interface SaleReviewSeller {
  seller: SellerRow;
  /** seller_profile_change.changes 원본 */
  openChange: unknown;
}

export interface SaleReviewSellerPlan {
  /** promoter에 바로 쓸 칸. 비어 있던 칸과, 변경 요청에 담을 수 없는 신고 면제 사유뿐이다 */
  fill: Partial<SellerRow>;
  /** 새로 만들 변경 요청. 다른 값이 없거나 같은 값이 이미 검토 중이면 undefined */
  change: StoredSellerChange | undefined;
  /** 검토를 거친 저장된 값에 fill을 채운 결과. 지급대행 등록이 쓴다 */
  effective: SellerRow;
}

const isBlank = (value: string | null): boolean => value === null || value.trim() === '';

/** 신고번호와 면제 사유 가운데 꼭 하나가 온다(validateSaleReviewRequest). 이미 있는 신고번호와 다른 번호는 여기서 다루지 않는다 */
function reportFill(stored: SellerRow, input: SellerInfoInput): Partial<SellerRow> {
  const exemptionBasis = input.exemptionBasis?.trim();
  // 면제로 바꾸면 신고번호를 비운다. 변경 요청은 값을 비우는 일과 면제 사유를 담지 못한다(ADR-0665 '남는 일')
  if (exemptionBasis) return isBlank(stored.mailOrderReportNo) && stored.exemptionBasis === exemptionBasis ? {} : { exemptionBasis, mailOrderReportNo: null };
  const isFirstReport = isBlank(stored.mailOrderReportNo) && isBlank(stored.exemptionBasis);
  return isFirstReport ? { mailOrderReportNo: input.mailOrderReportNo!.trim() } : {};
}

/** 비어 있던 칸에 저장할 꼴. 번호는 숫자 10자리만 받아 000-00-00000으로 맞춘다 */
function filledValue(field: SellerProfileField, value: string): string {
  if (field !== 'businessRegNo') return value;
  if (!businessNoLooksValid(value)) throw sellerChangeInvalid('사업자등록번호는 숫자 10자리여야 합니다');
  return formatBusinessRegNo(value);
}

/** 검토 중인 요청이 이 값들을 이미 담고 있는가 */
const isAlreadyInReview = (items: readonly SellerChangeItem[], openChange: unknown): boolean => {
  const open = storedItems(openChange);
  return items.every((item) => open.some((o) => o.field === item.field && isSameSellerValue(item.field, o.newValue, item.newValue)));
};

/** @throws SellerProfileProblem 409 seller-change-pending(내용이 다른 요청이 검토 중), 422 seller-change-invalid(변경 요청의 형식에 맞지 않음) */
export function planSaleReviewSeller({ seller: stored, openChange }: SaleReviewSeller, input: SellerInfoInput): SaleReviewSellerPlan {
  const fill: Partial<SellerRow> = reportFill(stored, input);
  const items: SellerChangeItem[] = [];
  for (const field of SELLER_PROFILE_FIELDS) {
    const value = input[field]?.trim();
    if (value === '' && field !== 'mailOrderReportNo') throw sellerChangeInvalid('판매자 정보에 공백만 있는 칸이 있습니다');
    if (!value || field in fill || isSameSellerValue(field, stored[field], value)) continue;
    if (isBlank(stored[field]) && field !== 'mailOrderReportNo') fill[field] = filledValue(field, value);
    else items.push({ field, newValue: value });
  }
  const effective = { ...stored, ...fill };
  if (items.length === 0 || (openChange !== null && isAlreadyInReview(items, openChange))) return { fill, change: undefined, effective };
  if (openChange !== null) throw new SellerProfileProblem('seller-change-pending', 409, '이미 검토 중인 변경 요청이 있습니다');
  return { fill, change: validateSellerChange({ changes: items }, stored).stored, effective };
}
