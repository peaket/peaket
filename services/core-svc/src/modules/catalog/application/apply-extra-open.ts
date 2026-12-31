// 추가 오픈의 등록과 취소가 커밋된 뒤 할 일: 대기열에 닿게 하고, 공연 상세와 홈의 캐시를 비우고, 감사 기록을 보낸다(ADR-0707).
// 대기열에 닿지 못하면 정각 전에 사람이 들어가거나 취소했는데 멈춘 채로 남으므로 성공이라고 답하지 않는다. 같은 요청을 다시 보내면 이 일만 다시 한다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { PLATFORM_LOGGER, type PlatformLogger, ProblemError } from '@peaket/platform';
import { CDN_INVALIDATION, type CdnInvalidation } from '../domain/media-ports.js';
import { ExtraOpenAudits } from './extra-open-audits.js';
import { HomeCacheInvalidator } from './home-cache.js';
import { PublishSaleConfigs } from './publish-sale-configs.js';

export interface ExtraOpenTarget {
  eventId: string;
  productionId: string;
  tenantId: string;
}

@Injectable()
export class ApplyExtraOpen {
  constructor(
    private readonly publish: PublishSaleConfigs,
    @Optional() @Inject(CDN_INVALIDATION) private readonly cdn?: Pick<CdnInvalidation, 'invalidate'>,
    @Optional() private readonly homeCache?: HomeCacheInvalidator,
    @Optional() private readonly audits?: ExtraOpenAudits,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async run(at: ExtraOpenTarget): Promise<void> {
    await this.#reachQueue(at);
    await this.#refreshCaches(at);
    // 보내지 못해도 relay의 고리가 다시 보낸다
    await this.audits?.tick(1);
  }

  async #reachQueue(at: ExtraOpenTarget): Promise<void> {
    let cause: unknown;
    try {
      if (await this.publish.publishEvent(at)) return;
    } catch (err) {
      cause = err;
    }
    this.logger?.warn({ event: 'event_extra_open_not_reached', eventId: at.eventId, err: cause instanceof Error ? cause.name : 'no-config' }, '추가 오픈이 대기열에 닿지 못했다');
    throw new ProblemError({ type: 'extra-open-not-reached', status: 503, title: '추가 오픈이 대기열에 아직 닿지 못했습니다', detail: '적어 두었지만 대기열에 아직 닿지 못했습니다. 바로 다시 눌러 주세요', retryAfterSeconds: 1, cause });
  }

  /** 실패해도 캐시 수명이 지나면 맞는다 */
  async #refreshCaches(at: ExtraOpenTarget): Promise<void> {
    const tags = [`event:${at.eventId}`, `production:${at.productionId.toLowerCase()}`];
    try {
      await this.cdn?.invalidate(tags);
    } catch (err) {
      this.logger?.warn({ event: 'cdn_invalidate_failed', tags, err: err instanceof Error ? err.name : 'unknown' }, '추가 오픈을 바꾼 뒤 CDN 태그를 무효화하지 못했다(캐시 수명이 지나면 풀린다)');
    }
    await this.homeCache?.invalidate('EVENT_RESCHEDULED');
  }
}
