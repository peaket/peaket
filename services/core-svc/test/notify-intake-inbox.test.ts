// F-06-10 N-T33 후속: 발송기 intake가 대표 작업과 알림함 한 행을 같은 동작으로 쓰는지 본다.
// 정본: docs/features/notify.md §4.11(같은 트랜잭션·채널을 뺀 논리 키), ADR-0390, docs/data.md §2 ⑥.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  MemoryFanNotifyStore,
  MemoryNotificationInboxStore,
  MemoryNotificationIntakeWriter,
  NotificationIntake,
  notificationInboxCategoryOf,
  notificationInboxLogicalKeyFromDedupKey,
  notificationInboxRecordForJob,
  type NotificationInboxRecord,
} from '../src/modules/notify/index.js';
import type { NotificationJob } from '../src/modules/notify/domain/fan-notify-records.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1_000;

const jobOf = (o: Partial<NotificationJob> & { dedupKey: string }): NotificationJob => ({
  kind: 'BOOKING_CONFIRMED',
  targetId: randomUUID(),
  accountId: randomUUID(),
  channel: 'EMAIL',
  vars: {},
  status: 'PENDING',
  attempts: 0,
  nextAttemptAt: new Date(NOW),
  leaseUntil: null,
  expiresAt: new Date(NOW + DAY),
  createdAt: new Date(NOW),
  ...o,
});

const harness = () => {
  const clock = fakeClock({ now: NOW });
  const jobs = new MemoryFanNotifyStore();
  const inbox = new MemoryNotificationInboxStore();
  const writer = new MemoryNotificationIntakeWriter(jobs, inbox);
  const intake = new NotificationIntake({ store: jobs, jobWriter: writer, clock, optOutKey: OPTOUT_KEY });
  return { clock, jobs, inbox, intake };
};

describe('N-T33 발송기 → 알림함 연결', () => {
  test('N-T33 ① 대표 작업 하나를 만들면 알림함 한 행이 종류·분류·대상·vars·문안 판과 함께 남는다', async () => {
    const h = harness();
    const accountId = randomUUID();
    const orderId = randomUUID();
    const vars = { productionName: '겨울 콘서트', orderId, amount: 110_000 };

    const r = await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'EMAIL', vars });
    expect(r).toBe('created');
    expect(h.jobs.jobs.size).toBe(1);
    expect([...h.inbox.rows.values()]).toHaveLength(1);
    expect([...h.inbox.rows.values()][0]).toMatchObject({
      accountId,
      kind: 'BOOKING_CONFIRMED',
      category: 'BOOKING',
      targetRef: orderId,
      vars,
      templateVersion: 'v1',
      createdAt: new Date(NOW),
      readAt: null,
    });
    expect([...h.inbox.rows.values()][0]!.logicalKey).toBe(`BOOKING_CONFIRMED:${orderId}:${accountId}`);
  });

  test('N-T33 ② 같은 논리 키를 다시 보내도 알림함은 한 행이고, 다른 채널도 같은 행을 쓴다', async () => {
    const h = harness();
    const accountId = randomUUID();
    const orderId = randomUUID();
    const vars = { productionName: '겨울 콘서트', orderId };

    expect(await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'EMAIL', vars })).toBe('created');
    expect(await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'EMAIL', vars })).toBe('duplicate');
    expect(h.jobs.jobs.size).toBe(1);
    expect(h.inbox.rows.size).toBe(1);

    // 같은 알림의 웹 푸시 작업은 따로 만들되 알림함 행은 늘리지 않는다
    expect(await h.intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: orderId, accountId, channel: 'WEB_PUSH', vars })).toBe('created');
    expect(h.jobs.jobs.size).toBe(2);
    expect(h.inbox.rows.size).toBe(1);
    expect([...h.inbox.rows.values()][0]!.logicalKey).toBe(`BOOKING_CONFIRMED:${orderId}:${accountId}`);
  });

  test('N-T33 ③ 이메일·푸시·문자 대체가 모두 와도 한 행이고, vars는 대표 작업 값이다', async () => {
    const h = harness();
    const accountId = randomUUID();
    const eventKey = randomUUID();

    expect(await h.intake.loginMethodChanged({ eventKey, accountId, change: 'LINKED', provider: 'kakao' })).toEqual({ created: 2, duplicate: 0 });
    expect(h.jobs.jobs.size).toBe(2);
    expect(await h.intake.smsFallback({ kind: 'LOGIN_METHOD_LINKED', targetId: eventKey, accountId })).toBe('created');
    expect(h.jobs.jobs.size).toBe(3);

    expect([...h.inbox.rows.values()]).toHaveLength(1);
    expect([...h.inbox.rows.values()][0]).toMatchObject({
      kind: 'LOGIN_METHOD_LINKED',
      category: 'SECURITY',
      targetRef: eventKey,
      vars: { provider: 'kakao' },
      templateVersion: 'v1',
    });
    expect([...h.inbox.rows.values()][0]!.logicalKey).toBe(`LOGIN_METHOD_LINKED:${eventKey}:${accountId}`);
  });

  test('N-T33 ⑤ 알림함 쓰기가 실패하면 방금 만든 작업·중복 키도 남지 않는다', async () => {
    class FailingInbox extends MemoryNotificationInboxStore {
      override async insert(_record: NotificationInboxRecord): Promise<{ created: boolean }> {
        throw new Error('inbox 쓰기 실패');
      }
    }
    const clock = fakeClock({ now: NOW });
    const jobs = new MemoryFanNotifyStore();
    const inbox = new FailingInbox();
    const intake = new NotificationIntake({ store: jobs, jobWriter: new MemoryNotificationIntakeWriter(jobs, inbox), clock, optOutKey: OPTOUT_KEY });
    const accountId = randomUUID();

    await expect(intake.notice({ kind: 'BOOKING_CONFIRMED', targetId: randomUUID(), accountId, channel: 'EMAIL', vars: { productionName: '겨울 콘서트' } })).rejects.toThrow('inbox 쓰기 실패');
    expect(jobs.jobs.size).toBe(0);
    expect(jobs.dedup.size).toBe(0);
    expect(inbox.rows.size).toBe(0);
  });

  test('N-T33 ④ 조립은 core_app이 아니라 core_notify 연결로 intake writer를 만든다', () => {
    const source = readFileSync(new URL('../src/modules/notify/notify.module.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/new DrizzleNotificationIntakeWriter\(\s*o\.senderDatabase!?\s*\)/);
    expect(source).not.toMatch(/new DrizzleNotificationIntakeWriter\(\s*o\.appDatabase/);
    expect(source).toMatch(/NOTIFICATION_INTAKE_WRITER/);
  });
});

describe('N-T33 알림함 논리 키·분류', () => {
  test('같은 논리 알림의 이메일·푸시 중복 키는 채널을 뺀 한 키가 되고, 대체·흡수 통지는 넣지 않는다', () => {
    const accountId = randomUUID();
    const orderId = randomUUID();
    const base = `BOOKING_CONFIRMED:${orderId}:CONFIRMED:${accountId}`;
    const email = notificationInboxRecordForJob(jobOf({ targetId: orderId, accountId, dedupKey: `${base}:EMAIL`, templateVersion: 'v7' }), randomUUID());
    const push = notificationInboxRecordForJob(jobOf({ targetId: orderId, accountId, channel: 'WEB_PUSH', dedupKey: `${base}:WEB_PUSH:${'k'.repeat(43)}` }), randomUUID());

    expect(email?.logicalKey).toBe(base);
    expect(push?.logicalKey).toBe(base);
    expect(email).toMatchObject({ category: 'BOOKING', targetRef: orderId, templateVersion: 'v7' });
    expect(notificationInboxLogicalKeyFromDedupKey(`${base}:EMAIL`)).toBe(base);
    expect(notificationInboxLogicalKeyFromDedupKey('not-a-job-key')).toBeNull();
    expect(notificationInboxRecordForJob(jobOf({ kind: 'ACCOUNT_MERGED_ABSORBED', dedupKey: `ACCOUNT_MERGED_ABSORBED:${orderId}:${accountId}:EMAIL` }), randomUUID())).toBeNull();
    expect(notificationInboxRecordForJob(jobOf({ kind: 'LOGIN_METHOD_LINKED', dedupKey: `LOGIN_METHOD_LINKED:${orderId}:${accountId}:SMS:fallback` }), randomUUID())).toBeNull();
  });

  test('분류는 화면 칩에 맞춰 종류를 옮긴다', () => {
    expect(notificationInboxCategoryOf('BOOKING_CONFIRMED')).toBe('BOOKING');
    expect(notificationInboxCategoryOf('REFUNDED')).toBe('CANCEL_REFUND');
    expect(notificationInboxCategoryOf('EVENT_POSTPONED')).toBe('EVENT_ALERT');
    expect(notificationInboxCategoryOf('TRANSFER_OFFERED')).toBe('TRANSFER');
    expect(notificationInboxCategoryOf('DEVICE_KEY_REISSUED')).toBe('ENTRY');
    expect(notificationInboxCategoryOf('LOGIN_METHOD_LINKED')).toBe('SECURITY');
    expect(notificationInboxCategoryOf('AD')).toBe('AD');
  });
});
