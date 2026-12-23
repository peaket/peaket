// 판매자·중개자 법정 고지(POL-037)의 한 원천. 공연 상세(SCR-002)·결제(SCR-011)·예매 확인서(SCR-012)·주문 상세(SCR-055)가 함께 읽는다.
// 글은 정본(docs/design/d5-screen-blueprint.md, docs/features/transfer-refund.md §2.2)과 한 글자도 다르지 않아야 한다.

const SHOW =
  'PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다';
const PRODUCT =
  'PEAKET은 통신판매중개자로서 이 상품 거래의 당사자가 아닙니다. 상품의 제공(배송·이용)과 품질에 따른 책임은 판매자에게 있고, 주문 취소·반품과 환불은 PEAKET이 처리합니다';

/** 상호가 비면 접두사를 빼 `판매자: .`를 만들지 않는다 */
const withSeller = (sellerName: string, notice: string): string => {
  const name = sellerName.trim();
  return name ? `판매자: ${name}. ${notice}` : notice;
};

/** 공연용 고지. 판매자 상호만 바뀐다 */
export const brokerNotice = (sellerName: string): string => withSeller(sellerName, SHOW);

/** 상품용 고지(굿즈·티켓 연동 부가 상품) */
export const productBrokerNotice = (sellerName: string): string => withSeller(sellerName, PRODUCT);
