// 팬에게 보인 뒤 지운 그림의 보관(ADR-0581 결정 5, U-01, D25-13). 판본을 보는 일은 실제 DB 시험(display-revision.int)이 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryCdnInvalidation, unavailableImageProcessing } from '../src/modules/catalog/adapters/cdn-invalidation.js';
import { MemoryImageObjectStore } from '../src/modules/catalog/adapters/image-store.js';
import { MemoryCatalogRepository, MemoryDisplayImageHolds, MemoryProductionMedia } from '../src/modules/catalog/adapters/memory-catalog-repository.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import { ImageJobWorker } from '../src/modules/catalog/application/image-jobs.js';
import { ProductionImages } from '../src/modules/catalog/application/production-images.js';
import { retainDisplayImages } from '../src/modules/catalog/application/retain-display-images.js';
import type { DisplayImageHolds, DisplayImageHoldStore, DisplayImageHoldWork } from '../src/modules/catalog/domain/display-image-hold.js';

const NOW = Date.parse('2026-12-25T03:00:00.000Z');
const clock = fakeClock({ now: NOW });
const keysOf = (id: string) => [`production/${id}/320.avif`, `production/${id}/320.webp`];
const hiddenOf = (id: string) => keysOf(id).map((k) => `hidden/${k}`);

async function storeWith(...ids: string[]): Promise<MemoryImageObjectStore> {
  const objects = new MemoryImageObjectStore();
  for (const key of ids.flatMap(keysOf)) await objects.putPublic(key, new TextEncoder().encode(key), 'image/webp');
  return objects;
}

describe('작업 원장이 없을 때 바로 정리하는 길(U-01)', () => {
  async function world(approved: boolean, holds?: DisplayImageHolds) {
    const id = randomUUID();
    const repo = new MemoryCatalogRepository();
    repo.productions.set('prod-1', { id: 'prod-1', promoterId: 'prom-1', placeId: null, title: '공연', genre: '콘서트', saleReview: approved ? 'APPROVED' : 'DRAFT', saleApprovedAt: approved ? new Date(NOW) : null });
    repo.images.set(id, { id, productionId: 'prod-1', promoterId: 'prom-1', kind: 'DETAIL', alt: '상세', order: 0, width: 640, height: 400, version: 1, createdAt: new Date(NOW), updatedAt: new Date(NOW) });
    const objects = await storeWith(id);
    const cdn = new MemoryCdnInvalidation();
    const warnings: Record<string, unknown>[] = [];
    const images = new ProductionImages(new MemoryProductionMedia(repo), unavailableImageProcessing, objects, cdn, 'https://img.peaket.test', clock, holds ?? new MemoryDisplayImageHolds(repo), { info: () => undefined, warn: (line: object) => void warnings.push(line as Record<string, unknown>) } as never);
    await images.remove({ productionId: 'prod-1', imageId: id, who: { accountId: 'acc-1', tenantId: 'prom-1' } as never });
    // 정리는 응답 뒤에 돈다. 맨 끝의 공연 태그 무효화까지 기다린다
    await expect.poll(() => cdn.calls.length).toBe(1);
    return { id, repo, objects, cdn, warnings };
  }

  test('U-01 ⑪ 보인 그림은 파트너에게는 지워지고 공개 주소에서 내려가며 비공개 자리에 남는다', async () => {
    const w = await world(true);
    expect(w.repo.images.size).toBe(0);
    expect([...w.objects.published.keys()]).toEqual([]);
    expect([...w.objects.hidden.keys()].sort()).toEqual(hiddenOf(w.id));
    expect(w.cdn.pathCalls).toEqual([[`/production/${w.id}/*`]]);
  });

  test('U-01 ⑫ 보인 적이 없으면 남기지 않고, 보였는지 물어보지 못하면 지우지 않고 기록한다', async () => {
    const never = await world(false);
    expect([never.objects.published.size, never.objects.hidden.size]).toEqual([0, 0]);
    const unknown = await world(true, { held: () => Promise.reject(new Error('db')), belongsToProduction: async () => true });
    expect([...unknown.objects.published.keys()].sort()).toEqual(keysOf(unknown.id));
    expect(unknown.warnings).toContainEqual(expect.objectContaining({ event: 'production_image_leftover', imageId: unknown.id }));
  });
});

describe('옮기기·지우기가 실패했을 때(U-01)', () => {
  test('U-01 ⑬ 비공개 사본을 만들지 못하면 공개 파일을 지우지 않고 정리 작업을 다시 맡긴다', async () => {
    const id = randomUUID();
    const objects = await storeWith(id);
    const put = objects.putHidden.bind(objects);
    let broken = true;
    objects.putHidden = (key, bytes) => (broken ? Promise.reject(new Error('s3')) : put(key, bytes));
    const jobs = new MemoryImageJobStore();
    const worker = new ImageJobWorker({ store: jobs, processing: unavailableImageProcessing, objects, holds: { held: async () => true }, cdn: new MemoryCdnInvalidation(), clock });
    await jobs.enqueue({ sourceKey: `cleanup/production/${id}`, kind: 'CLEANUP', derivativeKeys: keysOf(id) }, new Date(NOW));
    expect(await worker.runOnce(new Date(NOW))).toMatchObject({ done: 0, retrying: 1 });
    expect(objects.published.size).toBe(2);
    broken = false;
    expect(await worker.runOnce(new Date(NOW + 60_000))).toMatchObject({ done: 1 });
    expect([objects.published.size, [...objects.hidden.keys()].sort()]).toEqual([0, hiddenOf(id)]);
  });

  test('U-01 ⑭ 정비 일은 한 그림이 실패해도 나머지를 하고, 실패한 그림의 줄을 남긴다', async () => {
    const [bad, moved, expired] = [randomUUID(), randomUUID(), randomUUID()];
    const objects = await storeWith(bad, moved);
    for (const key of hiddenOf(expired)) await objects.putHidden(key, new Uint8Array([1]));
    const put = objects.putHidden.bind(objects);
    objects.putHidden = (key, bytes) => (key.includes(bad) ? Promise.reject(new Error('s3')) : put(key, bytes));
    const rows = new Map<string, DisplayImageHoldWork>([bad, moved, expired].map((imageId) => [imageId, { imageId, expired: imageId === expired }]));
    const store: DisplayImageHoldStore = { due: async (after) => (after ? [] : [...rows.values()]), markHidden: async (id) => void rows.delete(id), remove: async (id) => void rows.delete(id) };
    expect(await retainDisplayImages({ store, objects, invalidatePaths: async () => undefined, clock })).toEqual({ hidden: 1, removed: 1, failed: 1 });
    expect([...rows.keys()]).toEqual([bad]);
    expect([...objects.published.keys()].sort()).toEqual(keysOf(bad));
    expect([...objects.hidden.keys()].sort()).toEqual(hiddenOf(moved));
  });

  test('IMG-40 보관하지 않는 그림을 지울 때 비공개 자리에 남은 사본도 지운다', async () => {
    const id = randomUUID();
    const objects = await storeWith(id);
    for (const key of hiddenOf(id)) await objects.putHidden(key, new Uint8Array([1]));
    const jobs = new MemoryImageJobStore();
    const worker = new ImageJobWorker({ store: jobs, processing: unavailableImageProcessing, objects, holds: { held: async () => false }, cdn: new MemoryCdnInvalidation(), clock });
    await jobs.enqueue({ sourceKey: `cleanup/production/${id}`, kind: 'CLEANUP', derivativeKeys: keysOf(id) }, new Date(NOW));
    expect(await worker.runOnce(new Date(NOW))).toMatchObject({ done: 1 });
    expect([objects.published.size, objects.hidden.size]).toEqual([0, 0]);
  });
});
