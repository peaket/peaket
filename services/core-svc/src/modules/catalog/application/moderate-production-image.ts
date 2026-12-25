// 유스케이스: 관제가 공연 그림 한 장을 내리고 되돌린다(ADR-0582 결정 6, openapi listOpsProductionImages·createOpsProductionImageTakedown·createOpsProductionImageRestoration).
// 조치 기록·파트너 알림·검색 카드의 포스터를 한 트랜잭션에서 고치고, 커밋 뒤 파일을 옮기고 캐시를 비운다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, type DbTransaction, PLATFORM_LOGGER, type PlatformLogger, uuidv7 } from '@peaket/platform';
import { hiddenImageKey } from '../domain/display-image-hold.js';
import { CDN_INVALIDATION, type CdnInvalidation, IMAGE_OBJECT_STORE, IMAGE_ORIGIN, type ImageObjectStore } from '../domain/media-ports.js';
import { type ImageKind, imageBaseUrl, publicKey } from '../domain/production-image.js';
import { type ImageTakedownBasis, type ModeratedImage, PRODUCTION_IMAGE_MODERATION_STORE, type ProductionImageModerationStore } from '../domain/production-image-moderation.js';
import { SEARCH_READ_MODEL_SYNC, type SearchReadModelSync } from '../domain/search.js';
import { HomeCacheInvalidator } from './home-cache.js';
import { PlaceProductionImages } from './place-production-images.js';
import { notFound, productionImageNotTakenDown } from './problems.js';
import { SEARCH_CDN_PATHS, withSearchSync } from './search-maintenance.js';

/** 관제에 보일 작은 그림. 모든 원본의 폭이 800px 이상이라 늘 있다 */
const PREVIEW = '320.webp';

export type ImageModeration = { readonly action: 'TAKE_DOWN'; readonly basis: ImageTakedownBasis; readonly reason: string } | { readonly action: 'RESTORE'; readonly reason: string };

export interface OpsProductionImages {
  productionId: string;
  title: string;
  images: {
    imageId: string;
    kind: ImageKind;
    alt: string;
    order: number;
    takenDownAt: string | null;
    preview: string | null;
    takedowns: { takedownId: string; basis: ImageTakedownBasis; reason: string; takenDownAt: string; takenDownBy: string; restoredAt: string | null; restoredBy: string | null; restoreReason: string | null }[];
  }[];
}

@Injectable()
export class ModerateProductionImage {
  constructor(
    @Inject(PRODUCTION_IMAGE_MODERATION_STORE) private readonly store: ProductionImageModerationStore<DbTransaction>,
    @Inject(SEARCH_READ_MODEL_SYNC) private readonly sync: SearchReadModelSync,
    @Inject(CDN_INVALIDATION) private readonly cdn: CdnInvalidation,
    @Inject(IMAGE_OBJECT_STORE) private readonly objects: Pick<ImageObjectStore, 'readHidden'>,
    @Inject(IMAGE_ORIGIN) private readonly origin: string,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly placer: PlaceProductionImages,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
    @Optional() @Inject(HomeCacheInvalidator) private readonly homeCache?: Pick<HomeCacheInvalidator, 'invalidate'>,
  ) {}

  /** @throws 404 없는 공연 */
  async list(productionId: string): Promise<OpsProductionImages> {
    const p = await this.store.find(productionId);
    if (!p) throw notFound();
    const images = await Promise.all(
      p.images.map(async (i) => ({
        imageId: i.imageId,
        kind: i.kind,
        alt: i.alt,
        order: i.order,
        takenDownAt: i.takenDownAt?.toISOString() ?? null,
        preview: await this.#preview(i),
        takedowns: p.takedowns
          .filter((t) => t.imageId === i.imageId)
          .map(({ imageId: _, ...t }) => ({ ...t, takenDownAt: t.takenDownAt.toISOString(), restoredAt: t.restoredAt?.toISOString() ?? null })),
      })),
    );
    return { productionId: p.productionId, title: p.title, images };
  }

  /**
   * 같은 조치를 다시 보내면 새 기록 없이 200이다.
   * @throws 404 없는 그림, 409 내린 적이 없는 그림을 되돌림
   */
  async run(q: { imageId: string; by: string; moderation: ImageModeration }): Promise<{ takenDown: boolean }> {
    const at = new Date(this.clock.now());
    const { moderation: m } = q;
    const logger = this.logger ?? { info: () => undefined, warn: () => undefined };
    const out = await withSearchSync({ database: this.store, sync: this.sync, cdn: this.cdn, logger, reason: 'PRODUCTION_IMAGE_MODERATED', at }, async (tx) => {
      const image = await this.store.lock(tx, q.imageId);
      if (!image) throw notFound();
      const { productionId, lastTakedown: last } = image;
      const active = last !== null && last.restoredAt === null ? last : undefined;
      if (m.action === 'TAKE_DOWN') {
        if (active) return { result: { productionId, changed: false, takenDown: true }, productionIds: [] };
        const takedownId = uuidv7(this.clock);
        await this.store.takeDown(tx, { takedownId, image, basis: m.basis, reason: m.reason, by: q.by, at });
        await this.store.notifyPartner(tx, { image, takedownId, basis: m.basis, reason: m.reason, restored: false, at });
      } else {
        if (!active) {
          if (last === null) throw productionImageNotTakenDown();
          return { result: { productionId, changed: false, takenDown: false }, productionIds: [] };
        }
        await this.store.restore(tx, { takedownId: active.takedownId, imageId: q.imageId, reason: m.reason, by: q.by, at });
        await this.store.notifyPartner(tx, { image, takedownId: active.takedownId, basis: active.basis, reason: m.reason, restored: true, at });
      }
      return { result: { productionId, changed: true, takenDown: m.action === 'TAKE_DOWN' }, productionIds: [productionId] };
    });
    // 앞선 요청이 파일을 옮기지 못했을 수 있어, 바뀐 것이 없어도 자리는 맞춘다
    await this.placer.run({ productionId: out.productionId });
    if (out.changed) {
      await this.#invalidate(out.productionId);
      await this.homeCache?.invalidate('PRODUCTION_IMAGE_MODERATED');
      logger.info({ event: m.action === 'TAKE_DOWN' ? 'production_image_taken_down' : 'production_image_restored', productionId: out.productionId, imageId: q.imageId, accountId: q.by, ...(m.action === 'TAKE_DOWN' ? { basis: m.basis } : {}) }, '관제가 공연 그림을 조치했다');
    }
    return { takenDown: out.takenDown };
  }

  async #preview(i: ModeratedImage): Promise<string | null> {
    if (i.location === 'PUBLIC') return `${imageBaseUrl(this.origin, i.imageId)}/${PREVIEW}`;
    // 비공개 자리의 주소는 만들지 않고 응답에 바로 싣는다(ADR-0582 결정 4)
    try {
      const bytes = await this.objects.readHidden(hiddenImageKey(publicKey(i.imageId, PREVIEW)));
      return bytes ? `data:image/webp;base64,${Buffer.from(bytes).toString('base64')}` : null;
    } catch (e) {
      this.logger?.warn({ event: 'production_image_preview_failed', imageId: i.imageId, err: e instanceof Error ? e.name : 'unknown' }, '비공개 자리의 공연 그림을 읽지 못했다');
      return null;
    }
  }

  async #invalidate(productionId: string): Promise<void> {
    try {
      await this.cdn.invalidate([`production:${productionId}`]);
      await this.cdn.invalidatePaths([...SEARCH_CDN_PATHS]);
    } catch (e) {
      this.logger?.warn({ event: 'cdn_invalidation_failed', productionId, err: e instanceof Error ? e.name : 'unknown' }, '그림 조치 뒤 CDN 무효화에 실패했다(캐시 수명이 지나면 풀린다)');
    }
  }
}
