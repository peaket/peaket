// 판매자 정보와 변경 요청(SCR-020, LCH-170).
import { load } from './files.ts';

/** openapi SellerChangeRequest.changes[].field. 판매자 신원정보 7항목과 같은 이름이다. */
export type SellerProfileField = 'legalName' | 'representative' | 'address' | 'phone' | 'email' | 'businessRegNo' | 'mailOrderReportNo';

/** openapi SellerChangeRequestState. 검토 중인 변경 요청 하나를 그대로 답한다. */
export interface SellerChangeState {
  requestId: string;
  status: 'IN_REVIEW' | 'APPLIED' | 'REJECTED';
  fields: SellerProfileField[];
  requestedAt: string;
  /** 상호·대표자·사업자등록번호를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인한다(POL-039, ADR-0665 결정 5) */
  identityReviewRequired: boolean;
}

/** openapi SellerChangeOutcome. 가장 최근 변경 요청의 결과다. 운영자가 쓴 글은 계약에 없다(ADR-0460) */
export interface SellerChangeOutcome {
  requestId: string;
  status: 'APPLIED' | 'REJECTED';
  fields: SellerProfileField[];
  requestedAt: string;
  decidedAt: string;
  /** 반려 사유 범주. 나중에 늘 수 있다(x-extensible-enum). 승인과 범주가 없는 옛 반려는 null */
  reasonCategory: string | null;
}

export interface SellerProfileInfo {
  legalName: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  businessRegNo: string | null;
  mailOrderReportNo: string | null;
  /** 정본 SellerInfo.exemptionBasis는 optional string. 없으면 칸이 없다(RV-03). */
  exemptionBasis?: string;
}

/** GET /v1/partner/seller-profile 200(openapi SellerProfile) */
export interface PartnerSellerProfile {
  seller: SellerProfileInfo;
  /** 마지막 확인(PEAKET 판매 승인에 쓰인 값) */
  verifiedAt: string | null;
  /** 검토 중인 변경 요청. 없으면 null */
  pendingChange: SellerChangeState | null;
  /** 가장 최근 요청의 결과. 검토 중이거나 결정된 요청이 없으면 null, 이전 판 서버는 칸을 주지 않는다 */
  lastDecision?: SellerChangeOutcome | null;
}

/** POST /v1/partner/seller-profile/change-requests 본문(openapi SellerChangeRequest). 근거 서류는 참조값만 보낸다 */
export interface SellerChangeRequestBody {
  changes: { field: SellerProfileField; newValue: string }[];
  evidenceRef?: string;
}

export async function getPartnerSellerProfile(signal?: AbortSignal): Promise<PartnerSellerProfile> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerSellerProfile>(OPERATIONS.getPartnerSellerProfile, { signal });
}

/**
 * 판매자 정보 변경 요청(계약 createPartnerSellerProfileChangeRequest, F-07-3 서버·F-07-9 화면).
 * 파트너 관리자만 부르고, 서버가 검토 중 요청이 있으면 409, 형식이 틀리면 422다.
 * 계약에 재인증 머리가 없어 X-Reauth-Token을 붙이지 않는다. 다시 보내기는 멱등 키로 막는다(guidelines §4).
 * 답을 잃고 같은 내용을 다시 보낼 때 앞의 키를 써야 하므로 키는 부르는 쪽이 준다.
 */
export async function createSellerProfileChangeRequest(body: SellerChangeRequestBody, idempotencyKey: string): Promise<SellerChangeState> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<SellerChangeState>(OPERATIONS.createPartnerSellerProfileChangeRequest, {
    body,
    idempotencyKey,
    timeoutMs: 20_000,
  });
}
