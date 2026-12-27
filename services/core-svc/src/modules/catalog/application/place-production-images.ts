// 공연 그림의 파일을 있어야 할 자리로 옮긴다(ADR-0582 결정 5·6). 조치한 요청이 바로 부르고, 실패한 것은 정비 일이 다시 부른다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { hideDisplayImage, showDisplayImage } from '../domain/display-image-hold.js';
import { CDN_INVALIDATION, type CdnInvalidation, IMAGE_OBJECT_STORE, type ImageObjectStore } from '../domain/media-ports.js';
import { PRODUCTION_IMAGE_PLACEMENT, type ProductionImagePlacement } from '../domain/production-image-moderation.js';

/** 한 번에 읽는 그림 수 [가정]. 공연 하나의 그림은 11장까지다 */
const BATCH = 200;

@Injectable()
export class PlaceProductionImages {
  constructor(
    @Inject(PRODUCTION_IMAGE_PLACEMENT) private readonly placement: ProductionImagePlacement,
    @Inject(IMAGE_OBJECT_STORE) private readonly objects: ImageObjectStore,
    @Inject(CDN_INVALIDATION) private readonly cdn: Pick<CdnInvalidation, 'invalidatePaths'>,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'warn'>,
  ) {}

  /**
   * productionId를 주면 그 공연만 본다. 던지지 않고 실패한 수를 돌려준다.
   * 옮긴 뒤 다시 찾는다: 옮기는 사이 다시 팔기 시작한 공연의 그림이 비공개 자리에 남지 않게 한다
   */
  async run(q: { productionId?: string; signal?: AbortSignal } = {}): Promise<{ moved: number; failed: number }> {
    let moved = 0;
    const failed = new Set<string>();
    try {
      while (!q.signal?.aborted) {
        const ids = (await this.placement.misplaced({ ...(q.productionId === undefined ? {} : { productionId: q.productionId }), limit: BATCH + failed.size })).filter((id) => !failed.has(id));
        if (ids.length === 0) break;
        for (const id of ids) {
          if (q.signal?.aborted) break;
          const result = await this.#move(id);
          if (result === 'moved') moved += 1;
          if (result === 'failed') failed.add(id);
        }
      }
    } catch (e) {
      this.logger?.warn({ event: 'production_image_place_failed', productionId: q.productionId, err: e instanceof Error ? e.name : 'unknown' }, '자리가 어긋난 공연 그림을 찾지 못했다(정비 일이 다시 한다)');
      return { moved, failed: failed.size + 1 };
    }
    return { moved, failed: failed.size };
  }

  /** 그림 하나를 옮긴다. 던지지 않고, 그사이 옮길 까닭이 없어졌으면 unchanged다 */
  async #move(id: string): Promise<'moved' | 'unchanged' | 'failed'> {
    try {
      const done = await this.placement.move(id, (to) => (to === 'PRIVATE' ? this.#hide(id) : showDisplayImage(this.objects, (paths) => this.cdn.invalidatePaths(paths), id)));
      return done ? 'moved' : 'unchanged';
    } catch (e) {
      this.logger?.warn({ event: 'production_image_place_failed', imageId: id, err: e instanceof Error ? e.message.slice(0, 80) : 'unknown' }, '공연 그림을 있어야 할 자리로 옮기지 못했다(정비 일이 다시 한다)');
      return 'failed';
    }
  }

  async #hide(imageId: string): Promise<void> {
    const kept = await hideDisplayImage(this.objects, (paths) => this.cdn.invalidatePaths(paths), imageId);
    if (!kept) this.logger?.warn({ event: 'production_image_missing', imageId }, '비공개로 옮길 공연 그림의 파일이 없다');
  }
}
