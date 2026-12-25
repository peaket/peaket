// F-10-2 이미지 작업 워커의 attempts 뜻(계획 docs/review/plans/F-10-2.md §3·§5,
// docs/data.md §2 image_job attempts '다시 맡긴 횟수', IR-17).
// 성공·거절은 attempts를 올리지 않고, 다시 맡길 때만 1 올린다. Docker 없이 메모리 원장·대역 처리로 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryCdnInvalidation } from '../src/modules/catalog/adapters/cdn-invalidation.js';
import { MemoryImageObjectStore } from '../src/modules/catalog/adapters/image-store.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import { ImageJobWorker } from '../src/modules/catalog/application/image-jobs.js';
import type { ImageProcessing, ProcessOutcome } from '../src/modules/catalog/domain/media-ports.js';

const NOW = Date.parse('2026-12-03T02:00:00.000Z');
const clock = fakeClock({ now: NOW });

function workerWith(store: MemoryImageJobStore, outcome: ProcessOutcome): ImageJobWorker {
  const processing: ImageProcessing = { process: async () => outcome };
  return new ImageJobWorker({ store, processing, objects: new MemoryImageObjectStore(), holds: { held: async () => false }, cdn: new MemoryCdnInvalidation(), clock });
}

describe('F-10-2 이미지 작업 attempts', () => {
  test('F-10-2 작업 워커는 성공·거절·정리에 attempts를 더하지 않고 다시 맡길 때만 더한다 [ASVS v5.0.0-16.5.3]', async () => {
    // 첫 성공(다시 맡긴 적 없음): attempts 0
    const acceptedStore = new MemoryImageJobStore();
    const acceptedKey = `quarantine/production/${randomUUID()}`;
    await acceptedStore.enqueue({ sourceKey: acceptedKey, kind: 'PRODUCTION' }, new Date(NOW));
    await workerWith(acceptedStore, { status: 'ACCEPTED', width: 1200, height: 1600, derivativeKeys: [] }).runOnce(new Date(NOW));
    expect(await acceptedStore.find(acceptedKey)).toMatchObject({ status: 'DONE', resultStatus: 'ACCEPTED', attempts: 0 });

    // 첫 거절: attempts 0
    const rejectedStore = new MemoryImageJobStore();
    const rejectedKey = `quarantine/production/${randomUUID()}`;
    await rejectedStore.enqueue({ sourceKey: rejectedKey, kind: 'PRODUCTION' }, new Date(NOW));
    await workerWith(rejectedStore, { status: 'REJECTED', reason: 'MALWARE' }).runOnce(new Date(NOW));
    expect(await rejectedStore.find(rejectedKey)).toMatchObject({ status: 'DONE', resultStatus: 'REJECTED', rejectReason: 'MALWARE', attempts: 0 });

    // 다시 맡기기: attempts 1
    const retryStore = new MemoryImageJobStore();
    const retryKey = `quarantine/production/${randomUUID()}`;
    await retryStore.enqueue({ sourceKey: retryKey, kind: 'PRODUCTION' }, new Date(NOW));
    await workerWith(retryStore, { status: 'SCAN_PENDING', keepSource: true }).runOnce(new Date(NOW));
    expect(await retryStore.find(retryKey)).toMatchObject({ status: 'RETRYING', rejectReason: 'SCAN_PENDING', attempts: 1 });

    // 정리 작업 성공도 다시 맡긴 횟수를 올리지 않는다
    const cleanupStore = new MemoryImageJobStore();
    const cleanupKey = `cleanup/production/${randomUUID()}`;
    await cleanupStore.enqueue({ sourceKey: cleanupKey, kind: 'CLEANUP' }, new Date(NOW));
    await workerWith(cleanupStore, { status: 'UNKNOWN' }).runOnce(new Date(NOW));
    expect(await cleanupStore.find(cleanupKey)).toMatchObject({ status: 'DONE', resultStatus: 'DELETED', attempts: 0 });
  });
});
