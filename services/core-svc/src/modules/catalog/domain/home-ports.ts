// 도메인 층: SCR-001 홈 피드 읽기 포트와 홈 구성 게시 포트(docs/features/search.md §2.4, BUILD_ORDER HOT-305, F-03-5). 어댑터가 구현한다.
import type { HomeLayoutPublishIssue, HomeLayoutWrite } from './home-layout.js';
import type { HomeBannerRow, HomePlaceRow, HomeThemeRow } from './home-feed.js';
import type { SearchDocument } from './search.js';

export const HOME_FEED_SOURCE = Symbol('HOME_FEED_SOURCE');
export const HOME_LAYOUT_STORE = Symbol('HOME_LAYOUT_STORE');
export const HOME_LAYOUT_APPROVALS = Symbol('HOME_LAYOUT_APPROVALS');
export const HOME_BANNER_IMAGES = Symbol('HOME_BANNER_IMAGES');

/** 홈 구성 게시 저장소. 한 트랜잭션에서 배너·테마·테마 항목을 통째로 바꾼다 */
export interface HomeLayoutStore {
  replace(input: HomeLayoutWrite): Promise<void>;
}

/** 판매 승인된 공연만 돌려준다(공연 표의 sale_review=APPROVED·sale_approved_at 있음) */
export interface HomeLayoutProductionApprovals {
  approved(productionIds: readonly string[]): Promise<ReadonlySet<string>>;
}

/**
 * 홈 배너 이미지 원장. CreateBannerUpload·CompleteBannerUpload가 만든 HOME_BANNER 작업 가운데 DONE·ACCEPTED인 것만
 * 공개 파생본 키로 바꾼다(SCR-068, ADR-0148 결정 7). 그 밖의 ID는 IMAGE_NOT_FOUND다.
 */
export interface HomeBannerImages {
  accepted(imageIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

export type { HomeLayoutPublishIssue };

export interface HomeLayoutSource {
  banners(now: Date): Promise<HomeBannerRow[]>;
  themes(now: Date): Promise<HomeThemeRow[]>;
}

export interface HomeFeedSource extends HomeLayoutSource {
  /**
   * 홈 줄에 필요한 검색 문서. 오픈 예정·판매 중 줄은 원천이 상한만큼만 주고,
   * `layoutProductionIds`는 노출 기간 안의 배너·테마가 가리키는 공연이다(공개 문서만 남는다).
   */
  documents(now: Date, layoutProductionIds?: readonly string[]): Promise<SearchDocument[]>;
  /**
   * 공연장 줄의 집계(오픈 예정·판매 중 공연 수). 없으면 부르는 쪽이 `documents`에서 센다
   * (메모리·시험 대역). DB 원천은 `search_document` 전체를 앱으로 읽지 않고 SQL에서 센다.
   */
  places?(now: Date): Promise<HomePlaceRow[]>;
}

export interface HomeBannerSeed {
  bannerId: string;
  productionId: string;
  eventId?: string;
  title?: string | null;
  subtitle?: string | null;
  imageUrl: string;
  imageMaxWidth?: number;
  alt: string;
  displayFrom: Date | string;
  displayUntil: Date | string;
  sortOrder?: number;
}

export interface HomeThemeSeed {
  themeId: string;
  name: string;
  productionIds: readonly string[];
  displayFrom: Date | string;
  displayUntil: Date | string;
  sortOrder?: number;
}

export interface HomeMemoryWiring {
  source?: HomeFeedSource;
  banners?: readonly HomeBannerSeed[];
  themes?: readonly HomeThemeSeed[];
}
