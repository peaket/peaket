// 정비 일 inquiry-retention(매일): 보관 기간이 지난 문의와 그 기록을 지운다(ADR-0551, FR-069, docs/data.md 고객 문의).
// 지울지는 저장소가 정한다: 닫혔고, 기한이 지났고, 분쟁·수사 보전 표시가 없는 문의만. 로그에는 지운 수만 남긴다.
import type { Clock, MaintenanceTask } from '@peaket/platform';
import type { InquiryRetentionStore } from '../domain/ports.js';

export const INQUIRY_RETENTION_TASK = 'inquiry-retention';
/** 한 트랜잭션에 지우는 문의 수 [가정] */
export const INQUIRY_RETENTION_BATCH = 500;

export function inquiryRetentionTask(store: InquiryRetentionStore, clock: Clock, o: { batch?: number } = {}): MaintenanceTask {
  const batch = o.batch ?? INQUIRY_RETENTION_BATCH;
  return {
    name: INQUIRY_RETENTION_TASK,
    when: 'daily',
    run: async (signal) => {
      let purged = 0;
      // 멈춤 신호는 묶음 사이에 본다. 남은 것은 다음 정비가 지운다
      while (!signal?.aborted) {
        const n = (await store.purgeExpired(clock.now(), batch)).length;
        purged += n;
        if (n < batch) break;
      }
      return { purged };
    },
  };
}
