// F-06-1 RECLASS 남은 몫 N-T19 ⑲(시험 리뷰 RV-K1-02): 발송 원장 저장소 계약을 메모리 어댑터에 돌린다.
// 같은 몸통(fan-notify-store-contract.ts)을 drizzle 어댑터에는 test-int/fan-notify.int.test.ts가 돌린다(Docker, 감독 창).
import { randomUUID } from 'node:crypto';
import { describe, test } from 'vitest';
import { MemoryFanNotifyStore } from '../src/modules/notify/index.js';
import { NOW_MS } from './support.js';
import { contractJob, saveJobDoesNotResurrectDeletedJob } from './fan-notify-store-contract.js';

describe('N-T19 ⑲ 발송 원장 저장소 계약(메모리 어댑터)', () => {
  test('N-T19 ⑲ 발송 원장 저장소 계약: 지운 작업에 saveJob을 불러도 되살아나지 않는다(메모리 어댑터)', async () => {
    await saveJobDoesNotResurrectDeletedJob(new MemoryFanNotifyStore(), contractJob(randomUUID(), new Date(NOW_MS)));
  });
});
