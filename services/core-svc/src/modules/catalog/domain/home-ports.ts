// 도메인 층: SCR-001 홈 피드 읽기 포트와 홈 구성 게시 포트(docs/features/search.md §2.4, BUILD_ORDER HOT-305, F-03-5). 어댑터가 구현한다.
import type { HomeLayoutPublishIssue, HomeLayoutWrite } from './home-layout.js';
import type { HomeBannerRow, HomeThemeRow } from './home-feed.js';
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
  documents(now: Date): Promise<SearchDocument[]>;
}

export interface HomeBannerSeed {
  bannerId: string;
  productionId: string;
  eventId?: string;
  title?: string | null;
  subtitle?: string | null;
  imageUrl: string;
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
