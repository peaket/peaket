/** 판매자 정보 7항목의 화면 이름(openapi SellerChangeRequest.changes[].field) */
export const SELLER_FIELD_LABELS: Readonly<Record<string, string>> = {
  legalName: '상호',
  representative: '대표자',
  address: '주소',
  phone: '전화',
  email: '전자우편',
  businessRegNo: '사업자등록번호',
  mailOrderReportNo: '통신판매업 신고번호',
};

export const sellerFieldLabel = (field: string): string => SELLER_FIELD_LABELS[field] ?? field;
