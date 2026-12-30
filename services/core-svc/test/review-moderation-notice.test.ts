// 후기 조치의 글쓴이 알림(POL-044 ④, ADR-0548). 알림 접수·저장소·문안은 진짜이고 시계만 고정한다.
import { fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import { MemoryFanNotifyStore, NotificationIntake } from '../src/modules/notify/index.js';
import { IntakeReviewNotifier, type ReviewRecord } from '../src/modules/review/index.js';

const NOW = Date.parse('2026-12-24T09:00:00.000Z');
const review = (o: Partial<ReviewRecord> = {}): ReviewRecord => ({
  reviewId: randomUUID(), eventId: randomUUID(), productionId: randomUUID(), accountId: randomUUID(), basisOrderId: randomUUID(), rating: 5, body: '비밀 본문입니다',
  status: 'HIDDEN', contentFingerprint: 'f', authorDisplay: '김**', createdAtMs: NOW, updatedAtMs: NOW, edited: false, ...o,
});

describe('후기 조치 알림', () => {
  test('N-T17 REVIEW_MODERATED 가림은 이메일·웹 푸시 작업을 하나씩 만들고 다시 불러도 늘지 않으며 본문·사유를 싣지 않는다', async () => {
    const store = new MemoryFanNotifyStore();
    const notifier = new IntakeReviewNotifier(() => undefined);
    const r = review();
    await notifier.moderationApplied(r, 'NOTICE_SAME_AUTHOR', '통보 문서 번호');
    expect(store.jobs.size).toBe(0);
    notifier.attach(new NotificationIntake({ store, clock: fakeClock({ now: NOW }), optOutKey: Buffer.alloc(32, 7).toString('base64url') } as never));
    for (let i = 0; i < 2; i += 1) await notifier.moderationApplied(r, 'NOTICE_SAME_AUTHOR', '통보 문서 번호');
    const jobs = [...store.jobs.values()];
    expect(jobs.map((j) => [j.kind, j.channel, j.accountId]).sort()).toEqual([['REVIEW_MODERATED', 'EMAIL', r.accountId], ['REVIEW_MODERATED', 'WEB_PUSH', r.accountId]]);
    expect(JSON.stringify(jobs)).not.toMatch(/비밀 본문|통보 문서 번호/);
    await notifier.moderationApplied(r, 'NO_ACTION', '조치 없음');
    expect(store.jobs.size).toBe(2);
  });

  test('N-T17 REVIEW_MODERATED 알림 접수가 실패해도 이미 한 조치를 실패로 만들지 않는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const notifier = new IntakeReviewNotifier(() => undefined);
    notifier.attach({ reviewModerated: async () => Promise.reject(new Error('down')), reviewReportDecided: async () => Promise.reject(new Error('down')) });
    await expect(notifier.moderationApplied(review(), 'BLOCK', '사유')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
