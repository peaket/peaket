// 도메인 층: 판매 정책 규칙·회차 고치기·판매 자격 명단의 저장소 포트(ADR-0261 결정 1·2·4·6~9, docs/data.md §5 경합 줄). 어댑터가 구현한다.
// 파트너 경로는 행 보안 대상 사용자(core_partner)로 접속하고 트랜잭션에 테넌트를 건다. 조회에도 테넌트 조건을 넣는다(범위 인자, 행 보안은 2차 방어).
// 쓰기는 공연 행을 FOR NO KEY UPDATE로 잡은 트랜잭션(등록·이미지·좌석맵과 같은 잠금) 안에서 한다.
import type { LayoutDoc } from './seatmap-layout.js';
import type { ExtraOpenChangeRow, ExtraOpenRow } from './extra-open.js';
import type { OpenDelayRow } from './open-delay.js';
import type { ScaleChangeRow } from './scale-change-audit.js';
import type { GateZoneGap } from '@peaket/validation/seatmap-checks';
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import type { PartnerInboxEntry } from '../../notify/index.js';
import type { AccessibleSeatingRecord, EventStatus, SaleReview } from './production.js';
import type { SaleApprovalInput } from './sale-approval.js';
import type { ShowScale } from './show-scale.js';
import type { ImageKind } from './production-image.js';
import type { OnceSteps, RequestOnce } from './ports.js';
import type { PendingEvent } from './registration.js';
import type { OpsSaleReviewDetail, OpsSaleReviewPage, OpsSaleReviewQuery, PartnerSaleReviewView } from './sale-review.js';
import type { SaleReviewSeller } from './sale-review-seller.js';
import type { SellerRow } from './event-detail.js';
import type { StoredSellerChange } from './seller-profile.js';

/** 회차 고치기로 바꿀 수 있는 칸(openapi PartnerEventUpdate) */
export interface EventEditable {
  openAt: Date;
  lobbyMinutes: number;
  entryOpensAt: Date | null;
  startsAt: Date;
  endsAt: Date;
  lobbyShuffle: boolean;
  openBatch: boolean;
  seatAssignment: 'PICK' | 'AUTO';
  perPersonLimit: number;
  /** 가상계좌를 받는 회차인가(POL-014). 대형으로 승인된 회차는 이 값과 상관없이 받지 않는다 */
  virtualAccountAllowed: boolean;
}

/** 회차 칸의 두 값이 같은가(시각은 밀리초로 견준다) */
export const sameEventValue = (a: unknown, b: unknown): boolean =>
  a instanceof Date || b instanceof Date ? (a as Date | null)?.getTime() === (b as Date | null)?.getTime() : a === b;

/** event 행 하나(공개본 값)와 판 */
export interface SaleEventRow extends EventEditable {
  eventId: string;
  status: EventStatus;
  version: number;
  /** 재입장 허용 여부(POL-018). 없으면 불허로 본다 */
  reentryAllowed?: boolean;
  /** 입장 기록 마감 시각(아직이면 null) */
  entryClosedAt?: Date | null;
  /** 공연의 배치본(승인 전에는 없을 수 있다) */
  venueId?: string | null;
  /** 판매 승인 때 정한 공연 규모(회차 칸, ADR-0093). 승인 전에는 없다 */
  scale?: 'LARGE' | 'MEDIUM' | 'SMALL';
  /** 판매 승인 때 그 파트너의 지금 계약 수수료율을 고정한 값(만분율, ADR-0060·0320). 계약이 없으면 없다 */
  commissionRateBp?: number;
  /** 판매 승인 때 고정한 회차 결제사 지정(payment §2.2, ADR-0062 결정 33). 승인 전에는 없다 */
  pgPrimary?: 'TOSS' | 'PORTONE';
  pgFallback?: 'TOSS' | 'PORTONE';
  /** 취소되지 않은 가장 늦은 추가 오픈 시각(ADR-0707). 지난 것도 그대로 둔다: 읽는 쪽이 지난 값을 무시한다 */
  extraOpenAt?: Date | null;
}

/** 저장한 명단 정보(구성원은 싣지 않는다) */
export interface StoredList {
  id: string;
  key: string;
  name: string;
  memberCount: number;
  version: number;
  /** 사본 판(전역 순번, 사본에 닿는 일마다 새 번호, 리뷰 H1) */
  copySeq: number;
  /** 사본으로 넘긴 마지막 판(못 넘겼으면 copySeq보다 작거나 NULL) */
  copiedSeq: number | null;
  uploadedAt: Date;
  lockedAt: Date | null;
  destroyDueAt: Date;
}

/** 잠근 공연에서 읽은 판매 상태 */
export interface SaleState {
  production: {
    id: string;
    promoterId: string;
    /** 공연 제목(production.title). 관제 회차 취소 상세가 회차 ID 대신 보인다(RV-01). 시험 대역은 비울 수 있다 */
    title?: string;
    saleReview: SaleReview;
    saleApprovedAt: Date | null;
    /** production.sale_policy(승인 이력이 있으면 마지막 승인 내용) */
    rules: SalePolicyRule[];
    /** pending_revision.salePolicy(재승인 대기 변경분의 규칙). 없으면 undefined */
    pendingRules: SalePolicyRule[] | undefined;
    salePolicyVersion: number;
    /** 마지막 판매 승인 요청 시각(production.sale_submitted_at, BAT-616). 승인·변경 취소 뒤에는 null */
    saleSubmittedAt?: Date | null;
    /** 마지막 반려 사유(production.rejection_reason, BAT-616). REJECTED가 아니면 null */
    rejectionReason?: string | null;
    /** 지금 저장된 러닝타임(분). 회차 고치기가 종료 예정과 견준다(ADR-0507 결정 1). 적지 않았거나 손으로 만든 옛 상태면 없다 */
    runningMinutes?: number | null;
    /** 기획사·제작사(production.kopis_fields.producer). 적지 않았으면 없다 */
    producer?: string | undefined;
    /** 등록 공연장이나 새 공연장 요청이 있는지(판매 승인 요청 422 검사). 손으로 만든 옛 상태에는 없을 수 있다 */
    hasPlace?: boolean;
    /** 파트너가 새 이름으로 요청한 아티스트(승인 때 운영자가 잇는다, LCH-080 잔여). 없으면 없음 */
    requestedArtists?: { name: string; sortOrder: number }[];
    /** 등록된 아티스트(보이는 순서). 승인 전 등록 때 잇거나 승인 때 더한다 */
    artists?: { artistId: string; name: string; sortOrder: number }[];
    /** 새 공연장 요청(이름·주소). 승인 때 placeId로 잇고 비운다 */
    requestedPlace?: { name: string; address: string } | null;
    /**
     * 판매 재개 때 다시 열지 않은 회차(production.suspension_leftover_event_ids, ADR-0401 결정 2).
     * 재승인·정비가 이 가운데 오픈 시각이 미래로 바뀐 회차의 판매 중지 표시만 푼다. 없으면 빈 목록이다
     */
    suspensionLeftoverEventIds?: string[];
  };
  /** event 행(공개본) */
  events: SaleEventRow[];
  /** pending_revision.eventChanges(회차 ID → 바뀐 칸만) */
  eventChanges: Record<string, Partial<EventEditable>>;
  /** 승인 뒤 더한 회차(변경분) */
  addedEvents: PendingEvent[];
  /** 지금 배치본의 등급 ID(재승인 대기 판이 있으면 그 판의 것) */
  grades: string[];
  lists: StoredList[];
}

/** 명단 행 쓰기(같은 키면 그 행을 고친다) */
export interface ListWrite {
  id: string;
  key: string;
  name: string;
  memberCount: number;
  /** 파일 확인 값(SaleEligibilityFileMac의 HMAC-SHA256). 이름과 달리 키 없는 SHA-256이 아니다(ADR-0471 결정 6) */
  fileSha256: Uint8Array;
  version: number;
  uploadedAt: Date;
  uploadedBy: string;
  lockedAt: Date | null;
  destroyDueAt: Date;
}

export interface SaleTx {
  /** 멱등 기록을 이 트랜잭션에 함께 적는다. 트랜잭션의 첫 쓰기로 부른다 */
  once<T>(once: RequestOnce, steps: OnceSteps<T>): Promise<T>;
  state(): Promise<SaleState>;
  /** 잠근 공연에 올라간 이미지의 종류. 관제가 내린 그림은 뺀다 */
  imageKinds(): Promise<ReadonlySet<ImageKind>>;
  /** 관제가 내려 보이는 그림이 하나도 남지 않은 종류(ADR-0582 결정 6) */
  takenDownImageKinds(): Promise<ReadonlySet<ImageKind>>;
  /** 승인하면 쓰일 좌석맵(재승인 대기 판이 있으면 그 판)에서 입장 게이트 구역이 빠진 구역(ADR-0554). 좌석맵이 없으면 빈 목록 */
  gateZoneGaps(): Promise<GateZoneGap[]>;
  /** 승인할 좌석맵(ADR-0610 결정 3·4). 저장한 배치가 없으면 undefined */
  approvalLayout(): Promise<ApprovalLayout | undefined>;
  /** 행에 있는 배치(마지막 승인 내용). 오픈이 가까운 재승인이 대기 판과 견준다 */
  approvedLayout(): Promise<LayoutDoc | undefined>;
  /** 대기 판을 행으로 옮기고 게시한 판으로 적는다. 공개 위치의 팬 파일은 부르는 쪽이 먼저 쓴다 */
  publishPendingLayout(doc: LayoutDoc, version: number): Promise<void>;
  /** from~to의 공개 중인 다른 공연 회차 오픈 시각(회차 더하기와 같은 판정, ADR-0198 결정 2) */
  otherOpenTimes(from: Date, to: Date, excludeProductionId: string): Promise<Date[]>;
  /**
   * 규칙을 판과 함께 쓴다. rows: production.sale_policy를 바로 고친다(승인 이력 없음). pending: pending_revision.salePolicy에만 두고 판매 승인 상태를 바꾼다
   */
  saveRules(rules: SalePolicyRule[], version: number, where: 'rows' | 'pending', saleReview: SaleReview): Promise<void>;
  /** 승인 이력이 없는 공연: event 행의 칸과 판을 고친다 */
  updateEvent(eventId: string, patch: Partial<EventEditable>, version: number): Promise<void>;
  /** 회차 입장 정책(재입장)과 판을 고친다. 재승인 대상이 아니라 승인 이력이 있어도 공개본을 바로 바꾼다(ADR-0536) */
  setReentryAllowed(eventId: string, reentryAllowed: boolean, version: number): Promise<void>;
  /** 승인 이력이 있는 공연: event 행은 판만 올리고 바뀐 칸을 pending_revision.eventChanges[회차 ID]에 합쳐 두며 판매 승인 상태를 바꾼다 */
  savePendingEventChange(eventId: string, changes: Partial<EventEditable>, version: number, saleReview: SaleReview): Promise<void>;
  /** 명단의 잠금·파기 시각을 고친다 */
  setListTimes(listId: string, lockedAt: Date | null, destroyDueAt: Date): Promise<void>;
  /** 그 공연 명단 모두에 새 사본 판을 매긴다(규칙 저장·회차 고치기처럼 사본의 회차·수명이 바뀌는 일, 리뷰 H1) */
  touchCopies(): Promise<void>;
  /** 명단 행을 넣거나(새 키) 고치고(같은 키) 구성원을 바꿔 넣는다(옛 구성원을 기본 키 차례로 5,000행 [가정]씩 지우고 5,000행씩 넣는다). 새 사본 판을 돌려준다 */
  putList(row: ListWrite, accountIds: readonly string[]): Promise<number>;
  /** 구성원(5,000행씩)과 명단 행을 지우고 지운 기록(새 사본 판)을 남긴다. 그 판을 돌려준다(리뷰 S1) */
  deleteList(listId: string, listKey: string, now: Date): Promise<number>;
  /** 판매 승인: pending_revision을 공개본으로 옮기고 규모·결제사 칸을 정한다(판매 승인 LCH-080) */
  approve(input: SaleApprovalInput): Promise<SaleState>;
  /** 판매 승인 뒤 회차 규모 올리기(ADR-0078). 판을 올리고 규모를 쓴다 */
  setEventScale(eventId: string, scale: ShowScale, version: number): Promise<void>;
  /** 규모 올리기의 사유와 한 사람을 같은 트랜잭션에서 남긴다(event_scale_change). 커밋 뒤 관제 감사 기록으로 보낸다 */
  recordScaleChange(row: ScaleChangeRow): Promise<void>;
  /** 오픈을 미룬다(ADR-0706): 회차와 core DB 사본의 오픈 시각, 처음 알린 오픈 시각, 기록 한 줄, 검색 문서를 함께 고친다. 판은 대기열 사본의 판보다 커야 받아진다 */
  delayOpen(row: OpenDelayRow): Promise<void>;
  /** 그 회차의 추가 오픈(최근 것부터, EXTRA_OPEN_LIST_MAX개까지) */
  extraOpens(eventId: string): Promise<ExtraOpenRow[]>;
  /** 추가 오픈과 변경 기록을 넣고 회차의 판을 올린다. 판이 대기열 사본의 판보다 커야 받아진다 */
  scheduleExtraOpen(row: ExtraOpenRow, change: ExtraOpenChangeRow): Promise<void>;
  /** 추가 오픈을 취소로 적고 변경 기록을 넣고 회차의 판을 올린다 */
  cancelExtraOpen(row: ExtraOpenRow, change: ExtraOpenChangeRow): Promise<void>;
  /** from~to에 오픈하는 다른 공연의 대형(LARGE) 회차 오픈 시각. 규모 올리기 간격 검사에 쓴다(ADR-0078) */
  largeOpenTimes(from: Date, to: Date, excludeProductionId: string): Promise<Date[]>;
  /** 판매 승인 반려: 사유를 남기고 상태만 바꾼다. pending_revision은 다음 수정·재요청에 남긴다 */
  reject(reason: string, now: Date): Promise<void>;
  /** 같은 트랜잭션에서 파트너 콘솔 알림함에 한 줄 넣는다(ADR-0509 결정 2). 되돌려지면 알림도 없다 */
  notifyPartner(entry: PartnerInboxEntry): Promise<void>;
  /** 그 파트너의 지금 계약 수수료율(만분율). 계약이 없으면 undefined(임의 1000bp를 만들지 않는다) */
  currentCommissionRateBp(promoterId: string): Promise<number | undefined>;
  /**
   * 판매 승인 요청(BAT-616, ADR-0327): production을 SUBMITTED로, sale_submitted_at을 지금으로 쓴다.
   * 판매자 정보는 비어 있던 칸만 채우고, 저장된 값과 다른 항목은 변경 요청으로 넣는다(ADR-0665 결정 4).
   * 반려 사유는 지우고 휠체어석 확인을 남긴다. 같은 상태에서 다시 불러도 행·시각을 새로 만들지 않는다(부르는 쪽이 먼저 가른다).
   */
  requestReview(input: ReviewRequestWrite): Promise<void>;
  /** 이 공연의 판매자 정보와 검토 중인 변경 요청. 판매자 행을 잠가 관제의 결정과 겹치지 않는다. 판매자 행이 없으면 undefined */
  reviewSeller(): Promise<SaleReviewSeller | undefined>;
  /**
   * 변경 취소(승인 이력이 있는 공연): pending_revision과 대기 좌석맵을 비우고 APPROVED로 돌아간다. sale_submitted_at·rejection_reason도 비운다.
   * 부를 수 있는 상태인지는 유스케이스가 먼저 본다.
   */
  cancelReview(): Promise<void>;
  /** 이 회차들에 이어진 굿즈·부가 상품이 있는가 */
  hasLinkedProducts(eventIds: readonly string[]): Promise<boolean>;
  /** 지운 명단의 사본을 아직 다 치우지 못했는가 */
  hasListDrops(): Promise<boolean>;
  /** 승인된 적이 없는 공연을 회차·배치본·이미지 행과 함께 지운다. 파일을 치울 이미지 ID를 돌려준다. 명단과 이어진 상품이 없는지는 부르는 쪽이 먼저 본다 */
  deleteProduction(): Promise<string[]>;
  /** 승인된 적이 없는 공연의 회차 하나를 지운다 */
  deleteEvent(eventId: string): Promise<void>;
  /** 승인 뒤 더해 변경분에만 있는 회차를 뺀다 */
  dropAddedEvent(eventId: string): Promise<void>;
  /** 판매 중지 표시를 푼(또는 풀 필요가 없어진) 회차를 남은 목록에서 뺀다. 목록이 비면 null로 둔다(ADR-0401 결정 2) */
  releaseSuspensionLeftovers(eventIds: readonly string[]): Promise<void>;
}

/** 승인할 좌석맵: 대기 판이 있으면 그 판, 없으면 행 판이다 */
export interface ApprovalLayout {
  /** 행 판을 공개 위치에 게시했으면 그 판(venue.published_version), 아니면 null */
  publishedVersion: number | null;
  /** staged: 대기 판의 팬 파일을 준비 위치에 썼는가. 모든 구역에 좌석이 있어야 쓴다 */
  pending: { version: number; doc: LayoutDoc; staged: boolean } | null;
}

/** 잠금 밖에서 먼저 보는 공연(소속·승인 이력·판매 중지). 잠금 안에서 다시 본다 */
export interface SaleOwnerView {
  approvedBefore: boolean;
  suspended: boolean;
}

/** 판매 승인 요청이 한 트랜잭션에 쓰는 것 */
export interface ReviewRequestWrite {
  /** 바로 채울 판매자 칸(planSaleReviewSeller의 fill) */
  fill: Partial<SellerRow>;
  /** 관제가 검토할 새 변경 요청. 없으면 undefined */
  sellerChange: { requestId: string; stored: StoredSellerChange } | undefined;
  accessible: AccessibleSeatingRecord;
  now: Date;
}

export interface SaleStore {
  /** 공연의 판매자(테넌트). 관제 판매 승인은 요청에 테넌트가 없어 이 값으로 잠금 범위를 정한다. 없으면 undefined */
  promoterOf(productionId: string): Promise<string | undefined>;
  /** 그 테넌트의 공연이면 보기, 아니면 undefined(없는 공연과 남의 공연은 같다) */
  owner(productionId: string, tenantId: string): Promise<SaleOwnerView | undefined>;
  /** 잠금 없이 읽는 판매 상태(읽기 전용 REPEATABLE READ 한 번). 없거나 남의 것이면 undefined */
  read(productionId: string, tenantId: string): Promise<SaleState | undefined>;
  /** 앞에서 끝난 같은 요청인가(처리 중인 것은 보이지 않는다. 쓸 때 SaleTx.once로 다시 본다) */
  wasSent(once: RequestOnce, tenantId: string): Promise<boolean>;
  /** 잠금 없이 읽는 SaleTx.reviewSeller와 같은 값 */
  reviewSeller(tenantId: string): Promise<SaleReviewSeller | undefined>;
  /** 잠금 없이 읽는, 그 테넌트 공연에 올라간 이미지의 종류(SaleTx.imageKinds와 같은 값·같은 제한). 없는 공연이면 빈 집합 */
  imageKinds(productionId: string, tenantId: string): Promise<ReadonlySet<ImageKind>>;
  /** 잠금 없이 읽는 SaleTx.approvalLayout과 같은 값 */
  approvalLayout(productionId: string, tenantId: string): Promise<ApprovalLayout | undefined>;
  /** 잠금 없이 읽는 SaleTx.gateZoneGaps와 같은 값 */
  gateZoneGaps(productionId: string, tenantId: string): Promise<GateZoneGap[]>;
  /** 그 테넌트의 회차가 속한 공연 ID(없는 회차와 남의 회차는 undefined) */
  eventProduction(eventId: string, tenantId: string): Promise<string | undefined>;
  /** 그 테넌트 회차의 추가 오픈(최근 것부터, EXTRA_OPEN_LIST_MAX개까지) */
  extraOpensOf(eventId: string, tenantId: string): Promise<ExtraOpenRow[]>;
  /** eventProduction과 같지만, 승인 뒤 더해 변경분에만 있는 회차도 찾는다 */
  productionOfRound(eventId: string, tenantId: string): Promise<string | undefined>;
  /** 관제: 회차가 속한 공연과 판매자. 공개 전(승인 대기) 회차도 본다(수요 예측 LCH-090) */
  eventOwner(eventId: string): Promise<{ productionId: string; tenantId: string } | undefined>;
  /** 공연 행을 잠근 트랜잭션에서 fn을 부른다. 없거나 남의 것이면 'not-found'이고 fn을 부르지 않는다. fn이 던지면 되돌린다 */
  withLockedProduction<T>(productionId: string, tenantId: string, fn: (tx: SaleTx) => Promise<T>): Promise<T | 'not-found'>;
  /**
   * 규모 올리기·판매 승인의 오픈 간격 검사를 프로세스 밖에서도 직렬화한다(ADR-0078).
   * fn 안에서 공연 행 잠금(withLockedProduction)을 잡는다. 잠금 순서는 이 잠금 → 공연 행이다
   */
  withScaleChangeLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T>;
  /** 사본으로 넘긴 판을 적는다(지금 판 이하이고 앞 값보다 클 때만) */
  markCopied(listId: string, tenantId: string, copySeq: number): Promise<void>;
  /**
   * 올리기 한 번을 센다(공연 행 잠금 안에서 지난 한 시간 [가정]의 올리기 수를 보고 넣는다, 리뷰 S5). 한도를 넘으면 넣지 않고 가장 오래된 올리기가 창에서 빠질 때까지의 시간
   */
  takeUploadSlot(productionId: string, tenantId: string, now: Date, limit: number, windowMs: number): Promise<{ ok: true } | { ok: false; retryAfterMs: number } | 'not-found'>;
  /** 사본 지우기가 끝난 지운 기록을 지운다 */
  dropDone(productionId: string, tenantId: string, listKey: string, copySeq: number): Promise<void>;
  /** 파트너 판매 승인 현황(얇은 읽기, BAT-616). 없거나 남의 공연이면 undefined */
  partnerReview(productionId: string, tenantId: string): Promise<PartnerSaleReviewView | undefined>;
  /** 관제 판매 승인 목록(모든 테넌트, core_ops, BAT-616). 없으면 빈 쪽 */
  opsReviews(q: OpsSaleReviewQuery): Promise<OpsSaleReviewPage>;
  /** 관제 판매 승인 상세(모든 테넌트, core_ops, BAT-616). 없으면 undefined */
  opsReviewDetail(productionId: string): Promise<OpsSaleReviewDetail | undefined>;
}

/** 정비 일이 다룰 명단 하나 */
export interface MaintenanceList {
  id: string;
  productionId: string;
  key: string;
  copySeq: number;
  destroyDueAt: Date;
}

/** 사본 지우기를 다시 할 지운 기록 하나 */
export interface PendingDrop {
  productionId: string;
  listKey: string;
  copySeq: number;
}

/** 정비 일(relay 프로세스의 정비 리더, 모든 테넌트, 소유자 권한 연결)의 저장소 */
export interface SaleMaintenanceStore {
  /** destroy_due_at ≤ now인 명단(오래된 차례, limit개까지) */
  dueForPurge(now: Date, limit: number): Promise<MaintenanceList[]>;
  /**
   * 명단 행을 FOR UPDATE로 잡고 destroy_due_at ≤ now를 다시 본 뒤 구성원을 기본 키 차례로 chunk행씩 지우고 명단 행을 지우며 지운 기록(새 사본 판)을 남긴다(리뷰 S1·S7·C4).
   * 지웠으면 사본 지우기에 넘길 회차 ID와 판, 그 사이 바뀌어 지우지 않았으면 undefined. signal이 끊기면 되돌린다
   */
  purge(list: MaintenanceList, now: Date, chunk: number, signal?: AbortSignal): Promise<{ eventIds: string[]; copySeq: number } | undefined>;
  /** 넘긴 판이 사본 판보다 작은 명단(파기 시각 전, limit개까지) */
  pendingCopies(now: Date, limit: number): Promise<MaintenanceList[]>;
  /** 넘길 명단 수(구성원은 읽지 않는다, 리뷰 C1) */
  countPendingCopies(now: Date): Promise<number>;
  /** 사본에 넘길 데이터(구성원 계정 ID·지금 규칙과 회차로 계산한 회차·수명). 명단이 그 판이 아니면 undefined */
  copyData(list: MaintenanceList): Promise<{ eventIds: string[]; accountIds: string[]; expiresAt: Date } | undefined>;
  markCopied(listId: string, copySeq: number): Promise<void>;
  /** 지금 판까지 넘긴 명단(파기 시각 전)을 ID 차례로 limit개까지. afterId 다음부터 읽는다. 사본이 대기열에 남아 있는지 볼 때 쓴다 */
  copiedLists(now: Date, limit: number, afterId?: string): Promise<MaintenanceList[]>;
  /** 사본이 있어야 할 회차(지금 규칙과 회차로 계산한다). 구성원은 읽지 않는다 */
  copyEventIds(list: MaintenanceList): Promise<string[]>;
  /** 사본 지우기를 다시 할 지운 기록(오래된 차례, limit개까지)과 그 수 */
  pendingDrops(limit: number): Promise<PendingDrop[]>;
  countPendingDrops(): Promise<number>;
  /** 지운 기록의 공연 회차 모두(사본은 회차마다 키라 넉넉히 지운다) */
  dropEventIds(productionId: string): Promise<string[]>;
  dropDone(drop: PendingDrop): Promise<void>;
  /** 이 시각보다 오래된 올리기 기록을 지운다(지운 수) */
  deleteUploadsBefore(cutoff: Date): Promise<number>;
}

export const SALE_STORE = Symbol('SALE_STORE');
/** 관제 판매 승인용 저장소(모든 테넌트, core DB). 파트너 경로의 SALE_STORE와 나눈다 */
export const OPS_SALE_STORE = Symbol('OPS_SALE_STORE');
