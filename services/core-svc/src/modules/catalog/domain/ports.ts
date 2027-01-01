// 도메인 층: 카탈로그 저장소 포트(어댑터가 구현한다).
// 회차·공연 공개 요약, 등록 트랜잭션, 판매 자격 명단, 찜, 파트너 홈, 판매자 정보 변경을 한 인터페이스에 모은다.
// 메모리 어댑터(시험·local)와 Drizzle 어댑터(운영)가 같은 계약을 지킨다.
// 테넌트가 걸린 메서드는 인자로 받은 tenantId로만 좁히고, 남의 공연·없는 공연은 똑같이 '없음'으로 답한다(존재 비노출).
import type { SalePolicyRule } from '@peaket/validation/sale-policy';
import type { RoundRow, SellerRow } from './event-detail.js';
import type { CatalogEvent, Genre, Production } from './production.js';
import type { EventDraft, PendingEvent } from './registration.js';
import type { DescriptionDoc, KopisFields } from './description.js';
import type { LayoutDoc, PriceTier } from './seatmap-layout.js';
import type { PartnerProductionSource, PartnerProductionSummaryRow, PartnerSellerSource, PartnerTodoRow } from './partner-home.js';
import type { ProductionPatch } from './production-edit.js';
import type { StoredSellerChange } from './seller-profile.js';

/** 회차 공개 요약에 쓰는 회차 칸 */
export interface EventPublicFields {
  entryOpensAt: Date | null;
  endsAt: Date;
  reentryAllowed: boolean;
  lobbyMinutes: number;
  lobbyShuffle: boolean;
  openBatch: boolean;
  seatAssignment: 'PICK' | 'AUTO';
  perPersonLimit: number;
}

/** 공연 상세 응답에 쓰는 공연 칸 */
export interface ProductionPublicFields {
  ageRating: string | null;
  runningMinutes: number | null;
  description: string | null;
  descriptionDoc: DescriptionDoc | null;
  /** 판매 정책 규칙(production.sale_policy, 마지막 승인 내용, ADR-0261 결정 1·5). 없으면 빈 목록 */
  salePolicy: SalePolicyRule[];
}

/** 회차 공개 요약·공연 상세에 쓰는 한 벌(회차·공연·판매자·공연장·아티스트·같은 공연의 회차) */
export interface EventSummaryRow {
  event: CatalogEvent & EventPublicFields;
  production: Production & ProductionPublicFields;
  sellerName: string;
  seller: SellerRow;
  /** 새 공연장 요청을 아직 잇지 않았으면 null */
  place: { id: string; name: string; address: string } | null;
  /** 보이는 순서 */
  artists: { artistId: string; name: string }[];
  /** 같은 공연의 회차(취소 포함, 시작 순이 아니어도 된다) */
  rounds: RoundRow[];
  /** 공연 이미지(포스터 하나와 상세 이미지, 차례는 정하지 않는다, ADR-0257 결정 3) */
  images: { id: string; kind: 'POSTER' | 'DETAIL'; alt: string; order: number; width: number }[];
  /** 회차 배치본의 가격 등급(행 = 마지막 승인 내용, 보이는 순서). 배치본이 없으면 빈 목록(ADR-0260 결정 12) */
  priceTiers: PriceTier[];
}

/**
 * 한 번만 처리할 쓰기 요청의 범위·키·지문(docs/api/guidelines.md §4). 받는 층이 플랫폼 멱등 모듈에서 받아 넘긴다.
 * 도메인은 플랫폼을 모르므로 같은 모양을 여기 적는다
 */
export interface RequestOnce {
  readonly accountRef: string;
  readonly operation: string;
  readonly key: string;
  readonly requestHash: Uint8Array;
}

/** 한 번만 하는 쓰기의 두 갈래. execute가 던지면 기록도 남지 않는다. replay는 앞에서 끝난 같은 요청의 결과 참조를 받는다 */
export interface OnceSteps<T> {
  execute(): Promise<{ resultRef: string; value: T }>;
  replay(resultRef: string): Promise<T>;
}

/** 공연 등록으로 넣을 것(ADR-0198 결정 1·4). 공연장은 placeId와 requestedPlace 가운데 하나다 */
export interface NewProduction {
  id: string;
  promoterId: string;
  title: string;
  genre: Genre;
  /** 청소년 유해 공연이 아니라고 답한 시각 */
  youthHarmlessDeclaredAt?: Date;
  ageRating?: string;
  runningMinutes?: number;
  /** 구조 문서에서 만든 글자판 */
  description?: string;
  descriptionDoc?: DescriptionDoc;
  kopisFields?: KopisFields;
  placeId?: string;
  requestedPlace?: { name: string; address: string };
  /** 기존 아티스트(보이는 순서와 함께) */
  artists: { artistId: string; sortOrder: number }[];
  /** 새 아티스트 이름 요청(보이는 순서와 함께) */
  requestedArtists: { name: string; sortOrder: number }[];
  /** 공연의 다른 이름(검색에만 쓴다) */
  aliases: { id: string; alias: string }[];
  events: (EventDraft & { id: string })[];
  /** 함께 저장하는 첫 좌석맵(ADR-0637). 회차가 모두 이 배치본을 쓴다 */
  seatmap?: FirstLayout;
  createdBy: string;
}

/** 공연과 함께 만드는 첫 배치본. published면 공개 위치에 회차마다 팬 파일을 썼다 */
export interface FirstLayout {
  doc: LayoutDoc;
  version: number;
  published: boolean;
}

/** 게시한 판 하나의 팬 파일 출처(where: 공개 위치 public·준비 위치 staging) */
export interface LayoutFile {
  version: number;
  where: 'public' | 'staging';
  doc: LayoutDoc;
}

/** 회차 더하기가 잠금 밖에서 먼저 읽는 것(새 회차의 팬 파일을 트랜잭션 밖에서 쓰려고, 리뷰 C2·D7) */
export interface LayoutPreview {
  venueId: string | null;
  approvedBefore: boolean;
  suspended: boolean;
  files: LayoutFile[];
}

/** 회차 더하기에서 읽는 공연 한 줄 */
export interface ProductionForUpdate {
  id: string;
  promoterId: string;
  saleReview: Production['saleReview'];
  saleApprovedAt: Date | null;
  /** 지금 저장된 러닝타임(분). 더하는 회차의 종료 예정을 견준다(ADR-0507 결정 1). 적지 않은 공연은 null */
  runningMinutes: number | null;
  /** 그 공연 회차들의 배치본(아직 없으면 null) */
  venueId: string | null;
  pendingEvents: PendingEvent[];
  /** 지금 고치는 판매 정책 규칙(재승인 대기 변경분이 있으면 그것, 리뷰 A5) */
  rules: SalePolicyRule[];
}

/** 등록·회차 더하기 트랜잭션 안에서 쓰는 일(오픈 간격 판정과 쓰기가 같은 잠금 안에 있다) */
export interface RegistrationTx {
  /** from~to의 공개 중인 다른 공연(excludeProductionId 말고, 한 번 승인되고 판매 중지가 아님) 취소되지 않은 회차 오픈 시각 */
  otherOpenTimes(from: Date, to: Date, excludeProductionId: string): Promise<Date[]>;
  placeExists(placeId: string): Promise<boolean>;
  /** 있는 아티스트 ID만 돌려준다 */
  existingArtists(artistIds: string[]): Promise<string[]>;
  /** 공개된 좌석맵 틀인가 */
  templateOk(templateVenueId: string): Promise<boolean>;
  insertProduction(p: NewProduction): Promise<void>;
  /** 그 테넌트의 공연을 줄 잠금으로 읽는다(범위 인자, authz-matrix §5.2). 없거나 다른 테넌트 공연이면 undefined */
  productionForUpdate(productionId: string, tenantId: string): Promise<ProductionForUpdate | undefined>;
  insertEvent(productionId: string, promoterId: string, venueId: string | null, e: EventDraft & { id: string }): Promise<void>;
  /** 게시한 판의 팬 파일 출처(공개 위치의 행 판, 준비 위치의 대기 판). 회차 더하기가 잠금 안에서 미리 쓴 파일과 같은지 다시 본다(ADR-0260 결정 8) */
  layoutFiles(venueId: string, tenantId: string): Promise<LayoutFile[]>;
  /** 변경분의 더한 회차 목록과 판매 승인 상태를 바꾼다 */
  savePending(productionId: string, pendingEvents: PendingEvent[], saleReview: Production['saleReview']): Promise<void>;
  /** 그 공연 판매 자격 명단의 잠금·파기 시각을 지금 event 행과 규칙으로 다시 계산하고 새 사본 판을 매긴다(승인 이력이 없는 공연의 회차 더하기, ADR-0261 결정 7, 리뷰 H1) */
  refreshEligibility(productionId: string, now: Date): Promise<void>;
}

/**
 * 공연 등록 정보 고치기 요청(openapi updatePartnerProduction). 판은 production.version(If-Match)이다.
 * 테넌트·계정은 인증 가드가 준 값만 쓴다(본문에 판매자 칸이 없다).
 */
export interface ProductionUpdateRequest {
  productionId: string;
  tenantId: string;
  accountId: string;
  /** If-Match로 받은 판 */
  version: number;
  patch: ProductionPatch;
}

/**
 * 고치기 결과. 없는 공연·다른 테넌트 공연·없는 공연장·아티스트는 모두 not-found다(존재 비노출, authz-matrix §3.5).
 * 판매 중지 중이면 suspended, 승인 이력이 있는 공연의 공연장 변경은 place-locked다(계약 409).
 * 성공하면 공개본(production 행·production_artist·search_alias)이 바로 바뀐다(재승인 대기 아님).
 */
export type ProductionUpdateResult =
  | {
      status: 'ok';
      version: number;
      /** 승인 이력이 있어 공개 중인 공연인지(공연 상세 캐시·검색 읽기 모델을 다시 맞출 대상). 판매 중지는 여기 오지 않는다(409) */
      public: boolean;
    }
  | { status: 'not-found' }
  | { status: 'precondition-failed'; version: number }
  | { status: 'suspended' }
  | { status: 'place-locked' };

/** 팬별 판매 자격의 회차 칸(ADR-0261 결정 5) */
export interface SaleEligibilityEvent {
  eventId: string;
  productionId: string;
  openAt: Date;
  startsAt: Date;
  perPersonLimit: number;
  saleReview: Production['saleReview'];
  saleApprovedAt: Date | null;
  salePolicy: SalePolicyRule[];
  grades: string[];
}

/** 팬이 든 판매 자격 명단 하나(팬별 자격, ADR-0261 결정 5) */
export interface MemberList {
  key: string;
  name: string;
  destroyDueAt: Date;
}

/** 찜 목록 커서의 자리(찜한 시각, 공연 ID). 둘 다 내림차순이다(openapi listWishes, F-05-8) */
export interface WishCursor {
  createdAt: Date;
  productionId: string;
}

/** 내 찜 한 줄(공연 카드는 검색 인덱스가 만든다) */
export interface WishRow {
  productionId: string;
  createdAt: Date;
}

/** 찜 목록 읽기 조건. limit은 부르는 쪽이 limit+1로 넘겨 다음 쪽이 있는지 본다 */
export interface WishQuery {
  productionIds?: readonly string[];
  after?: WishCursor | null;
  limit: number;
}

/** 찾기 목록의 이름 하나(지우지 않은 다른 이름과 함께) */
export interface NameEntry {
  id: string;
  name: string;
  aliases: string[];
}

export interface PlaceNameEntry extends NameEntry {
  address: string;
}

/** 판매자 정보 변경 요청 쓰기(F-07-3). `once`가 있으면 요청과 멱등 기록을 같은 트랜잭션에 쓴다. */
export interface SellerChangeWrite {
  tenantId: string;
  requestId: string;
  stored: StoredSellerChange;
  now: Date;
  once?: RequestOnce | undefined;
}

export type SellerChangeWriteResult =
  | { status: 'ok'; pending: NonNullable<PartnerSellerSource['pendingChange']> }
  | 'not-found'
  | 'pending';

export interface CatalogRepository {
  /** 아티스트 전체와 다른 이름(찾기 목록, ADR-0242) */
  listArtistNames(): Promise<NameEntry[]>;
  /** 고를 수 있는 공연장과 다른 이름(닫은 공연장은 뺀다) */
  listPlaceNames(): Promise<PlaceNameEntry[]>;
  /** 회차와 그 공연·판매자 상호. 없으면 undefined */
  findEventSummary(eventId: string): Promise<EventSummaryRow | undefined>;
  /**
   * 한 번만 하는 등록 쓰기. fn을 한 트랜잭션 안에서 부른다. 트랜잭션에 그 요청의 테넌트(app.tenant_id)를 건다(행 보안 2차 방어는 HOT-172가 켠다, authz-matrix §5.3).
   * fn이 던지면 되돌린다. 같은 요청이 다시 오면 fn을 부르지 않고 처음 결과(JSON 직렬화한 값)를 돌려준다
   */
  registerOnce<T>(once: RequestOnce, tenantId: string, fn: (tx: RegistrationTx) => Promise<T>): Promise<T>;
  /** 그 테넌트 공연의 배치본과 게시한 판(잠금 없이 읽는다). 없거나 남의 공연이면 undefined */
  layoutFilesFor(productionId: string, tenantId: string): Promise<LayoutPreview | undefined>;
  /** 그 계정이 든 그 공연의 판매 자격 명단(파기 시각이 지나지 않은 것, 키 차례). 팬 경로(core_app) */
  memberLists(productionId: string, accountId: string, now: Date): Promise<MemberList[]>;
  /** 팬별 판매 자격에 쓰는 칸만(회차 일정·1인 한도·공연 공개 상태·공개본 규칙·배치본 등급 ID). 쿼리 하나다(리뷰 C3) */
  findSaleEligibilityEvent(eventId: string): Promise<SaleEligibilityEvent | undefined>;
  /** 찜. 공개 공연이 아니면 'not-found', 상한을 넘으면 'limit'. 같은 찜은 처음 시각을 둔다. 계정 단위 잠금 안에서 센다 */
  putWish(accountId: string, productionId: string, now: Date, limit: number): Promise<'ok' | 'not-found' | 'limit'>;
  deleteWish(accountId: string, productionId: string): Promise<void>;
  /** 내 찜 목록(최근 찜한 순, 같은 시각이면 공연 ID 내림차순). 판매 승인 취소·중지·취소 회차뿐인 공연은 뺀다 */
  listWishRows(accountId: string, q: WishQuery): Promise<WishRow[]>;
  /** 탈퇴 계정의 찜을 지운다(다시 불러도 같다). 지운 수를 돌려준다 */
  purgeWishes(accountId: string): Promise<number>;
  /** 흡수 계정의 찜을 대표 계정으로 옮긴다(대표 계정에 같은 찜이 있으면 하나만 남긴다). 옮긴 수를 돌려준다 */
  moveWishes(primaryAccountId: string, absorbedAccountId: string): Promise<number>;
  /** 계정의 찜 수(계정 병합 요약 `absorbed_wishes`, proto core CheckAccountMerge) */
  countWishes(accountId: string): Promise<number>;
  /** F-07-12 파트너 홈: 소속 파트너의 공연 목록(테넌트 조건은 저장소가 건다) */
  partnerProductions(tenantId: string): Promise<PartnerProductionSummaryRow[]>;
  /** F-07-12 파트너 공연 개요: 소속 파트너의 공연만. 다른 테넌트·없는 공연은 undefined */
  partnerProduction(productionId: string, tenantId: string): Promise<PartnerProductionSource | undefined>;
  /** F-07-12 할 일 카드: core가 답할 수 있는 반려 공연 수만 채우고 나머지는 null */
  partnerTodo(tenantId: string): Promise<PartnerTodoRow>;
  /**
   * 할 일 카드 이상 표시 칸의 대상 회차 ID(F-07-12-todo, ADR-0506 결정 2): 그 테넌트의 회차 가운데 끝 시각이 now − 30일 [가정]보다 뒤인 것
   * (앞으로 있을 회차·공연 중 회차·끝난 지 30일 안 회차). 시작 시각이 아니라 끝 시각으로 고른다.
   * 많아야 PARTNER_TODO_EVENT_IDS_MAX + 1개를 준다: 그보다 많으면 상한을 넘은 것만 알면 되기 때문이다
   */
  partnerTodoEventIds(tenantId: string, now: Date): Promise<string[]>;
  /** F-07-12 판매자 정보: 소속 파트너의 promoter 행과 검토 중 변경 요청. 없으면 undefined */
  partnerSeller(tenantId: string): Promise<PartnerSellerSource | undefined>;
  /**
   * F-07-3 판매자 정보 변경 요청: 검토 중 요청이 없을 때만 한 건 넣는다.
   * 같은 Idempotency-Key·같은 본문 재요청은 처음 접수 결과를 돌려준다.
   */
  requestSellerChange(q: SellerChangeWrite): Promise<SellerChangeWriteResult>;
  /**
   * 공연 등록 정보 고치기(openapi updatePartnerProduction). 공연 행을 잠그고 판을 견준 뒤 공개본(production 행)과
   * 아티스트·다른 이름을 바로 고친다(재승인 대상 아님, planning/03 §2.14 T7). 승인 이력이 있는 공연의 공연장 변경만 place-locked다.
   * 회차·이미지·좌석맵·판매 정책 행은 건드리지 않는다.
   */
  updateProduction(q: ProductionUpdateRequest): Promise<ProductionUpdateResult>;
}

export const CATALOG_REPOSITORY = Symbol('CATALOG_REPOSITORY');
