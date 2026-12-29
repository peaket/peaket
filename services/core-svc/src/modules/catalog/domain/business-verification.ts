// 사업자 확인의 규칙(SCR-065, ADR-0665). 운영자가 사업자등록증과 대조한 세 값과, 그 값이 바뀌었는지를 한곳에서 정한다.
// 순수 함수만 둔다(프레임워크·플랫폼 형 없음).
import type { SellerRow } from './event-detail.js';
import { IDENTITY_REVIEW_FIELDS, isSameSellerValue, SellerProfileProblem } from './seller-profile.js';

/** 운영자가 화면에서 보고 대조한 세 값 */
export interface SeenBusiness {
  businessRegNo: string;
  legalName: string;
  representative: string;
}

/** 누가 언제 확인했는지. 누가 했는지 남기기 전의 확인은 verifiedBy가 null이다 */
export interface BusinessVerification {
  verifiedAt: Date;
  verifiedBy: string | null;
}

/** 확인한 세 값 가운데 하나라도 달라졌는가. 앞뒤 공백과 번호의 하이픈만 다른 것은 같은 값이다 */
export const hasVerifiedInfoChanged = (before: SellerRow, after: SellerRow): boolean => IDENTITY_REVIEW_FIELDS.some((field) => !isSameSellerValue(field, before[field], after[field]));

/** 저장된 세 값이 모두 있고 운영자가 본 값과 같은가. 아니면 422·409를 던진다 */
export function assertSeenBusiness(stored: SellerRow, seen: SeenBusiness): void {
  if (IDENTITY_REVIEW_FIELDS.some((field) => !stored[field]?.trim())) {
    throw new SellerProfileProblem('business-info-incomplete', 422, '사업자등록번호·상호·대표자가 모두 있어야 확인할 수 있습니다');
  }
  if (hasVerifiedInfoChanged(stored, { ...stored, ...seen })) {
    throw new SellerProfileProblem('business-info-changed', 409, '그 사이 사업자 정보가 바뀌었습니다');
  }
}
