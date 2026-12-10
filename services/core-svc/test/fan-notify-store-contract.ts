// 발송 원장 저장소(FanNotifyStore) 계약 시험 몸통(시험 리뷰 RV-K1-02, F-06-1 RECLASS 남은 몫 N-T19 ⑲).
// 같은 몸통을 메모리 어댑터(단위 test/fan-notify-store-contract.test.ts)와 drizzle 어댑터(통합 test-int/fan-notify.int.test.ts, 실제 PostgreSQL)에 돌려
// 단위 시험이 쓰는 짝 가짜가 진짜와 같게 움직이는지 본다(mock-policy '행동 짝').
// 정본: docs/features/notify.md §4.1·§4.3(작업은 끝나면 지우고, 같은 중복 키는 다시 만들지 않는다), §10(다시 보내기는 남은 작업만 고친다).
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { FanNotifyStore, NotificationJob } from '../src/modules/notify/index.js';

/** 그 계정·시각의 이메일 작업 하나(중복 키는 매번 새것) */
export function contractJob(accountId: string, now: Date): NotificationJob {
  const targetId = randomUUID();
  return {
    dedupKey: `REFUNDED:${targetId}:${accountId}:EMAIL`,
    kind: 'REFUNDED',
    targetId,
    accountId,
    channel: 'EMAIL',
    vars: { refundAmount: 110_000 },
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: new Date(now.getTime() - 1_000),
    leaseUntil: null,
    expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    createdAt: new Date(now.getTime() - 2_000),
  };
}

/**
 * saveJob은 살아 있는 작업만 고치고, 끝나 지운 작업을 되살리지 않는다(진짜 어댑터는 UPDATE … WHERE dedup_key다).
 * 되살리면 워커가 결과를 기록하고 지운 뒤 다른 실패로 다시 시도를 적을 때 끝난 작업이 다시 돌아, 단위 시험이 진짜와 다른 결과로 통과한다.
 */
export async function saveJobDoesNotResurrectDeletedJob(store: FanNotifyStore, job: NotificationJob): Promise<void> {
  const now = new Date(job.createdAt.getTime() + 2_000);
  expect(await store.enqueue(job, now)).toEqual({ created: true });

  // 살아 있는 작업은 고친다
  const retryAt = new Date(now.getTime() + 60_000);
  await store.saveJob({ ...job, status: 'RETRYING', attempts: 1, nextAttemptAt: retryAt, leaseUntil: null });
  expect(await store.findJob(job.dedupKey)).toMatchObject({ dedupKey: job.dedupKey, status: 'RETRYING', attempts: 1, nextAttemptAt: retryAt });

  // 지운 작업은 saveJob으로 되살아나지 않는다
  await store.deleteJob(job.dedupKey);
  expect(await store.findJob(job.dedupKey)).toBeUndefined();
  await store.saveJob({ ...job, status: 'RETRYING', attempts: 2, nextAttemptAt: new Date(now.getTime() + 300_000), leaseUntil: null });
  expect(await store.findJob(job.dedupKey)).toBeUndefined();

  // 같은 중복 키는 다시 넣어도 새 작업이 생기지 않는다
  expect(await store.enqueue(job, now)).toEqual({ created: false });
  expect(await store.findJob(job.dedupKey)).toBeUndefined();
}
