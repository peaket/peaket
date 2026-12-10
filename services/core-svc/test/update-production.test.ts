// 유스케이스: 공연 등록 정보 고치기(openapi updatePartnerProduction)의 커밋 뒤 best-effort 일.
// public인 공연(승인 이력 있음)이면 검색 읽기 모델을 다시 계산하고(docs/features/search.md §2.3) 공연 상세 CDN 태그와
// 홈 캐시를 비운다. 어느 하나가 실패해도 응답(200)은 그대로이고 로그만 남긴다. 초안은 아무것도 부르지 않는다.
import 'reflect-metadata';
import { type Clock, ProblemError, type PlatformLogger } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { UpdateProduction } from '../src/modules/catalog/application/update-production.js';
import type { HomeCacheInvalidator } from '../src/modules/catalog/application/home-cache.js';
import type { CatalogRepository, ProductionUpdateRequest, ProductionUpdateResult } from '../src/modules/catalog/domain/ports.js';
import type { ProductionSearchSync } from '../src/modules/catalog/domain/search.js';
import { NOW_MS } from './support.js';

const PROD = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const clock: Clock = { now: () => NOW_MS, monotonicMs: () => 0 };

interface Calls {
  request?: ProductionUpdateRequest;
  search: [string, Date][];
  cdn: string[][];
  home: string[];
  warns: Record<string, unknown>[];
}

function harness(o: { result?: ProductionUpdateResult; failSearch?: boolean; failCdn?: boolean } = {}) {
  const calls: Calls = { search: [], cdn: [], home: [], warns: [] };
  const repo = {
    updateProduction: async (q: ProductionUpdateRequest): Promise<ProductionUpdateResult> => {
      calls.request = q;
      return o.result ?? { status: 'ok', version: 2, public: true };
    },
  };
  const cdn = {
    invalidate: async (tags: string[]): Promise<void> => {
      if (o.failCdn) throw new Error('cdn down');
      calls.cdn.push([...tags]);
    },
  };
  const home = {
    invalidate: async (reason: string): Promise<void> => {
      calls.home.push(reason);
    },
  };
  const search = {
    syncProduction: async (productionId: string, at: Date): Promise<void> => {
      if (o.failSearch) throw new Error('search down');
      calls.search.push([productionId, at]);
    },
  };
  const logger = {
    info: () => undefined,
    warn: (...args: unknown[]) => {
      const line = args[0];
      if (typeof line === 'object' && line !== null) calls.warns.push(line as Record<string, unknown>);
    },
  } as unknown as Pick<PlatformLogger, 'info' | 'warn'>;
  const useCase = new UpdateProduction(
    repo as unknown as CatalogRepository,
    cdn,
    home as unknown as HomeCacheInvalidator,
    search as ProductionSearchSync,
    clock,
    logger,
  );
  const run = (patch: Record<string, unknown> = { title: '고친 제목' }, ifMatch: string | null = '"1"') => useCase.run({ productionId: PROD, who: { tenantId: 'tenant', accountId: 'account' }, ifMatch: ifMatch ?? undefined, patch });
  return { calls, run };
}

describe('공연 등록 정보 고치기 — 커밋 뒤 동기화·캐시 무효화', () => {
  test('초안(공개 전)은 검색·캐시를 건드리지 않는다', async () => {
    const h = harness({ result: { status: 'ok', version: 2, public: false } });
    await expect(h.run()).resolves.toEqual({ productionId: PROD, version: 2 });
    expect(h.calls.search).toEqual([]);
    expect(h.calls.cdn).toEqual([]);
    expect(h.calls.home).toEqual([]);
  });

  test('공개 중인 공연은 검색 읽기 모델을 다시 계산하고 공연 태그·홈 캐시를 비운다', async () => {
    const h = harness();
    await expect(h.run()).resolves.toEqual({ productionId: PROD, version: 2 });
    expect(h.calls.search).toEqual([[PROD, new Date(NOW_MS)]]);
    expect(h.calls.cdn).toEqual([[`production:${PROD}`]]);
    expect(h.calls.home).toEqual(['PRODUCTION_UPDATED']);
    expect(h.calls.warns).toEqual([]);
  });

  test('검색 동기화가 실패해도 200이고 캐시 무효화는 이어서 한다(로그만)', async () => {
    const h = harness({ failSearch: true });
    await expect(h.run()).resolves.toEqual({ productionId: PROD, version: 2 });
    expect(h.calls.search).toEqual([]);
    expect(h.calls.cdn).toEqual([[`production:${PROD}`]]);
    expect(h.calls.home).toEqual(['PRODUCTION_UPDATED']);
    expect(h.calls.warns).toEqual([expect.objectContaining({ event: 'search_sync_failed', productionId: PROD })]);
  });

  test('CDN 무효화가 실패해도 200이고 홈 캐시 무효화는 이어서 한다(로그만)', async () => {
    const h = harness({ failCdn: true });
    await expect(h.run()).resolves.toEqual({ productionId: PROD, version: 2 });
    expect(h.calls.search).toEqual([[PROD, new Date(NOW_MS)]]);
    expect(h.calls.home).toEqual(['PRODUCTION_UPDATED']);
    expect(h.calls.warns).toEqual([expect.objectContaining({ event: 'cdn_invalidation_failed', productionId: PROD })]);
  });

  test('If-Match가 없으면 428이고 저장소를 부르지 않는다', async () => {
    const h = harness();
    await expect(h.run({ title: 'x' }, null)).rejects.toMatchObject({ slug: 'precondition-required', status: 428 } satisfies Partial<ProblemError>);
    expect(h.calls.request).toBeUndefined();
  });

  test('판이 다르면 412이고 저장소가 준 지금 판을 알리지 않는다(응답은 계약 Problem)', async () => {
    const h = harness({ result: { status: 'precondition-failed', version: 5 } });
    await expect(h.run()).rejects.toMatchObject({ slug: 'precondition-failed', status: 412 } satisfies Partial<ProblemError>);
    expect(h.calls.search).toEqual([]);
    expect(h.calls.cdn).toEqual([]);
  });
});
