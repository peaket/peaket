// SCR-048 판매 승인 화면의 응답→화면 값·승인 본문·오류 문구(BAT-617, LCH-080, d5 §7.9, ADR-0327).
// 승인 본문은 회차별 scales와 (있으면) placeId만 낸다. artistIds·aliases는 계약에 없다(RV-05).
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';

/** 화면이 읽는 문제 응답 모양(application/problem+json). 전체 형은 api-client가 안다 */
interface ProblemLike {
  status?: number;
  type?: string;
  title?: string;
  detail?: string;
  extensions?: Record<string, unknown>;
}

export type SaleReviewStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
/** 목록 상태 탭(작성 중은 관제에 보이지 않는다) */
export type SaleReviewFilter = Exclude<SaleReviewStatus, 'DRAFT'>;
const FILTER_VALUES: readonly string[] = ['SUBMITTED', 'APPROVED', 'REJECTED', 'SUSPENDED'];

/** 주소 ?status= → 상태 탭. 없거나 모르는 값이면 승인 대기 */
export function saleReviewFilterOf(raw: string | null): SaleReviewFilter {
  return raw !== null && FILTER_VALUES.includes(raw) ? (raw as SaleReviewFilter) : 'SUBMITTED';
}
export type ShowScale = 'LARGE' | 'MEDIUM' | 'SMALL';

export interface SaleReviewListItem {
  productionId: string;
  title: string;
  promoterName: string;
  status: SaleReviewStatus;
  reapproval: boolean;
  submittedAt: string | null;
  firstOpenAt: string | null;
  /** 취소되지 않은 회차 수. 재승인 대기 중에 더한 회차는 addedEventCount가 센다 */
  eventCount: number;
  addedEventCount: number;
  suspensionApprovalPending: boolean;
  /** 지금 파는 좌석맵에 입장 게이트가 빠진 좌석이 있다(ADR-0554) */
  gateZoneMissing: boolean;
}
export interface GateZoneGap {
  name: string;
  missingSeats: number;
}
export interface SaleReviewPage {
  items: SaleReviewListItem[];
  nextCursor: string | null;
}
export interface SaleReviewEvent {
  eventId: string;
  openAt: string;
  startsAt: string;
  status: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED';
  scale: ShowScale | null;
  /** 판매 승인 때 고정한 결제사 지정(R-T19). 승인 전에는 null */
  pgPrimary: 'TOSS' | 'PORTONE' | null;
  pgFallback: 'TOSS' | 'PORTONE' | null;
  /** 재승인 대기 중에 더한 회차. 승인해야 공개된다 */
  added: boolean;
  /** 재승인 대기 중인 바뀐 시각. 바뀌지 않았으면 null */
  nextOpenAt: string | null;
  nextStartsAt: string | null;
  /** 취소되지 않은 가장 늦은 추가 오픈(ADR-0707). 지난 것일 수 있다 */
  extraOpenAt: string | null;
}

/** 파트너 확인과 서버가 좌석맵으로 다시 센 휠체어석 값(LCH-090, d5 §6.5) */
export interface AccessibleSeatingSummary {
  confirmed: boolean;
  shortfallReason: 'RELAXED_STANDARD' | 'RECOMMENDED_FACILITY' | 'NOT_USED_THIS_SHOW' | 'OTHER' | null;
  note: string | null;
  totalSeats: number | null;
  wheelchairSeats: number | null;
  requiredSeats: number | null;
  locationCheckSeats: number | null;
  onlineWheelchairSeats: number | null;
  /** 판매 승인 때 운영자가 이 줄을 확인했는지(ADR-0401 결정 1). 승인 전·새 요청 뒤면 null */
  opsChecked: boolean | null;
}

/** 회차 하나의 수요 예측 읽기. unpublished는 승인 전의 추가 회차라 오픈 알림을 받은 적이 없는 것이다 */
export type ForecastRead = { status: 'ready'; forecast: DemandForecastSummary } | { status: 'loading' | 'failed' | 'unpublished' };

/** 수요 예측 응답의 화면 값(ADR-0078 결정 1) */
export interface DemandForecastSummary {
  subscribers: number;
  ratioMedian: number;
  ratioUpper: number;
  sampleCount: number;
  defaultRatioUsed: boolean;
  expectedMedian: number;
  expectedUpper: number;
  suggestedScale: ShowScale;
  currentScale: ShowScale | null;
  raiseSuggested: boolean;
}
export interface SellerInfo {
  legalName: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  businessRegNo: string | null;
  mailOrderReportNo: string | null;
  exemptionBasis: string | null;
}
export interface SaleReviewDetail {
  productionId: string;
  title: string;
  promoterId: string;
  promoterName: string;
  status: SaleReviewStatus;
  reapproval: boolean;
  submittedAt: string | null;
  rejectionReason: string | null;
  seller: SellerInfo | null;
  /** 검토 중인 변경 요청이 바꾸려는 판매자 정보 항목 */
  sellerChangeFields: string[];
  verifiedAt: string | null;
  placeId: string | null;
  placeName: string | null;
  requestedPlace: boolean;
  /** 파트너가 새 공연장 요청에 적은 주소 */
  requestedPlaceAddress: string | null;
  /** 등록 아티스트와 파트너가 요청한 새 이름(artistId null)을 보이는 순서대로 합친 목록 */
  artists: SaleReviewArtist[];
  accessibleSeatingCheck: boolean | null;
  accessibleSeating: AccessibleSeatingSummary | null;
  /** 승인하면 쓰일 좌석맵에서 입장 게이트가 빠진 구역. 비어야 승인된다(ADR-0554) */
  gateZoneGaps: GateZoneGap[];
  /** 등록할 때 청소년 유해 공연이 아니라고 답한 시각. null이면 묻지 않은 공연이다(ADR-0584) */
  youthHarmlessDeclaredAt: string | null;
  salePolicy: unknown[];
  /** 규칙이 ID와 키로 가리키는 것의 이름 */
  salePolicyNames: SalePolicyNames;
  events: SaleReviewEvent[];
  /** 판매 중지나 재개 명령이 2인 승인을 기다린다 */
  suspensionApprovalPending: boolean;
  suspension: { reasonCode: SuspensionReasonCode; reason: string; suspendedAt: string } | null;
  /** 검색에만 쓰는 공연의 다른 이름과, 고칠 때 If-Match로 보내는 판 */
  aliases: string[];
  version: number | null;
  /** F-07-7이 주는 지급대행 등록 읽기. CS 두 역할이면 서버가 계좌를 null로 준다 */
  payoutAccount: PayoutAccountSummary | null;
  pgRegistration: PgRegistration | null;
}

/** 등급 ID와 명단 키마다의 이름 */
export interface SalePolicyNames {
  grades: ReadonlyMap<string, string>;
  lists: ReadonlyMap<string, string>;
}

export interface SaleReviewArtist {
  artistId: string | null;
  name: string;
}

export interface PayoutAccountSummary {
  bankCode: string;
  last4: string;
  holderVerified: boolean;
  holdUntil: string | null;
}

/** 지급대행 셀러를 등록하는 결제 상점. ONSITE는 매표소 단말기다(ADR-0648) */
export type SellerStore = 'STANDARD' | 'ESCROW' | 'ONSITE';
export const SELLER_STORE_LABEL: Readonly<Record<SellerStore, string>> = { STANDARD: '일반', ESCROW: '에스크로', ONSITE: '현장 단말기' };
const isSellerStore = (v: unknown): v is SellerStore => typeof v === 'string' && Object.hasOwn(SELLER_STORE_LABEL, v);

export interface PgRegistration {
  tossEnabled: boolean;
  portoneEnabled: boolean;
  /** pgStore가 null이면 이 화면이 모르는 상점이고, status가 null이면 아직 등록하지 않은 상점이다 */
  tossSellers: { pgStore: SellerStore | null; status: string | null }[];
  portonePartnerRegistered: boolean;
}

const S = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const N = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function mapSaleReviewList(page: { items?: unknown[]; nextCursor?: string | null }): SaleReviewPage {
  const items = (page.items ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    return {
      productionId: S(r.productionId),
      title: S(r.title),
      promoterName: S(r.promoterName),
      status: S(r.status, 'SUBMITTED') as SaleReviewStatus,
      reapproval: r.reapproval === true,
      submittedAt: typeof r.submittedAt === 'string' ? r.submittedAt : null,
      firstOpenAt: typeof r.firstOpenAt === 'string' ? r.firstOpenAt : null,
      eventCount: N(r.eventCount),
      addedEventCount: N(r.addedEventCount),
      suspensionApprovalPending: r.suspensionApprovalPending === true,
      gateZoneMissing: r.gateZoneMissing === true,
    };
  });
  return { items, nextCursor: typeof page.nextCursor === 'string' ? page.nextCursor : null };
}

/** 응답의 아티스트 목록을 화면 값으로. 새 이름 요청은 artistId null이다 */
export function mapArtists(raw: unknown): SaleReviewArtist[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => {
    const r = x as Record<string, unknown>;
    if (typeof r.name !== 'string') return [];
    return [{ artistId: typeof r.artistId === 'string' ? r.artistId : null, name: r.name }];
  });
}

/** 휠체어석 요약(LCH-090). 없거나 모양이 다르면 null이고, 화면은 확인 여부만 보인다 */
export function mapAccessibleSeating(raw: unknown): AccessibleSeatingSummary | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.confirmed !== 'boolean') return null;
  const n = (x: unknown): number | null => (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null);
  const reason = r.shortfallReason;
  const shortfallReason =
    reason === 'RELAXED_STANDARD' || reason === 'RECOMMENDED_FACILITY' || reason === 'NOT_USED_THIS_SHOW' || reason === 'OTHER' ? reason : null;
  return {
    confirmed: r.confirmed,
    shortfallReason,
    note: typeof r.note === 'string' ? r.note : null,
    totalSeats: n(r.totalSeats),
    wheelchairSeats: n(r.wheelchairSeats),
    requiredSeats: n(r.requiredSeats),
    locationCheckSeats: n(r.locationCheckSeats),
    onlineWheelchairSeats: n(r.onlineWheelchairSeats),
    opsChecked: typeof r.opsChecked === 'boolean' ? r.opsChecked : null,
  };
}

/** 휠체어석 한 줄(예 "휠체어석 2석(기준 3석 이상) · 위치 확인 1석 · 온라인 1석 · 파트너 확인함 · 운영자 확인함") */
export function accessibleSeatingLabel(s: AccessibleSeatingSummary | null): string {
  if (s === null) return '휠체어석 확인: 아직 없음';
  const ops = s.opsChecked === true ? ' · 운영자 확인함' : '';
  if (s.wheelchairSeats === null || s.requiredSeats === null) return `휠체어석 확인: ${s.confirmed ? '파트너 확인함' : '확인하지 않음'}${ops}`;
  const parts = [`휠체어석 ${s.wheelchairSeats}석(기준 ${s.requiredSeats}석 이상)`];
  if (s.locationCheckSeats !== null && s.locationCheckSeats > 0) parts.push(`위치 확인 ${s.locationCheckSeats}석`);
  if (s.onlineWheelchairSeats !== null) parts.push(`온라인 ${s.onlineWheelchairSeats}석`);
  parts.push(s.confirmed ? '파트너 확인함' : '확인하지 않음');
  return parts.join(' · ') + ops;
}

/** 상세의 지급대행 등록 읽기(F-07-7). 없거나 모양이 다르면 null로 두고 화면이 '읽지 못함'을 적는다 */
export function mapPayout(raw: Record<string, unknown>): Pick<SaleReviewDetail, 'payoutAccount' | 'pgRegistration'> {
  const a = raw.payoutAccount as Record<string, unknown> | null | undefined;
  const g = raw.pgRegistration as Record<string, unknown> | null | undefined;
  const payoutAccount =
    a && typeof a.bankCode === 'string' && typeof a.last4 === 'string'
      ? { bankCode: a.bankCode, last4: a.last4, holderVerified: a.holderVerified === true, holdUntil: typeof a.holdUntil === 'string' ? a.holdUntil : null }
      : null;
  const sellers: PgRegistration['tossSellers'] = [];
  if (Array.isArray(g?.tossSellers)) {
    for (const x of g.tossSellers as unknown[]) {
      const s = x as Record<string, unknown>;
      sellers.push({ pgStore: isSellerStore(s.pgStore) ? s.pgStore : null, status: typeof s.status === 'string' ? s.status : null });
    }
  }
  const pgRegistration =
    // 읽지 못한 등록은 '꺼짐'이 아니라 모르는 것이다
    g === null || g === undefined || g.readFailed === true
      ? null
      : { tossEnabled: g.tossEnabled === true, portoneEnabled: g.portoneEnabled === true, tossSellers: sellers, portonePartnerRegistered: g.portonePartnerRegistered === true };
  return { payoutAccount, pgRegistration };
}

function mapSuspension(raw: unknown): SaleReviewDetail['suspension'] {
  const s = raw as Record<string, unknown> | null | undefined;
  if (!s || typeof s.reason !== 'string' || typeof s.suspendedAt !== 'string') return null;
  const reasonCode = s.reasonCode === 'SELLER_IDENTITY' || s.reasonCode === 'LEGAL_REQUEST' || s.reasonCode === 'FRAUD_SUSPECTED' ? s.reasonCode : 'OTHER';
  return { reasonCode, reason: s.reason, suspendedAt: s.suspendedAt };
}

export function mapSaleReviewDetail(raw: Record<string, unknown>): SaleReviewDetail {
  const seller = raw.seller as Record<string, unknown> | null | undefined;
  return {
    productionId: S(raw.productionId),
    title: S(raw.title),
    promoterId: S(raw.promoterId),
    promoterName: S(raw.promoterName),
    status: S(raw.status, 'SUBMITTED') as SaleReviewStatus,
    reapproval: raw.reapproval === true,
    submittedAt: typeof raw.submittedAt === 'string' ? raw.submittedAt : null,
    rejectionReason: typeof raw.rejectionReason === 'string' ? raw.rejectionReason : null,
    seller: seller
      ? {
          legalName: S(seller.legalName),
          representative: typeof seller.representative === 'string' ? seller.representative : null,
          address: typeof seller.address === 'string' ? seller.address : null,
          phone: typeof seller.phone === 'string' ? seller.phone : null,
          email: typeof seller.email === 'string' ? seller.email : null,
          businessRegNo: typeof seller.businessRegNo === 'string' ? seller.businessRegNo : null,
          mailOrderReportNo: typeof seller.mailOrderReportNo === 'string' ? seller.mailOrderReportNo : null,
          exemptionBasis: typeof seller.exemptionBasis === 'string' ? seller.exemptionBasis : null,
        }
      : null,
    sellerChangeFields: Array.isArray(raw.sellerChangeFields) ? raw.sellerChangeFields.filter((f) => typeof f === 'string') : [],
    verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : null,
    placeId: typeof raw.placeId === 'string' ? raw.placeId : null,
    placeName: typeof raw.placeName === 'string' ? raw.placeName : null,
    requestedPlace: raw.requestedPlace === true,
    requestedPlaceAddress: typeof raw.requestedPlaceAddress === 'string' ? raw.requestedPlaceAddress : null,
    artists: mapArtists(raw.artists),
    // 호환 boolean이 없으면 jsonb 요약의 파트너 확인으로 채운다(LCH-090 ㉣)
    accessibleSeatingCheck: typeof raw.accessibleSeatingCheck === 'boolean' ? raw.accessibleSeatingCheck : (mapAccessibleSeating(raw.accessibleSeating)?.confirmed ?? null),
    accessibleSeating: mapAccessibleSeating(raw.accessibleSeating),
    ...mapPayout(raw),
    salePolicy: Array.isArray(raw.salePolicy) ? raw.salePolicy : [],
    salePolicyNames: mapSalePolicyNames(raw.salePolicyNames),
    events: (Array.isArray(raw.events) ? raw.events : []).map((e) => {
      const x = e as Record<string, unknown>;
      const scale = x.scale === 'LARGE' || x.scale === 'MEDIUM' || x.scale === 'SMALL' ? x.scale : null;
      return {
        eventId: S(x.eventId),
        openAt: S(x.openAt),
        startsAt: S(x.startsAt),
        status: (S(x.status, 'SCHEDULED') as SaleReviewEvent['status']),
        scale,
        pgPrimary: x.pgPrimary === 'TOSS' || x.pgPrimary === 'PORTONE' ? x.pgPrimary : null,
        pgFallback: x.pgFallback === 'TOSS' || x.pgFallback === 'PORTONE' ? x.pgFallback : null,
        added: x.added === true,
        nextOpenAt: typeof x.nextOpenAt === 'string' ? x.nextOpenAt : null,
        nextStartsAt: typeof x.nextStartsAt === 'string' ? x.nextStartsAt : null,
        extraOpenAt: typeof x.extraOpenAt === 'string' ? x.extraOpenAt : null,
      };
    }),
    suspensionApprovalPending: raw.suspensionApprovalPending === true,
    suspension: mapSuspension(raw.suspension),
    aliases: (Array.isArray(raw.aliases) ? raw.aliases : []).filter((a): a is string => typeof a === 'string'),
    version: typeof raw.version === 'number' && Number.isSafeInteger(raw.version) ? raw.version : null,
    youthHarmlessDeclaredAt: typeof raw.youthHarmlessDeclaredAt === 'string' ? raw.youthHarmlessDeclaredAt : null,
    gateZoneGaps: (Array.isArray(raw.gateZoneGaps) ? raw.gateZoneGaps : []).map((g) => ({ name: S((g as Record<string, unknown>).name), missingSeats: N((g as Record<string, unknown>).missingSeats) })),
  };
}

function mapSalePolicyNames(raw: unknown): SalePolicyNames {
  const { grades, lists } = (raw ?? {}) as { grades?: { tierId: string; name: string }[]; lists?: { key: string; name: string }[] };
  return { grades: new Map(grades?.map((g) => [g.tierId, g.name])), lists: new Map(lists?.map((l) => [l.key, l.name])) };
}

/** 목록의 회차 수. 더한 회차는 승인해야 공개되므로 따로 적는다 */
export const roundCountText = ({ eventCount, addedEventCount }: Pick<SaleReviewListItem, 'eventCount' | 'addedEventCount'>): string =>
  addedEventCount > 0 ? `${eventCount}회차 · ${addedEventCount}회차 추가` : `${eventCount}회차`;

/** 입장 게이트가 빠진 구역 줄. 없으면 null */
export function gateZoneLabel(gaps: readonly GateZoneGap[]): string | null {
  if (gaps.length === 0) return null;
  const seats = gaps.reduce((n, g) => n + g.missingSeats, 0);
  const names = gaps.slice(0, 5).map((g) => `${g.name || '이름 없는 구역'} ${g.missingSeats.toLocaleString('ko-KR')}석`).join(', ');
  return `입장 게이트가 없는 좌석 ${seats.toLocaleString('ko-KR')}석: ${names}${gaps.length > 5 ? ` 외 ${gaps.length - 5}구역` : ''}`;
}

export function statusLabel(status: SaleReviewStatus, reapproval: boolean): string {
  if (status === 'SUBMITTED') return reapproval ? '재승인 대기' : '승인 대기';
  if (status === 'REJECTED') return reapproval ? '변경 반려' : '반려';
  if (status === 'APPROVED') return '승인';
  if (status === 'SUSPENDED') return '판매 중지';
  return '초안';
}

/** 지금 승인하거나 반려할 수 있는 상태인가. 서버도 이 둘만 받는다 */
export const isDecidable = (status: SaleReviewStatus): boolean => status === 'SUBMITTED' || status === 'REJECTED';

/** 승인하면 쓰일 시각. 바뀌지 않았으면 공개된 시각이다 */
export const startsAtOf = (e: SaleReviewEvent): string => e.nextStartsAt ?? e.startsAt;
export const openAtOf = (e: SaleReviewEvent): string => e.nextOpenAt ?? e.openAt;

export function initialScales(events: readonly SaleReviewEvent[]): Record<string, ShowScale | ''> {
  return Object.fromEntries(events.map((e) => [e.eventId, e.scale ?? '']));
}

export function validateApproval(detail: SaleReviewDetail, scales: Record<string, ShowScale | ''>): string[] {
  if (detail.events.length === 0) return ['회차가 없습니다'];
  const missing = detail.events.filter((e) => scales[e.eventId] === undefined || scales[e.eventId] === '');
  return missing.length > 0 ? ['모든 회차의 규모를 골라 주세요'] : [];
}

export function approvalBody(detail: SaleReviewDetail, scales: Record<string, ShowScale | ''>) {
  return {
    scales: detail.events.flatMap((e) => {
      const scale = scales[e.eventId];
      return scale === 'LARGE' || scale === 'MEDIUM' || scale === 'SMALL' ? [{ eventId: e.eventId, scale }] : [];
    }),
    ...(detail.placeId !== null ? { placeId: detail.placeId } : {}),
  };
}

/** 운영자가 고른 연결 값(요청 이름 → 아티스트 ID, 공연장 ID) */
export interface ResolvedLinkage {
  artists: Record<string, string>;
  placeId: string | null;
}

/** 새 이름 요청과 새 공연장 요청이 모두 연결됐는지. 비어 있으면 승인할 수 있다 */
export function validateLinkage(detail: SaleReviewDetail, resolved: ResolvedLinkage): string[] {
  const issues: string[] = [];
  const unresolved = detail.artists.filter((a) => a.artistId === null && (resolved.artists[a.name] === undefined || resolved.artists[a.name] === ''));
  if (unresolved.length > 0) issues.push(`새 이름 아티스트마다 연결할 아티스트를 골라 주세요: ${unresolved.map((a) => a.name).join(', ')}`);
  if (detail.requestedPlace && detail.placeId === null && (resolved.placeId === null || resolved.placeId === '')) {
    issues.push('새 공연장 요청은 연결할 공연장을 골라 주세요');
  }
  return issues;
}

/**
 * 승인 본문: 회차 규모·고른 공연장·요청 이름별 아티스트만 낸다(artistIds·aliases 없음).
 * 운영자가 표시 사항의 휠체어석 줄을 확인했으면(seatingChecked) accessibleSeatingCheck: true를 싣는다(ADR-0401 결정 1)
 */
export function linkageBody(detail: SaleReviewDetail, resolved: ResolvedLinkage, scales: Record<string, ShowScale | ''>, seatingChecked = false) {
  const artists = detail.artists
    .filter((a) => a.artistId === null)
    .flatMap((a) => {
      const artistId = resolved.artists[a.name];
      return artistId === undefined || artistId === '' ? [] : [{ name: a.name, artistId }];
    });
  const placeId = resolved.placeId ?? detail.placeId;
  return {
    scales: detail.events.flatMap((e) => {
      const scale = scales[e.eventId];
      return scale === 'LARGE' || scale === 'MEDIUM' || scale === 'SMALL' ? [{ eventId: e.eventId, scale }] : [];
    }),
    ...(placeId !== null && placeId !== '' ? { placeId } : {}),
    ...(artists.length > 0 ? { artists } : {}),
    ...(seatingChecked ? { accessibleSeatingCheck: true } : {}),
  };
}

/** 찾기 목록을 고르기 항목으로. 화면이 같은 모양을 쓴다 */
export function artistOptions(items: readonly { artistId: string; name: string }[]): { value: string; label: string }[] {
  return items.map((a) => ({ value: a.artistId, label: a.name }));
}

export function placeOptions(items: readonly { placeId: string; name: string; address: string }[]): { value: string; label: string }[] {
  return items.map((p) => ({ value: p.placeId, label: `${p.name} · ${p.address}` }));
}

/** 수요 예측 응답(ADR-0078 결정 1). 모르는 모양이면 null이고 화면은 '읽지 못함'을 적는다 */
export function mapDemandForecast(raw: unknown): DemandForecastSummary | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const subscribers = num(r.subscribers);
  const expectedMedian = num(r.expectedMedian);
  const expectedUpper = num(r.expectedUpper);
  const scale = (x: unknown): ShowScale | null => (x === 'LARGE' || x === 'MEDIUM' || x === 'SMALL' ? x : null);
  const suggestedScale = scale(r.suggestedScale);
  if (subscribers === null || expectedMedian === null || expectedUpper === null || suggestedScale === null) return null;
  return {
    subscribers,
    ratioMedian: num(r.ratioMedian) ?? 0,
    ratioUpper: num(r.ratioUpper) ?? 0,
    sampleCount: num(r.sampleCount) ?? 0,
    defaultRatioUsed: r.defaultRatioUsed === true,
    expectedMedian,
    expectedUpper,
    suggestedScale,
    currentScale: scale(r.currentScale),
    raiseSuggested: r.raiseSuggested === true,
  };
}

const SCALE_LABELS: Record<ShowScale, string> = { LARGE: '대형', MEDIUM: '중형', SMALL: '소형' };
export const scaleLabel = (scale: ShowScale | null): string => (scale ? SCALE_LABELS[scale] : '정하지 않음');

/** 사람 수를 읽기 쉽게(예 '17.2만', '1,200') */
export const peopleText = (n: number): string => (n >= 10_000 ? `${(Math.round(n / 1_000) / 10).toLocaleString('ko-KR')}만` : Math.round(n).toLocaleString('ko-KR'));

/** 예측 한 줄(d5 §7.9 그림). 기본 비율로 계산했다는 표시는 화면이 따로 붙인다 */
export function demandForecastLabel(f: DemandForecastSummary): string {
  return `오픈 알림 구독 ${f.subscribers.toLocaleString('ko-KR')}명 × 구독 대비 진입 비율(중앙 ${f.ratioMedian.toFixed(1)}·상단 ${f.ratioUpper.toFixed(1)}, 비슷한 지난 회차 ${f.sampleCount}개) → 예상 진입 ${peopleText(f.expectedMedian)}~${peopleText(f.expectedUpper)}명 · 제안 ${scaleLabel(f.suggestedScale)}`;
}

/** 수요 예측 줄의 글 */
export function forecastText(read: ForecastRead): string {
  switch (read.status) {
    case 'loading':
      return '불러오는 중…';
    case 'failed':
      return '읽지 못했습니다';
    case 'unpublished':
      return '아직 예측할 자료가 없습니다. 추가 회차는 승인해서 공개한 뒤부터 오픈 알림 신청을 받습니다';
    case 'ready':
      return demandForecastLabel(read.forecast);
  }
}

/** 규모 올리기 화면 막힘. 서버가 같은 규칙을 다시 보고, 화면은 이유를 먼저 보인다(ADR-0078) */
export function scaleRaiseIssues(current: ShowScale | null | undefined, next: ShowScale | null, reason: string): string[] {
  const issues: string[] = [];
  if (next === null || next === undefined) issues.push('올릴 규모를 골라 주세요');
  else if (next === 'SMALL' || current === null || current === undefined || scaleRankOf(next) <= scaleRankOf(current)) issues.push('지금보다 큰 규모만 올릴 수 있습니다');
  const value = reason.trim();
  if (value === '') issues.push('사유를 적어 주세요');
  else if (value.length > 500) issues.push('사유는 500자까지 적을 수 있습니다');
  return issues;
}

function scaleRankOf(s: ShowScale): number {
  return s === 'LARGE' ? 2 : s === 'MEDIUM' ? 1 : 0;
}

/** 규모 올리기 본문(openapi createOpsEventScaleChange). 올리기는 LARGE·MEDIUM만 받는다 */
export function scaleChangeBody(_eventId: string, scale: 'MEDIUM' | 'LARGE', reason: string, intervalException = false) {
  return {
    scale,
    reason: reason.trim(),
    ...(intervalException ? { intervalException: true } : {}),
  };
}

export type SuspensionReasonCode = 'SELLER_IDENTITY' | 'LEGAL_REQUEST' | 'FRAUD_SUSPECTED' | 'OTHER';

const SUSPENSION_REASON_LABELS: Record<SuspensionReasonCode, string> = {
  SELLER_IDENTITY: '판매자 신원',
  LEGAL_REQUEST: '법적 요청',
  FRAUD_SUSPECTED: '사기 의심',
  OTHER: '기타',
};

/** 판매 중지 사유 코드의 화면 문구(ADR-0123 결정 2, d5 §7.9 ④) */
export function suspensionReasonLabel(code: SuspensionReasonCode): string {
  return SUSPENSION_REASON_LABELS[code];
}

/** 판매 중지·재개 요청 대상: 공개된 회차 가운데 취소되지 않은 것. 서버가 판매 종료 전 회차만 집행한다 */
export function suspensionTargets(detail: SaleReviewDetail): SaleReviewEvent[] {
  return detail.events.filter((e) => e.status !== 'CANCELLED' && !e.added);
}

/**
 * 판매 중지 동안 오픈 시각이 지난 회차. 재개는 중지 때 판매 중이던 회차와 아직 오픈 전인 회차만 열므로,
 * 이 회차들은 파트너가 오픈 시각을 바꿔 다시 승인을 받아야 한다(ADR-0123 결정 5, d5 §7.9 '재개할 수 없는 회차').
 * 중지한 때를 모르면 오픈 시각이 지난 회차를 모두 알린다
 */
export function suspensionPastOpenTargets(detail: SaleReviewDetail, nowMs: number): SaleReviewEvent[] {
  const suspendedAt = detail.suspension ? Date.parse(detail.suspension.suspendedAt) : Number.NEGATIVE_INFINITY;
  return suspensionTargets(detail).filter((e) => {
    const openAt = Date.parse(e.openAt);
    const startsAt = Date.parse(e.startsAt);
    // 아직 시작하지 않은 회차만 경고한다. 이미 시작한 회차는 다시 열 일이 없다
    return !Number.isNaN(openAt) && openAt > suspendedAt && openAt <= nowMs && (Number.isNaN(startsAt) || startsAt > nowMs);
  });
}

/**
 * 판매 중지·재개 요청(ADR-0123 결정 2, SCR-048). 회차마다 나누는 운영 명령이지만 같은 참조(suspensionRef)를 써
 * 두 번째 사람이 승인할 때 한 업무로 묶인다. 화면은 이 명령을 POST /v1/ops/commands로 보내고 승인은 운영 명령 화면이 받는다.
 */
export function saleSuspensionIssues(detail: SaleReviewDetail, kind: 'SALE_STOP' | 'SALE_RESUME', reason: string): string[] {
  const issues: string[] = [];
  const value = reason.trim();
  if (value === '') issues.push('사유를 적어 주세요');
  else if (value.length > 1_000) issues.push('사유는 1,000자까지 적을 수 있습니다');
  if (kind === 'SALE_STOP' && detail.status !== 'APPROVED') issues.push('승인된 공연만 판매 중지를 요청할 수 있습니다');
  if (kind === 'SALE_RESUME' && detail.status !== 'SUSPENDED') issues.push('판매 중지된 공연만 판매 재개를 요청할 수 있습니다');
  if (suspensionTargets(detail).length === 0) issues.push('판매 중지·재개할 회차가 없습니다');
  return issues;
}

export function saleSuspensionCommand(
  detail: SaleReviewDetail,
  kind: 'SALE_STOP' | 'SALE_RESUME',
  reasonCode: SuspensionReasonCode,
  reason: string,
): { commands: { type: 'SALE_STOP' | 'SALE_RESUME'; reason: string; params: { eventId: string; reasonCode: SuspensionReasonCode; suspensionRef: string } }[]; issues: string[] } {
  const issues = saleSuspensionIssues(detail, kind, reason);
  if (issues.length > 0) return { commands: [], issues };
  const suspensionRef = crypto.randomUUID();
  return {
    commands: suspensionTargets(detail).map((e) => ({ type: kind, reason: reason.trim(), params: { eventId: e.eventId, reasonCode, suspensionRef } })),
    issues: [],
  };
}

/**
 * 판매 중지·재개 요청(POST /v1/ops/commands)의 오류 문구. 승인·규모 올리기와 달리 재인증(403 reauth-required)과
 * 이미 처리 중인 멱등 요청(409), 회차 취소 확정(409)을 구분한다(openapi createOpsCommand).
 */
export function saleSuspensionProblem(e: unknown): { kind: SaleReviewProblemKind; message: string; reload: boolean } {
  const p = (typeof e === 'object' && e !== null ? e : {}) as ProblemLike;
  if (p.status === 403) {
    if (p.type === 'reauth-required') return { kind: 'forbidden', message: '다시 인증이 필요합니다. 비밀번호와 인증 앱 코드로 다시 인증해 주세요.', reload: false };
    return { kind: 'forbidden', message: '판매 중지·재개는 운영자·총괄 책임자만 요청할 수 있습니다.', reload: false };
  }
  if (p.status === 409) {
    if (p.type === 'event-cancelled') return { kind: 'conflict', message: '회차 취소가 확정된 회차는 판매 재개를 요청할 수 없습니다. 목록을 새로 고칩니다.', reload: true };
    if (p.type === 'idempotency-request-in-progress') return { kind: 'conflict', message: '같은 요청을 처리 중입니다. 잠시 뒤 화면을 새로 고쳐 주세요.', reload: false };
    return { kind: 'conflict', message: '지금 상태에서는 판매 중지·재개를 요청할 수 없습니다. 화면을 새로 고칩니다.', reload: true };
  }
  if (p.status === 422) {
    if (p.type === 'idempotency-key-reused') return { kind: 'validation', message: '같은 키로 다른 요청을 보냈습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.', reload: true };
    if (p.type === 'command-out-of-range') return { kind: 'validation', message: '안전 한계를 벗어난 요청입니다. 사유와 회차를 확인해 주세요.', reload: false };
    return { kind: 'validation', message: '사유 코드와 사유를 확인해 주세요.', reload: false };
  }
  if (p.status === 400) return { kind: 'validation', message: '요청 형식을 확인해 주세요. 화면을 새로 고친 뒤 다시 시도해 주세요.', reload: false };
  if (p.status === 503) return { kind: 'server', message: '재인증 확인을 하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  if (typeof p.status === 'number' && p.status >= 500) return { kind: 'server', message: '서버가 잠시 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  return { kind: 'unknown', message: '판매 중지·재개를 요청하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}

export function validateRejection(reason: string): string | null {
  const value = reason.trim();
  if (value === '') return '반려 사유를 적어 주세요';
  if (value.length > 1000) return '반려 사유는 1,000자까지 적을 수 있습니다';
  return null;
}

export type SaleReviewProblemKind = 'conflict' | 'forbidden' | 'validation' | 'notfound' | 'server' | 'unknown';

export function saleReviewProblem(e: unknown): { kind: SaleReviewProblemKind; message: string; reload: boolean } {
  const p = (typeof e === 'object' && e !== null ? e : {}) as ProblemLike;
  if (p.status === 403) return { kind: 'forbidden', message: '이 화면을 쓸 권한이 없습니다. 열람자·CS는 읽기만 할 수 있습니다.', reload: false };
  if (p.status === 404) return { kind: 'notfound', message: '공연을 찾을 수 없습니다. 목록을 새로 고칩니다.', reload: true };
  if (p.status === 409) {
    if (p.type === 'open-interval-conflict') return { kind: 'conflict', message: '다른 대형 공연과 오픈 30분 안입니다. 파트너에게 반려해 주세요.', reload: true };
    if (p.type === 'sale-review-not-submitted') return { kind: 'conflict', message: '승인 대기 중인 공연이 아닙니다. 목록을 새로 고칩니다.', reload: true };
    if (p.type === 'sale-review-payout-registration-incomplete') return { kind: 'conflict', message: '지급대행 등록이 끝나지 않아 승인할 수 없습니다. 결제사 설정을 확인해 주세요.', reload: true };
    if (p.type === 'seatmap-geometry-locked' || p.type === 'sale-setting-locked') return { kind: 'conflict', message: '오픈이 가깝거나 지난 회차가 있어 바뀐 좌석 배치나 가격을 승인할 수 없습니다. 파트너가 변경을 취소하도록 반려해 주세요.', reload: false };
    if (p.type === 'artist-exists' || p.type === 'place-exists') return { kind: 'conflict', message: '같은 이름이 이미 있습니다. 기존 항목을 골라 주세요.', reload: false };
    return { kind: 'conflict', message: '지금 상태에서는 승인하거나 반려할 수 없습니다. 목록을 새로 고칩니다.', reload: true };
  }
  if (p.status === 422) {
    if (p.type === 'sale-review-artists-missing') return { kind: 'validation', message: '새 이름 아티스트마다 연결할 아티스트를 골라 주세요.', reload: false };
    if (p.type === 'sale-review-place-missing') return { kind: 'validation', message: '새 공연장 요청은 연결할 공연장을 골라 주세요.', reload: false };
    if (p.type === 'sale-review-list-missing') return { kind: 'validation', message: '판매 정책이 쓰는 명단이 없습니다. 파트너에게 반려해 주세요.', reload: false };
    if (p.type === 'sale-review-gate-zone-missing') return { kind: 'validation', message: '입장 게이트가 정해지지 않은 좌석이 있어 승인할 수 없습니다. 파트너가 좌석맵을 고치도록 반려해 주세요.', reload: false };
    if (p.type === 'sale-review-seatmap-missing') return { kind: 'validation', message: '판매할 좌석이 있는 좌석맵이 없어 승인할 수 없습니다. 파트너가 모든 구역에 좌석을 넣어 저장하도록 반려해 주세요.', reload: false };
    if (p.type === 'sale-review-open-passed') {
      const count = Array.isArray(p.extensions?.eventIds) ? p.extensions.eventIds.length : 0;
      return { kind: 'validation', message: `오픈 시각이 이미 지난 회차${count > 0 ? ` ${count}개` : ''}가 있어 승인할 수 없습니다. 파트너가 오픈 시각을 고치도록 반려해 주세요.`, reload: false };
    }
    if (p.type === 'sale-review-images-missing') return { kind: 'validation', message: '포스터나 상세 이미지가 모두 내려가 승인할 수 없습니다. 파트너가 그림을 새로 올리도록 반려해 주세요.', reload: false };
    if (p.type === 'sale-review-pg-unavailable') return { kind: 'validation', message: '이 회차에 정한 결제사를 지금 쓸 수 없습니다. 운영 명령의 [결제사 지정]에서 다른 결제사로 바꾼 뒤 다시 승인해 주세요.', reload: false };
    if (p.type === 'sale-review-scales-missing') return { kind: 'validation', message: '회차가 바뀌어 규모가 빠진 회차가 있습니다. 다시 읽었으니 모든 회차의 규모를 골라 주세요.', reload: true };
    return { kind: 'validation', message: '승인 조건을 다시 확인해 주세요.', reload: false };
  }
  if (p.status === 400) return { kind: 'validation', message: '입력한 값을 다시 확인해 주세요.', reload: false };
  if (p.status === 503 && p.type === 'seatmap-publish-unavailable') return { kind: 'server', message: '좌석맵을 공개하지 못해 승인하지 않았습니다. 그 사이 좌석맵이 바뀌었을 수 있으니 내용을 다시 확인하고 승인해 주세요.', reload: true };
  if (p.status === 503 && p.type === 'payout-dependency-unavailable') return { kind: 'server', message: '지급대행 등록을 확인하지 못해 승인하지 않았습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  if (typeof p.status === 'number' && p.status >= 500) return { kind: 'server', message: '서버가 잠시 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  return { kind: 'unknown', message: '요청을 보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}

/** 이 회차를 정한 채로 여는 관제 화면(?event=). 메뉴에 있는 화면만 준다(d5 §3.3 역할별 메뉴) */
export function eventLinks(eventId: string, role: string, designations: readonly string[]): { label: string; to: string }[] {
  const q = `?event=${encodeURIComponent(eventId)}`;
  const cs = role === 'cs_agent' || role === 'cs_lead';
  return [
    { label: '대시보드', to: `/dashboard${q}` },
    ...(cs ? [{ label: '봇 표본 검토', to: `/bot-review${q}` }] : [{ label: '운영 명령', to: `/commands${q}` }]),
    { label: '감사·리플레이', to: `/audit${q}` },
    ...(designations.includes('FRAUD_INVESTIGATOR') && (role === 'commander' || role === 'cs_lead') ? [{ label: '부정 거래 조사', to: `/investigations${q}` }] : []),
  ];
}

/** 고른 공연 하나를 읽지 못했을 때의 글(목록은 그대로 둔다) */
export function saleReviewDetailProblem(e: unknown): string {
  const p = saleReviewProblem(e);
  return p.kind === 'notfound' ? '이 공연의 판매 승인을 찾을 수 없습니다. 왼쪽 목록에서 다시 골라 주세요.' : p.message;
}

/** 규모 올리기 오류 문구(ADR-0078). 승인 오류와 달리 '파트너에게 반려'가 아니라 운영자가 다시 고른다 */
export function scaleProblem(e: unknown): { message: string; reload: boolean } {
  const p = (typeof e === 'object' && e !== null ? e : {}) as ProblemLike;
  if (p.status === 403 && p.type !== 'reauth-required') return { message: '규모 올리기는 운영자·총괄 책임자만 할 수 있습니다. 간격 예외는 총괄 책임자만 할 수 있습니다.', reload: false };
  if (p.status === 404) return { message: '회차를 찾을 수 없습니다. 화면을 새로 고칩니다.', reload: true };
  if (p.status === 403 && p.type === 'reauth-required') return { message: '다시 인증해야 합니다. 비밀번호·인증 앱 코드와 패스키로 확인해 주세요.', reload: false };
  if (p.status === 409 && p.type === 'open-interval-conflict') return { message: '다른 대형 공연과 30분 안입니다. 총괄 책임자의 간격 예외가 필요합니다.', reload: false };
  if (p.status === 409 && p.type === 'scale-change-closed') return { message: 'T-30분 점검이 시작되어 규모를 올릴 수 없습니다.', reload: true };
  if (p.status === 422) return { message: '지금보다 큰 규모와 1~500자 사유를 확인해 주세요.', reload: false };
  if (p.status === 503) return { message: '서버가 잠시 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  if (typeof p.status === 'number' && p.status >= 500) return { message: '서버가 잠시 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
  return { message: '규모를 올리지 못했습니다. 잠시 뒤 다시 시도해 주세요.', reload: false };
}

/** operator·commander만 승인·반려한다. 역할을 모르면(실제 세션) 서버 판정에 맡기고 true다 */
export function canAct(role: ConsoleRole | null): boolean {
  return role === null || role === 'operator' || role === 'commander';
}

/** viewer·operator·commander·cs_agent·cs_lead가 읽는다. 역할을 모르면 true다 */
export function canRead(role: ConsoleRole | null): boolean {
  return role === null || role === 'viewer' || role === 'operator' || role === 'commander' || role === 'cs_agent' || role === 'cs_lead';
}
