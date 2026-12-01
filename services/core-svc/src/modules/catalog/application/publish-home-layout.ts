// 응용 층: 홈 구성 게시(proto CatalogAdminService.PublishHomeLayout, F-03-5, ADR-0063·0148 결정 7).
// 순서: 모양·기간 검사 → 판매 승인 확인 → 배너 이미지 원장 확인 → 한 트랜잭션에 읽기 표 교체.
// 공개 홈 캐시는 HTTP 계층(InternalHomeCacheController)과 같은 HomeCacheInvalidator로 비운다.
import { randomUUID } from 'node:crypto';
import {
  checkHomeLayoutPublish,
  HomeLayoutInvalidRequest,
  productionIdsOf,
  type HomeBannerWriteRow,
  type HomeLayoutPublishBanner,
  type HomeLayoutPublishIssue,
  type HomeLayoutPublishOutcome,
  type HomeLayoutPublishRequest,
  type HomeLayoutPublishTheme,
  type HomeLayoutPublished,
  type HomeThemeWriteRow,
} from '../domain/home-layout.js';
import type { HomeBannerImages, HomeLayoutProductionApprovals, HomeLayoutStore } from '../domain/home-ports.js';
import type { HomeCacheInvalidator } from './home-cache.js';

export interface PublishHomeLayoutDeps {
  readonly store: HomeLayoutStore;
  readonly approvals: HomeLayoutProductionApprovals;
  readonly images: HomeBannerImages;
  /** 공개 홈 캐시(home 태그) 무효화. 없으면 캐시를 비우지 않는다(시험·직접 조립) */
  readonly cache?: Pick<HomeCacheInvalidator, 'invalidate'>;
  /** 게시 시각. 시험은 고정 시계를 넣는다 */
  readonly now?: () => number;
}

export class PublishHomeLayout {
  constructor(private readonly d: PublishHomeLayoutDeps) {}

  async publish(r: HomeLayoutPublishRequest): Promise<HomeLayoutPublishOutcome> {
    const checked = checkHomeLayoutPublish(r);
    if (checked.issues.length > 0) return { result: 'INVALID_CONTENT', issues: checked.issues };

    const productionIds = productionIdsOf(checked);
    const approved = productionIds.length === 0 ? new Set<string>() : await this.d.approvals.approved(productionIds);
    const issues: HomeLayoutPublishIssue[] = productionIds
      .filter((id) => !approved.has(id))
      .map((productionId) => ({ problem: 'PRODUCTION_NOT_APPROVED', refId: productionId }));

    const imageIds = [...new Set(checked.banners.map((b) => b.imageId))];
    const imageKeys = imageIds.length === 0 ? new Map<string, string>() : await this.d.images.accepted(imageIds);
    for (const b of checked.banners) {
      if (!imageKeys.get(b.imageId)) issues.push({ problem: 'IMAGE_NOT_FOUND', refId: b.imageId });
    }
    if (issues.length > 0) return { result: 'INVALID_CONTENT', issues };

    const version = r.expectedVersion + 1;
    if (!Number.isSafeInteger(version)) throw new HomeLayoutInvalidRequest('expected_version');
    const nowMs = this.d.now?.() ?? Date.now();
    const now = new Date(nowMs);
    const banners: HomeLayoutPublishBanner[] = checked.banners.map((b) => ({
      ...b,
      bannerId: b.bannerId ?? randomUUID(),
    }));
    const themes: HomeLayoutPublishTheme[] = checked.themes.map((t) => ({
      ...t,
      themeId: t.themeId ?? randomUUID(),
    }));
    const bannerRows: HomeBannerWriteRow[] = banners.map((b, i) => ({
      id: b.bannerId!,
      productionId: b.productionId,
      imageKey: imageKeys.get(b.imageId)!,
      alt: b.alt,
      ...(b.title !== undefined ? { title: b.title } : {}),
      ...(b.subtitle !== undefined ? { subtitle: b.subtitle } : {}),
      sortOrder: i,
      displayFrom: new Date(b.displayFromMs),
      displayUntil: new Date(b.displayUntilMs),
    }));
    const themeRows: HomeThemeWriteRow[] = themes.map((t, i) => ({
      id: t.themeId!,
      name: t.name,
      productionIds: [...t.productionIds],
      sortOrder: i,
      displayFrom: new Date(t.displayFromMs),
      displayUntil: new Date(t.displayUntilMs),
    }));

    await this.d.store.replace({ version, banners: bannerRows, themes: themeRows, actedBy: r.actedBy, now });
    const layout: HomeLayoutPublished = { version, banners, themes, updatedBy: r.actedBy, updatedAt: now };
    // 저장이 끝난 뒤에만 캐시를 비운다. 실패해도 게시 응답은 그대로다(다음 요청이 다시 채운다)
    await this.d.cache?.invalidate('HOME_LAYOUT_SAVED').catch(() => undefined);
    return { result: 'APPLIED', layout };
  }
}
