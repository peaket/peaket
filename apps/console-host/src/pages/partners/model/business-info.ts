// SCR-065 사업자등록증의 판매자 정보(openapi OpsPromoterBusiness, ADR-0656): 번호 꼴 맞추기와, 받은 정보가 갖춰졌는지.
import type { PromoterDetail } from './promoter-queries';

/** 숫자만 남겨 000-00-00000 꼴로 끊는다. 입력하는 도중의 값에도 쓴다 */
export function formatBusinessRegNo(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 10);
  return [digits.slice(0, 3), digits.slice(3, 5), digits.slice(5)].filter(Boolean).join('-');
}

/** 숫자 10자리를 다 적었는가. 마지막 자리 검산은 하지 않는다(ADR-0656 결정 2) */
export const isBusinessRegNo = (value: string): boolean => /^\d{3}-\d{2}-\d{5}$/.test(value);

/** 계약한 사업자를 가릴 수 있는가. 사업자 정보를 받기 전(ADR-0656 이전)에 등록한 파트너는 비어 있을 수 있다 */
export const hasBusinessIdentity = (seller: PromoterDetail['seller']): boolean => Boolean(seller?.businessRegNo && seller.representative);
