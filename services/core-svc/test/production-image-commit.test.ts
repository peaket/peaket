// 공연 이미지 올리기에서 커밋의 답만 잃었을 때(HOT-190). 저장된 이미지의 게시본을 지우면 팬 화면의 그림이 깨진다.
import { describe, expect, test } from 'vitest';
import { fakeClock } from '@peaket/platform';
import { MemoryCatalogRepository, MemoryProductionMedia } from '../src/modules/catalog/adapters/memory-catalog-repository.js';
import { ProductionImages } from '../src/modules/catalog/application/production-images.js';
import type { ImageObjectStore, PartnerProductionMedia } from '../src/modules/catalog/domain/media-ports.js';
import { derivativeNames, stagingKey } from '../src/modules/catalog/domain/production-image.js';
import { onceOf } from './support.js';

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const AVIF = Uint8Array.from([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0, 0x61, 0x76, 0x69, 0x66]);

/** lose: 커밋 앞에서 끊김(before) 또는 커밋 뒤 답만 잃음(after). rereadFails: 다시 볼 때도 끊긴다 */
function world(o: { lose: 'before' | 'after'; rereadFails?: boolean }) {
  const repo = new MemoryCatalogRepository();
  repo.productions.set('prod-1', { id: 'prod-1', promoterId: 'prom-1', placeId: null, title: '공연', genre: '콘서트', saleReview: 'DRAFT', saleApprovedAt: null });
  const inner = new MemoryProductionMedia(repo);
  let calls = 0;
  const media: PartnerProductionMedia = {
    findOnce: (once) => inner.findOnce(once),
    owns: (p, t) => inner.owns(p, t),
    detailCount: (p, t) => inner.detailCount(p, t),
    withLockedProduction: async (p, t, fn) => {
      calls += 1;
      if (calls === 1 && o.lose === 'before') throw new Error('connection terminated');
      if (calls > 1 && o.rereadFails) throw new Error('connection terminated');
      const r = await inner.withLockedProduction(p, t, fn);
      if (calls === 1) throw new Error('connection terminated');
      return r;
    },
  };
  const published = new Set<string>();
  const store: ImageObjectStore = {
    putQuarantine: async () => undefined,
    quarantineSize: async () => PNG.length,
    deleteQuarantine: async () => undefined,
    readStaging: async (k) => (k.endsWith('.webp') ? WEBP : AVIF),
    stagingSize: async () => WEBP.length,
    deleteStaging: async () => undefined,
    putPublic: async (k) => void published.add(k),
    deletePublic: async (k) => void published.delete(k),
    readPublic: async () => undefined,
    putHidden: async () => undefined,
    readHidden: async () => undefined,
    deleteHidden: async () => undefined,
  };
  const warnings: Record<string, unknown>[] = [];
  const images = new ProductionImages(
    media,
    { process: async ({ sourceKey }) => ({ status: 'ACCEPTED', width: 1280, height: 1600, derivativeKeys: derivativeNames(1280).map((n) => stagingKey(sourceKey.split('/').at(-1)!, n)) }) },
    store,
    { invalidate: async () => undefined, invalidatePaths: async () => ({ requestId: 'r' }) },
    'https://img.peaket.example',
    fakeClock({ now: NOW }),
    { held: async () => false, belongsToProduction: async () => true },
    { info: () => undefined, warn: (line: object) => void warnings.push(line as Record<string, unknown>) } as never,
  );
  const upload = () =>
    images.upload({
      productionId: 'prod-1',
      who: { accountId: 'acc-1', tenantId: 'prom-1' } as never,
      once: onceOf('UPLOAD_PRODUCTION_IMAGE'),
      form: { files: [{ field: 'file', name: 'poster.png', type: 'image/png', size: PNG.length, bytes: async () => PNG }], fields: [{ name: 'kind', value: 'POSTER' }, { name: 'alt', value: '포스터' }] },
    });
  return { repo, published, warnings, upload };
}

describe('공연 이미지 커밋의 답을 잃었을 때', () => {
  test('HOT-190 저장은 됐는데 답만 잃었으면 성공으로 답하고 게시본을 지우지 않는다', async () => {
    const w = world({ lose: 'after' });
    const view = await w.upload();
    expect([...w.repo.images.keys()]).toEqual([view.imageId]);
    expect(w.published.size).toBe(derivativeNames(1280).length);
  });

  test('HOT-190 저장되지 않았으면 게시본을 지우고 오류를 그대로 낸다', async () => {
    const w = world({ lose: 'before' });
    await expect(w.upload()).rejects.toThrow('connection terminated');
    expect(w.repo.images.size).toBe(0);
    expect(w.published.size).toBe(0);
  });

  test('HOT-190 저장됐는지 다시 볼 수도 없으면 게시본을 남기고 남은 객체 수를 기록한다', async () => {
    const w = world({ lose: 'after', rereadFails: true });
    await expect(w.upload()).rejects.toThrow('connection terminated');
    expect(w.published.size).toBe(derivativeNames(1280).length);
    expect(w.warnings).toContainEqual(expect.objectContaining({ event: 'production_image_leftover', where: 'public', count: derivativeNames(1280).length }));
  });
});
