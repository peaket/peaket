// 유스케이스: 공연 등록 정보 고치기(openapi PATCH /v1/partner/productions/{productionId} updatePartnerProduction,
// FR-022, POL-030, ADR-0198 결정 1, ADR-0261 결정 1, SCR-021 1단계).
// 보낸 칸만 바꾸고 회차·이미지·좌석맵·판매 정책은 건드리지 않는다(각자 경로).
// 판정 차례(먼저 걸린 것으로 답한다): If-Match 헤더 없음(428) → 소속(404, 존재 비노출) → 판매 중지(409)
// → 판 불일치(412) → 승인 이력이 있는 공연의 공연장 변경(409) → 없는 공연장·아티스트(404) → 쓰기.
// 공연명·장르·관람 연령·러닝타임·아티스트·다른 이름은 재승인 대상이 아니므로(planning/03 §2.14 T7) 승인 이력과 상관없이
// 공개본(production 행·production_artist·search_alias)을 바로 고친다. 응답 ETag는 새 판(production.version)이다.
// 공개 중인 공연이면 커밋 뒤 검색 읽기 모델을 다시 계산하고(docs/features/search.md §2.3) 공연 상세 캐시 태그와 홈 캐시를
// 비운다. 둘 다 best-effort다(실패는 로그만; 1분 정리·시작 따라잡기와 캐시 수명이 다시 맞춘다).
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { CDN_INVALIDATION, type CdnInvalidation } from '../domain/media-ports.js';
import type { ProductionPatch } from '../domain/production-edit.js';
import { CATALOG_REPOSITORY, type CatalogRepository } from '../domain/ports.js';
import { PRODUCTION_SEARCH_SYNC, type ProductionSearchSync } from '../domain/search.js';
import { versionOfEtag } from '../domain/seatmap-layout.js';
import { HomeCacheInvalidator } from './home-cache.js';
import type { Caller } from './import-seatmap.js';
import { notFound, preconditionFailed, preconditionRequired, productionSuspended, saleSettingLocked } from './problems.js';

export interface ProductionUpdated {
  productionId: string;
  /** 새 판(응답 ETag) */
  version: number;
}

@Injectable()
export class UpdateProduction {
  constructor(
    @Inject(CATALOG_REPOSITORY) private readonly repo: CatalogRepository,
    @Inject(CDN_INVALIDATION) private readonly cdn: Pick<CdnInvalidation, 'invalidate'>,
    @Inject(HomeCacheInvalidator) private readonly homeCache: HomeCacheInvalidator,
    @Inject(PRODUCTION_SEARCH_SYNC) private readonly searchSync: ProductionSearchSync,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async run(q: { productionId: string; who: Caller; ifMatch: string | undefined; patch: ProductionPatch }): Promise<ProductionUpdated> {
    const at = { productionId: q.productionId, accountId: q.who.accountId };
    if (q.ifMatch === undefined) throw this.#rejected(at, 428, 'precondition-required', preconditionRequired());
    const version = versionOfEtag(q.ifMatch);
    // 모양이 틀린 ETag도 판을 확인할 수 없으므로 412다(회차 고치기와 같은 규칙)
    if (version === undefined) throw this.#rejected(at, 412, 'precondition-failed', preconditionFailed());
    const out = await this.repo.updateProduction({ productionId: q.productionId, tenantId: q.who.tenantId, accountId: q.who.accountId, version, patch: q.patch });
    switch (out.status) {
      case 'not-found':
        this.#denied(q.productionId, q.who);
        throw notFound();
      case 'precondition-failed':
        throw this.#rejected(at, 412, 'precondition-failed', preconditionFailed());
      case 'suspended':
        throw this.#rejected(at, 409, 'production-suspended', productionSuspended());
      case 'place-locked':
        throw this.#rejected(at, 409, 'sale-setting-locked', saleSettingLocked());
      case 'ok':
        if (out.public) await this.#afterPublicChange(q.productionId);
        this.#info({ event: 'partner_production_updated', ...at, version: out.version, fields: Object.keys(q.patch) }, '공연 등록 정보를 고쳤다');
        return { productionId: q.productionId, version: out.version };
    }
  }

  /** 공개 중인 공연(승인 이력 있음)의 칸이 바뀌었다: 검색 읽기 모델을 다시 계산하고 상세·홈 캐시를 비운다(모두 best-effort) */
  async #afterPublicChange(productionId: string): Promise<void> {
    try {
      await this.searchSync.syncProduction(productionId, new Date(this.clock.now()));
    } catch (err) {
      this.#warn({ event: 'search_sync_failed', productionId, err: errName(err) }, '공연 등록 정보 변경의 검색 읽기 모델 동기화에 실패했다(1분 정리·시작 따라잡기가 다시 맞춘다)');
    }
    const tags = [`production:${productionId}`];
    try {
      await this.cdn.invalidate(tags);
    } catch (err) {
      this.#warn({ event: 'cdn_invalidation_failed', productionId, tags, err: errName(err) }, '공연 등록 정보 변경 뒤 CDN 태그 무효화에 실패했다(캐시 수명이 지나면 풀린다)');
    }
    // 홈 피드 카드가 제목·장르·공연장을 보여 준다(CDN 'home' 태그와 웹 Next 캐시를 함께 비운다. 실패는 HomeCacheInvalidator가 기록한다)
    await this.homeCache.invalidate('PRODUCTION_UPDATED');
  }

  #rejected<E extends Error>(at: Record<string, unknown>, status: number, code: string, e: E): E {
    this.#info({ event: 'partner_production_update_rejected', ...at, status, code }, '공연 등록 정보를 고치지 않았다');
    return e;
  }

  /** 소속이 아닌 공연의 고치기(실패한 인가 시도로 남긴다, catalog-review 16.3.2) */
  #denied(productionId: string, who: Caller): void {
    this.#warn({ kind: 'security', event: 'partner_production_denied', route: 'production_update', productionId: productionId.slice(0, 64), tenantId: who.tenantId, accountId: who.accountId }, '공연 등록 정보 고치기를 막았다');
  }

  #info(line: Record<string, unknown>, msg: string): void {
    try {
      this.logger?.info(line, msg);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }

  #warn(line: Record<string, unknown>, msg: string): void {
    try {
      this.logger?.warn(line, msg);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}
