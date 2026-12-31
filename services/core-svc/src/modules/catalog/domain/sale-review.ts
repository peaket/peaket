// 판매 승인 요청·관제 목록·상세의 값·검사(BAT-616 LCH-080, ADR-0327, settlement §3·§9·§10, docs/planning/03 §2.14).
// 요청 본문은 닫힌 객체이고(모르는 칸 400), 여기서는 여러 칸이 함께 맞아야 하는 규칙(통신판매업 신고번호 또는 면제 근거, 휠체어석 확인)만 본다.
// 정산 계좌는 모양만 보고 저장하지 않는다(지급대행 연동 전, LCH-110). 계좌번호 원문은 응답·로그·감사에 싣지 않는다.
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import type { GateZoneGap } from '@peaket/validation/seatmap-checks';
import type { AccessibleSeatingRecord, EventStatus, SaleReview, SuspensionReasonCode } from './production.js';
import type { ImageKind } from './production-image.js';
import type { ApprovalLayout, SaleState } from './sale-ports.js';
import type { ShowScale } from './show-scale.js';
import type { SellerInfo } from './promoter-contract.js';
import type { SellerProfileField } from './seller-profile.js';

/** 파트너가 보내는 판매자 신원정보(openapi SellerInfoInput). 6칸은 필수이고 신고번호·면제 근거 가운데 하나가 필요하다 */
export interface SellerInfoInput {
  legalName: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  businessRegNo: string;
  mailOrderReportNo?: string;
  exemptionBasis?: string;
}

/** 정산 계좌 모양(openapi PayoutAccountChange). 저장하지 않고 모양만 본다 */
export interface PayoutAccountInput {
  bankCode: string;
  accountNumber: string;
  holderName: string;
}

/** 휠체어석 확인(openapi CreatePartnerProductionSaleReviewBody.accessibleSeating) */
export interface AccessibleSeatingInput {
  confirmed: true;
  shortfallReason?: 'RELAXED_STANDARD' | 'RECOMMENDED_FACILITY' | 'NOT_USED_THIS_SHOW' | 'OTHER';
  note?: string;
}

/** 판매 승인 요청 본문(닫힌 객체) */
export interface SaleReviewRequestBody {
  seller: SellerInfoInput;
  /** 등록한 정산 계좌가 있으면 없다(ADR-0673) */
  payoutAccount?: PayoutAccountInput | undefined;
  accessibleSeating: AccessibleSeatingInput;
}

/** 유스케이스 층의 이름 붙은 오류(openapi problem type과 같은 status·title) */
export class SaleReviewProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
    /** 문제 응답의 확장 칸(어느 이미지가 빠졌는지, 어느 회차가 걸렸는지) */
    readonly extensions?: Record<string, unknown>,
  ) {
    super(title);
    this.name = 'SaleReviewProblem';
  }
}

const invalid = (title: string, type = 'sale-review-request-invalid') => new SaleReviewProblem(type, 422, title);

/**
 * 요청 본문의 칸 사이 규칙(400이 아닌 422). 신고번호와 면제 근거는 꼭 하나이고, 휠체어석 확인은 참이어야 한다.
 * 필수 칸·모양·정의 밖 칸은 받는 층의 닫힌 스키마가 400으로 막는다.
 */
export function validateSaleReviewRequest(body: SaleReviewRequestBody): void {
  const hasReport = body.seller.mailOrderReportNo !== undefined && body.seller.mailOrderReportNo.trim() !== '';
  const hasExemption = body.seller.exemptionBasis !== undefined && body.seller.exemptionBasis.trim() !== '';
  if (hasReport === hasExemption) throw invalid('통신판매업 신고번호와 면제 근거 가운데 꼭 하나를 보내 주세요');
  if (body.accessibleSeating.confirmed !== true) throw invalid('휠체어석 수와 위치를 확인해 주세요');
  if (body.accessibleSeating.shortfallReason === 'OTHER' && !body.accessibleSeating.note?.trim()) throw invalid('휠체어석 부족 이유가 OTHER이면 설명이 필요합니다');
}

/** 판매 승인 요청에 필요한 이미지 종류(포스터 1장·상세 이미지 1장 이상, ADR-0507 결정 4). 응답의 missing도 이 차례다 */
const REQUIRED_IMAGE_KINDS: readonly ImageKind[] = ['POSTER', 'DETAIL'];

/** 필요한 종류의 이미지가 하나라도 없으면 422 sale-review-images-missing을 던진다 */
export function assertSaleReviewImages(present: ReadonlySet<ImageKind>): void {
  const missing = REQUIRED_IMAGE_KINDS.filter((kind) => !present.has(kind));
  if (missing.length > 0) throw new SaleReviewProblem('sale-review-images-missing', 422, '판매 승인을 요청하려면 포스터와 상세 이미지가 필요합니다', { missing });
}

/** 기획사·제작사는 전산망으로 보내는 필수 칸이다. 없으면 422 sale-review-producer-missing을 던진다(ADR-0244) */
export function assertProducer(st: Pick<SaleState, 'production'>): void {
  if (!st.production.producer?.trim()) throw new SaleReviewProblem('sale-review-producer-missing', 422, '판매 승인을 요청하려면 기획사·제작사가 필요합니다');
}

/** 게시할 수 있는 좌석맵이 없으면 422 sale-review-seatmap-missing을 던진다. 이대로 승인하면 구매 서버가 좌석을 팔지 못한다(ADR-0610 결정 3) */
export function assertSellableLayout(layout: ApprovalLayout | undefined): asserts layout is ApprovalLayout {
  const ok = layout?.pending ? layout.pending.staged : layout !== undefined && layout.publishedVersion !== null;
  if (!ok) throw new SaleReviewProblem('sale-review-seatmap-missing', 422, '판매할 좌석이 있는 좌석맵이 필요합니다');
}

/** 승인 요청 뒤 관제가 그림을 내려 필요한 종류가 하나도 보이지 않으면 승인하지 않는다(ADR-0582 결정 6) */
export function assertImagesNotTakenDown(takenDown: ReadonlySet<ImageKind>): void {
  assertSaleReviewImages(new Set(REQUIRED_IMAGE_KINDS.filter((kind) => !takenDown.has(kind))));
}

/**
 * 이번 승인으로 처음 공개될 오픈 시각 가운데 지금 이전인 것(같은 시각 포함)의 회차 ID. 바꾼 뒤의 공연 시작 차례다.
 * 첫 승인이면 취소되지 않은 모든 회차, 재승인이면 더한 회차와 오픈 시각이 공개된 값과 달라진 회차만 본다.
 * 변경분에 openAt 칸이 있어도 공개된 값과 같으면(바꿨다가 되돌림) 이미 공개된 시각이라 보지 않는다.
 */
function passedUnpublishedOpens(st: Pick<SaleState, 'production' | 'events' | 'eventChanges' | 'addedEvents'>, now: Date): string[] {
  const firstApproval = st.production.saleApprovedAt === null;
  const existing = st.events
    .filter((e) => e.status !== 'CANCELLED')
    .map((e) => {
      const next = { ...e, ...st.eventChanges[e.eventId] };
      return { eventId: e.eventId, openAt: next.openAt, startsAt: next.startsAt, unpublished: firstApproval || next.openAt.getTime() !== e.openAt.getTime() };
    })
    .filter((e) => e.unpublished);
  return [...existing, ...st.addedEvents]
    .filter((e) => e.openAt.getTime() <= now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.eventId < b.eventId ? -1 : 1))
    .map((e) => e.eventId);
}

/** 아직 공개되지 않은 오픈 시각이 지났으면 422 sale-review-open-passed를 던진다. 지난 시각으로 승인하면 준비 없이 바로 판매가 열린다(ADR-0507 결정 3) */
export function assertOpensAhead(st: Parameters<typeof passedUnpublishedOpens>[0], now: Date): void {
  const eventIds = passedUnpublishedOpens(st, now);
  if (eventIds.length > 0) throw new SaleReviewProblem('sale-review-open-passed', 422, '오픈 시각이 지난 회차가 있습니다', { eventIds });
}

/** 422 응답에 싣는 구역 수의 상한 [가정] */
export const GATE_ZONE_GAP_SECTIONS_MAX = 50;

/** 판매 대상 좌석에 입장 게이트 구역이 빠졌으면 422 sale-review-gate-zone-missing을 던진다. 그 좌석의 표는 모든 게이트에서 거절된다(ADR-0554) */
export function assertGateZones(gaps: readonly GateZoneGap[]): void {
  if (gaps.length === 0) return;
  const missingSeats = gaps.reduce((n, g) => n + g.missingSeats, 0);
  throw new SaleReviewProblem('sale-review-gate-zone-missing', 422, '입장 게이트가 정해지지 않은 좌석이 있습니다', { missingSeats, missingSections: gaps.length, sections: gaps.slice(0, GATE_ZONE_GAP_SECTIONS_MAX) });
}

/** 관제 목록이 받는 상태(DRAFT는 받지 않는다) */
export const SALE_REVIEW_FILTER_STATUSES = ['SUBMITTED', 'APPROVED', 'REJECTED', 'SUSPENDED'] as const;
export type SaleReviewFilterStatus = (typeof SALE_REVIEW_FILTER_STATUSES)[number];

export function isSaleReviewFilterStatus(value: string): value is SaleReviewFilterStatus {
  return (SALE_REVIEW_FILTER_STATUSES as readonly string[]).includes(value);
}

export interface OpsSaleReviewQuery {
  /** 비어 있으면 SUBMITTED만 본다 */
  statuses: SaleReviewFilterStatus[];
  /** 이 파트너사의 공연만(SCR-065 판매 승인 이력) */
  promoterId?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}

/** 관제 판매 승인 목록의 한 줄(openapi OpsSaleReviewItem) */
export interface OpsSaleReviewItem {
  productionId: string;
  title: string;
  promoterId: string;
  promoterName: string;
  status: Exclude<SaleReview, 'DRAFT'>;
  reapproval: boolean;
  submittedAt: Date | null;
  firstOpenAt: Date | null;
  /** 취소되지 않은 회차 수. 재승인 대기 중에 더한 회차는 addedEventCount가 센다 */
  eventCount: number;
  addedEventCount: number;
  /** SALE_STOP·SALE_RESUME가 2인 승인 대기 중인가(ADR-0123, F-07-4). ops 명령 기록을 읽지 못하면 false다 */
  suspensionApprovalPending: boolean;
  /**
   * 이 공연의 취소 아닌 회차 ID(승인 대기 표시를 묶어 묻는 내부 값, F-07-4).
   * 응답에 싣지 않는다: OpsSaleReviews.list가 ops 조회 뒤 지운다
   */
  eventIds?: string[];
  /** 지금 파는 좌석맵에 입장 게이트 구역이 빠진 판매 대상 좌석이 있는가(ADR-0554). 이미 승인된 공연을 찾는 표시다 */
  gateZoneMissing: boolean;
}

export interface OpsSaleReviewPage {
  items: OpsSaleReviewItem[];
  nextCursor: string | null;
}

/** 관제 확인 패널의 회차 한 줄. 수요 예측은 링크로 가리킨다(SCR-048, BAT-617) */
export interface OpsSaleReviewEvent {
  eventId: string;
  openAt: Date;
  startsAt: Date;
  status: EventStatus;
  scale?: ShowScale;
  /** 판매 승인 때 고정한 결제사 지정(payment §2.2, ADR-0062 결정 33). 승인 전에는 null이다 */
  pgPrimary: 'TOSS' | 'PORTONE' | null;
  pgFallback: 'TOSS' | 'PORTONE' | null;
  /** 취소되지 않은 가장 늦은 추가 오픈(ADR-0707). 지난 것일 수 있다 */
  extraOpenAt?: Date;
  /** 재승인 대기 중에 더한 회차. 승인되어야 공개된다 */
  added: boolean;
  /** 재승인 대기 중인 바뀐 시각. 공개된 시각과 같으면 null */
  nextOpenAt: Date | null;
  nextStartsAt: Date | null;
  demandForecastPath: string;
}

/** 공개된 회차 한 줄. 재승인 대기 값과 링크는 opsReviewEventsOf가 붙인다 */
export type PublishedReviewEvent = Omit<OpsSaleReviewEvent, 'added' | 'nextOpenAt' | 'nextStartsAt' | 'demandForecastPath'>;

const changedTime = (next: Date | undefined, now: Date): Date | null => (next !== undefined && next.getTime() !== now.getTime() ? next : null);

/**
 * 확인 패널의 회차. 승인은 공개된 회차와 더한 회차 모두의 규모를 받으므로(ApproveSaleReview) 둘을 함께 주고,
 * 운영자가 옛 시각을 보고 승인하지 않게 바뀐 시각을 붙인다. 승인 뒤의 공연 시작 차례다
 */
export function opsReviewEventsOf(published: readonly PublishedReviewEvent[], changes: SaleState['eventChanges'], addedEvents: SaleState['addedEvents']): OpsSaleReviewEvent[] {
  const rows = [
    ...published.map((e) => ({
      ...e,
      added: false,
      nextOpenAt: changedTime(changes[e.eventId]?.openAt, e.openAt),
      nextStartsAt: changedTime(changes[e.eventId]?.startsAt, e.startsAt),
    })),
    ...addedEvents.map((e) => ({ eventId: e.eventId, openAt: e.openAt, startsAt: e.startsAt, status: 'SCHEDULED' as const, pgPrimary: null, pgFallback: null, added: true, nextOpenAt: null, nextStartsAt: null })),
  ];
  const startOf = (e: (typeof rows)[number]) => (e.nextStartsAt ?? e.startsAt).getTime();
  return rows.sort((a, b) => startOf(a) - startOf(b) || (a.eventId < b.eventId ? -1 : 1)).map((e) => ({ ...e, demandForecastPath: `/v1/ops/events/${e.eventId}/demand-forecast` }));
}

/** 판매 중지의 사유와 시작 시각(ADR-0123 결정 2) */
export interface OpsSaleSuspension {
  reasonCode: SuspensionReasonCode;
  reason: string;
  suspendedAt: Date;
}

/** 판매 정책 규칙이 ID와 키로 가리키는 것의 이름. 등급은 승인하면 쓰일 좌석맵의 것이다 */
export interface SalePolicyNames {
  grades: { tierId: string; name: string }[];
  lists: { key: string; name: string }[];
}

/** 관제 판매 승인 상세(openapi OpsSaleReviewDetail) */
export interface OpsSaleReviewDetail {
  productionId: string;
  title: string;
  promoterId: string;
  promoterName: string;
  status: Exclude<SaleReview, 'DRAFT'>;
  reapproval: boolean;
  submittedAt: Date | null;
  rejectionReason: string | null;
  seller: SellerInfo | null;
  /** 검토 중인 변경 요청이 바꾸려는 판매자 정보 항목. seller는 바뀌기 전 값이다(ADR-0665) */
  sellerChangeFields: SellerProfileField[];
  verifiedAt: Date | null;
  /** 확인 패널의 판매 정책(재승인 대기 변경분이 있으면 그 규칙). 읽기 전용이다 */
  salePolicy: SalePolicyRule[];
  salePolicyNames: SalePolicyNames;
  events: OpsSaleReviewEvent[];
  /** 등록된 공연장. 새 공연장 요청이면 placeId는 null이고 placeName은 요청한 이름이다(BAT-617) */
  placeId: string | null;
  placeName: string | null;
  requestedPlace: boolean;
  /** 파트너가 새 공연장 요청에 적은 주소. 요청이 아니면 null */
  requestedPlaceAddress: string | null;
  /** 등록된 아티스트와 파트너가 요청한 새 이름을 보이는 순서대로 합친 목록(LCH-080 잔여) */
  artists: { artistId: string | null; name: string }[];
  /** 파트너가 휠체어석 확인을 했는지(BAT-617 호환 값). 아직 요청 전이면 null */
  accessibleSeatingCheck: boolean | null;
  /** 파트너 확인과 서버가 좌석맵으로 다시 센 휠체어석 값(LCH-090). 아직 요청 전이면 null */
  accessibleSeating: AccessibleSeatingRecord | null;
  /** 승인하면 쓰일 좌석맵(재승인 대기 판이 있으면 그 판)에서 입장 게이트 구역이 빠진 구역. 승인은 이 목록이 비어야 된다(ADR-0554) */
  gateZoneGaps: GateZoneGap[];
  /** 등록할 때 청소년 유해 공연이 아니라고 답한 시각. null이면 묻지 않은 공연이다(ADR-0584) */
  youthHarmlessDeclaredAt: Date | null;
  /** SALE_STOP·SALE_RESUME가 2인 승인 대기 중인가(ADR-0123, F-07-4). ops 명령 기록을 읽지 못하면 false다 */
  suspensionApprovalPending: boolean;
  /** 판매 중지 중일 때만 있다 */
  suspension: OpsSaleSuspension | null;
  /** 검색에만 쓰는 공연의 다른 이름과, 그것을 고칠 때 If-Match로 보내는 판(putOpsProductionAliases) */
  aliases: string[];
  version: number;
}

/** 파트너 판매 승인 현황의 회차 한 줄(SCR-021 5단계) */
export interface PartnerSaleReviewEvent {
  eventId: string;
  openAt: Date;
  startsAt: Date;
  scale?: ShowScale;
}

/** 파트너가 읽는 판매 승인 현황(얇은 읽기 경로) */
export interface PartnerSaleReviewView {
  /** 공연명(SCR-021 5단계 머리, BAT-617) */
  title: string;
  saleReview: SaleReview;
  rejectionReason: string | null;
  hasApprovalHistory: boolean;
  submittedAt: Date | null;
  seller: OpsSaleReviewDetail['seller'];
  events: PartnerSaleReviewEvent[];
  /** 지금 계약의 중개수수료율(만분율). 승인하면 이 공연에 고정된다. 계약이 없으면 null */
  commissionRateBp: number | null;
  /** 입장 게이트 구역이 빠진 구역. 하나라도 있으면 판매 승인을 요청할 수 없다(ADR-0554) */
  gateZoneGaps: GateZoneGap[];
}

/** 커서의 공연 ID는 저장소가 `::uuid`로 캐스트하므로 모양을 먼저 본다(모양이 틀리면 DB에 닿기 전 400) */
const CURSOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const encodeCursor = (at: Date, productionId: string): string => Buffer.from(JSON.stringify([at.toISOString(), productionId])).toString('base64url');

/** 목록 커서는 정렬 키(제출·승인·등록 시각)와 공연 ID다. 같은 시각이 겹쳐도 한 줄씩 넘어간다 */
export function encodeSaleReviewCursor(at: Date, productionId: string): string {
  return encodeCursor(at, productionId);
}

export function decodeSaleReviewCursor(cursor: string): { at: Date; productionId: string } | undefined {
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'string' || typeof v[1] !== 'string' || !CURSOR_UUID.test(v[1])) return undefined;
    const at = new Date(v[0]);
    return Number.isNaN(at.getTime()) ? undefined : { at, productionId: v[1] };
  } catch {
    return undefined;
  }
}

/** 목록 정렬 키: 제출 시각 → (없으면) 승인 시각 → (없으면) 등록 시각. 저장소마다 같은 값을 쓴다 */
export function saleReviewSortKey(p: { saleSubmittedAt: Date | null; saleApprovedAt: Date | null; saleCreatedAt: Date }): Date {
  return p.saleSubmittedAt ?? p.saleApprovedAt ?? p.saleCreatedAt;
}
