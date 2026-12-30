// 공연 목록·개요·고치기와 할 일(F-07-12, SCR-021·062·063).
import { load } from './files.ts';

export type PartnerHomeSaleReview = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export type PartnerHomeSaleStatus = 'UPCOMING' | 'ON_SALE' | 'ALL_HELD' | 'SOLD_OUT' | 'ENDED' | null;

export type PartnerHomeSuspensionCode = 'SELLER_IDENTITY' | 'LEGAL_REQUEST' | 'FRAUD_SUSPECTED' | 'OTHER' | null;

export interface PartnerHomeSummary {
  productionId: string;
  title: string;
  eventCount: number;
  saleReview: PartnerHomeSaleReview;
  hasApprovalHistory: boolean;
  rejectionReason: string | null;
  suspensionReasonCode: PartnerHomeSuspensionCode;
  firstOpenAt?: string;
  saleStatus: PartnerHomeSaleStatus;
  pgPrimary: 'TOSS' | 'PORTONE' | null;
  payoutHoldReason: 'KYC' | 'ACCOUNT_CHANGE' | 'BALANCE' | 'ACCOUNT_MISMATCH' | 'SALE_SUSPENDED' | null;
}

export interface PartnerHomePage {
  items: PartnerHomeSummary[];
  nextCursor: string | null;
}

export interface PartnerHomeTodo {
  asOf: string;
  rejectedSaleReviewCount: number | null;
  settlementDisputeDueCount: number | null;
  settlementDisputeEarliestDueAt: string | null;
  openGateFlagCount: number | null;
  pendingStaffInvitationCount: number | null;
}

export interface PartnerHomeEvent {
  eventId: string;
  version: number;
  pending: boolean;
  openAt: string;
  lobbyMinutes: number;
  entryOpensAt: string | null;
  startsAt: string;
  endsAt: string;
  reentryAllowed: boolean;
  lobbyShuffle: boolean;
  openBatch: boolean;
  seatAssignment: 'PICK' | 'AUTO';
  perPersonLimit: number;
  /** 가상계좌를 받는 회차인가. 옛 서버의 답에는 없다(없으면 받음) */
  virtualAccountAllowed?: boolean;
  /** 승인을 기다리는 고침 가운데 공개된 값과 다른 칸만. 없으면 null이다 */
  pendingChange?: PartnerEventUpdateBody | null;
  status: string;
  saleStatus: PartnerHomeSaleStatus;
  soldPercent: number | null;
  entryClosedAt: string | null;
}

export interface PartnerHomeImage {
  imageId: string;
  kind: 'POSTER' | 'DETAIL';
  alt: string;
  order: number;
  width: number;
  height: number;
  version: number;
  url: string;
  /** 비공개 자리에 있으면 비어 있다 */
  derivatives: Record<string, string>;
  /** 관제가 내린 때. 옛 서버의 답에는 없다 */
  takenDownAt?: string | null;
}

/** 계약 Genre 열거(openapi Genre). 등록·수정 본문이 같은 값을 쓴다 */
export type ProductionGenre = '콘서트' | '뮤지컬' | '연극' | '클래식' | '페스티벌' | '팬미팅' | '기타';

/** PATCH /v1/partner/productions/{productionId} 본문(계약 PartnerProductionUpdate, 닫힌 객체). 보낸 칸만 바뀐다 */
export interface PartnerProductionUpdateBody {
  title?: string;
  genre?: ProductionGenre;
  ageRating?: string | null;
  runningMinutes?: number | null;
  placeId?: string;
  newPlace?: { name: string; address: string };
  artists?: ({ artistId: string; name?: never } | { name: string; artistId?: never })[];
  aliases?: string[];
  description?: DescriptionDoc | null;
  kopisFields?: { producer?: string | null; notice?: string | null };
}

/** 공연 설명 구조 문서(계약 ProductionDescriptionDoc). 화면은 features/rich-text의 PeaketDoc으로 읽는다 */
export interface DescriptionDoc {
  v: 1;
  blocks: unknown[];
}

export interface PartnerProductionOverview {
  productionId: string;
  version: number;
  title: string;
  genre: string;
  ageRating: string | null;
  runningMinutes: number | null;
  place: { placeId: string; name: string } | null;
  requestedPlace: { name: string; address: string } | null;
  artists: { artistId: string | null; name: string }[];
  aliases: string[];
  description?: DescriptionDoc | null;
  kopisFields?: { producer: string | null; notice: string | null };
  saleReview: PartnerHomeSaleReview;
  hasApprovalHistory: boolean;
  saleApprovedAt: string | null;
  rejectionReason: string | null;
  suspensionReasonCode: PartnerHomeSuspensionCode;
  hasPendingRevision: boolean;
  pendingRevisionFields: string[];
  progressStage: string;
  images: PartnerHomeImage[];
  events: PartnerHomeEvent[];
}

export interface PartnerHomeQuery {
  saleReview?: PartnerHomeSaleReview[];
  hasApprovalHistory?: boolean;
  saleStatus?: Exclude<PartnerHomeSaleStatus, null>[];
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export async function listPartnerProductions(query: PartnerHomeQuery = {}, signal?: AbortSignal): Promise<PartnerHomePage> {
  const { partnerApi, OPERATIONS } = await load();
  const q: Record<string, string | number | boolean | undefined | readonly (string | number | boolean)[]> = { ...query };
  return partnerApi().request<PartnerHomePage>(OPERATIONS.listPartnerProductions, { query: q, signal });
}

export async function getPartnerTodoSummary(signal?: AbortSignal): Promise<PartnerHomeTodo> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerHomeTodo>(OPERATIONS.getPartnerTodoSummary, { signal });
}

/** 공연 개요와 함께 GET 응답의 ETag(공연의 판)를 돌려준다. 수정 화면은 이 값을 저장의 If-Match로 넘긴다 */
export interface PartnerProductionWithEtag {
  detail: PartnerProductionOverview;
  /** GET 응답의 ETag(예: `"7"`). 서버가 싣지 않으면 null */
  etag: string | null;
}

export async function getPartnerProduction(productionId: string, signal?: AbortSignal): Promise<PartnerProductionOverview> {
  return (await getPartnerProductionWithEtag(productionId, signal)).detail;
}

export async function getPartnerProductionWithEtag(productionId: string, signal?: AbortSignal): Promise<PartnerProductionWithEtag> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<PartnerProductionOverview>(OPERATIONS.getPartnerProduction, { params: { productionId }, signal });
  return { detail: r.data, etag: r.headers.get('etag') };
}

/**
 * 공연 등록 정보 고치기(계약 updatePartnerProduction). If-Match는 GET 응답의 ETag를 그대로 넘기고,
 * 응답의 새 ETag도 함께 돌려준다. 회차·이미지·좌석맵·정책은 이 경로가 건드리지 않는다(ADR-0198 결정 1).
 */
export async function updatePartnerProduction(
  productionId: string,
  body: PartnerProductionUpdateBody,
  opts: { ifMatch: string; signal?: AbortSignal },
): Promise<PartnerProductionWithEtag> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<PartnerProductionOverview>(OPERATIONS.updatePartnerProduction, {
    params: { productionId },
    body,
    ifMatch: opts.ifMatch,
    signal: opts.signal,
    timeoutMs: 20_000,
  });
  return { detail: r.data, etag: r.headers.get('etag') };
}

/** 회차 고치기 본문(계약 PartnerEventUpdate). 보낸 칸만 바뀐다 */
export interface PartnerEventUpdateBody {
  startsAt?: string;
  endsAt?: string;
  entryOpensAt?: string;
  openAt?: string;
  lobbyMinutes?: number;
  lobbyShuffle?: boolean;
  openBatch?: boolean;
  seatAssignment?: 'PICK' | 'AUTO';
  perPersonLimit?: number;
  virtualAccountAllowed?: boolean;
}

/** 회차 더하기 본문(계약 PartnerEventCreate). 재입장은 더할 때만 여기서 정하고 뒤에는 입장 정책에서 바꾼다 */
export type PartnerEventCreateBody = Required<PartnerEventUpdateBody> & { reentryAllowed: boolean };

/** 회차 고치기 결과(openapi PartnerEventUpdated) */
export interface PartnerEventUpdated {
  eventId: string;
  version: number;
  pending: boolean;
  warnings: { eventIndex: number; code: string; suggestedOpenAt?: string }[];
}

/** 회차 고치기(계약 updatePartnerEvent). If-Match는 공연 상세가 준 그 회차의 version이다 */
export async function updatePartnerEvent(eventId: string, body: PartnerEventUpdateBody, version: number): Promise<PartnerEventUpdated> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerEventUpdated>(OPERATIONS.updatePartnerEvent, { params: { eventId }, body, ifMatch: `"${version}"`, timeoutMs: 20_000 });
}

/** 회차 더하기(계약 createPartnerProductionEvent). 승인 이력이 있으면 변경분에 담기고 재승인 대기가 된다 */
export async function createPartnerProductionEvent(productionId: string, body: PartnerEventCreateBody, idempotencyKey: string): Promise<{ warnings?: PartnerEventUpdated['warnings'] }> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request(OPERATIONS.createPartnerProductionEvent, { params: { productionId }, body, idempotencyKey, timeoutMs: 20_000 });
}

/** 승인된 적이 없는 공연 지우기(계약 deletePartnerProduction). 되돌릴 수 없다 */
export async function deletePartnerProduction(productionId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.deletePartnerProduction, { params: { productionId }, timeoutMs: 20_000 });
}

/** 승인된 적이 없는 회차 지우기(계약 deletePartnerEvent) */
export async function deletePartnerEvent(eventId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.deletePartnerEvent, { params: { eventId }, timeoutMs: 20_000 });
}

/** 이미지의 대체 텍스트·순서 고치기(계약 updatePartnerProductionImage). version은 공연 상세가 준 그 이미지의 판이다 */
export async function updatePartnerProductionImage(productionId: string, image: { imageId: string; version: number }, body: { alt?: string; order?: number }): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.updatePartnerProductionImage, { params: { productionId, imageId: image.imageId }, body, ifMatch: `"${image.version}"` });
}

/** 상세 이미지 지우기(계약 deletePartnerProductionImage). 포스터는 지우지 않고 바꾼다 */
export async function deletePartnerProductionImage(productionId: string, imageId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.deletePartnerProductionImage, { params: { productionId, imageId } });
}
