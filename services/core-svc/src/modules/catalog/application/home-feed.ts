// 유스케이스: SCR-001 홈 피드를 조립한다(GET /v1/home, docs/features/search.md §2.4, BUILD_ORDER HOT-305).
// search_document 계열 원천이 실패하면 503(Retry-After 1s)이고, home_banner·home_theme 읽기 실패는 빈 배열로 축소한다.
// 공연장 줄은 DB 원천이 SQL에서 세어 준 집계를 쓰고(전체 표를 앱으로 읽지 않는다), 없으면 문서에서 센다(메모리·시험).
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, PLATFORM_LOGGER, ProblemError, type Clock, type PlatformLogger } from '@peaket/platform';
import { assembleHomeFeed, type HomeBannerRow, type HomeFeedPayload, type HomePlaceRow, type HomeThemeRow } from '../domain/home-feed.js';
import { HOME_FEED_SOURCE, type HomeFeedSource } from '../domain/home-ports.js';
import type { SearchDocument } from '../domain/search.js';
import { HOME_FEED_METRICS, type HomeFeedMetrics } from './home-feed-metrics.js';

@Injectable()
export class HomeFeed {
  constructor(
    @Inject(HOME_FEED_SOURCE) private readonly source: HomeFeedSource,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'warn'>,
    @Optional() @Inject(HOME_FEED_METRICS) private readonly metrics?: Pick<HomeFeedMetrics, 'failed' | 'degraded'>,
  ) {}

  async get(): Promise<HomeFeedPayload> {
    const now = new Date(this.clock.now());
    // 배너·테마는 작은 구성 표다. 먼저 읽어 실패한 줄을 확정하고, 그 배너·테마가 가리키는 공연만 검색 원천에서 ID로 읽는다.
    const [bannersResult, themesResult, placesResult] = await Promise.allSettled([
      this.source.banners(now),
      this.source.themes(now),
      this.source.places ? this.source.places(now) : Promise.resolve(undefined),
    ]);

    let banners: HomeBannerRow[] = [];
    if (bannersResult.status === 'fulfilled') banners = bannersResult.value.map(normalizeBanner);
    else {
      safeWarn(this.logger, { event: 'home_feed_source_degraded', source: 'banners', err: errName(bannersResult.reason) }, '홈 배너를 읽지 못해 빈 목록으로 내린다');
      safeMetric(() => this.metrics?.degraded('banners'));
    }

    let themes: HomeThemeRow[] = [];
    if (themesResult.status === 'fulfilled') themes = themesResult.value.map(normalizeTheme);
    else {
      safeWarn(this.logger, { event: 'home_feed_source_degraded', source: 'themes', err: errName(themesResult.reason) }, '홈 테마를 읽지 못해 빈 목록으로 내린다');
      safeMetric(() => this.metrics?.degraded('themes'));
    }

    const layoutProductionIds = [
      ...banners.map((b) => b.productionId),
      ...themes.flatMap((t) => t.productionIds),
    ];

    let docs: SearchDocument[];
    try {
      docs = await this.source.documents(now, dedupe(layoutProductionIds));
    } catch (err) {
      throw sourceUnavailable(this.logger, this.metrics, 'documents', err);
    }
    if (placesResult.status === 'rejected') throw sourceUnavailable(this.logger, this.metrics, 'places', placesResult.reason);

    const places: readonly HomePlaceRow[] | undefined = placesResult.value;
    return assembleHomeFeed({ documents: docs, banners, themes, ...(places ? { places } : {}), now });
  }
}

function sourceUnavailable(
  logger: Pick<PlatformLogger, 'warn'> | undefined,
  metrics: Pick<HomeFeedMetrics, 'failed'> | undefined,
  source: 'documents' | 'places',
  cause: unknown,
): ProblemError {
  safeWarn(logger, { event: 'home_feed_source_failed', source, err: errName(cause) }, '홈 피드 검색 문서를 읽지 못했다');
  safeMetric(() => metrics?.failed(source));
  return new ProblemError({
    type: 'dependency-unavailable',
    status: 503,
    title: '의존 서비스를 잠시 쓸 수 없습니다',
    retryAfterSeconds: 1,
    cause,
  });
}

function dedupe(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

/** 메모리 씨앗·시험 대역은 날짜를 ISO 글자로 줄 수 있다. 원천 경계에서 Date로 맞춘다 */
function toDate(v: Date | string): Date {
  return v instanceof Date ? v : new Date(v);
}

function normalizeBanner(b: HomeBannerRow): HomeBannerRow {
  return { ...b, displayFrom: toDate(b.displayFrom), displayUntil: toDate(b.displayUntil) };
}

function normalizeTheme(t: HomeThemeRow): HomeThemeRow {
  return { ...t, displayFrom: toDate(t.displayFrom), displayUntil: toDate(t.displayUntil) };
}

function safeWarn(logger: Pick<PlatformLogger, 'warn'> | undefined, o: Record<string, unknown>, msg: string): void {
  try {
    logger?.warn(o, msg);
  } catch {
    // 로그 실패는 응답을 바꾸지 않는다
  }
}

/** 지표 실패가 응답을 바꾸지 않게 한다 */
function safeMetric(fn: () => void): void {
  try {
    fn();
  } catch {
    // 지표 실패는 응답을 바꾸지 않는다
  }
}
