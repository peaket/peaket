// F-06-3-notice N-T38 ⑤ C-13: 파트너 알림의 밀림·실패 게이지(시험 담당, 2026-12-14). 계획 docs/review/plans/F-06-3-notice.md §2.4·§4.1.
// 정본: docs/features/notify.md §11 '파트너 알림 메일이 간다', docs/observability.md 알림 발송 신호. 원천은 진짜 메모리 원장이다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PlatformMetrics, validateMetricRegistry } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryPartnerNoticeStore, PromPartnerNoticeSignals, type PartnerNotice, type PartnerNoticeStore } from '../src/modules/notify/index.js';
import { MIN, NOW, noticeIdOf } from './partner-notice-support.js';

const HOUR = 60 * MIN;
const put = (store: MemoryPartnerNoticeStore, over: Partial<PartnerNotice>): void => {
  const promoterId = randomUUID();
  const row: PartnerNotice = {
    dedupKey: noticeIdOf(randomUUID(), promoterId),
    kind: 'PAYOUT_POSTPONED',
    promoterId,
    vars: { payoutDate: '2026-12-02' },
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: new Date(NOW),
    leaseUntil: null,
    expiresAt: new Date(NOW + 48 * HOUR),
    lastError: null,
    providerMessageId: null,
    createdAt: new Date(NOW),
    finishedAt: null,
    ...over,
  };
  store.rows.set(row.dedupKey, row);
};
const stage = (source: Pick<PartnerNoticeStore, 'backlog'>) => {
  let wall = NOW;
  const errors: unknown[] = [];
  const registry = new PlatformMetrics('core-svc').registry;
  new PromPartnerNoticeSignals(source, { now: () => wall, onError: (e: unknown) => errors.push(e) }).register(registry);
  return {
    errors,
    registry,
    at: (ms: number) => {
      wall = ms;
    },
    scrape: async (): Promise<string[]> => (await registry.metrics()).split('\n').filter((l) => l.startsWith('notify_partner_')).sort(),
  };
};
const lines = (oldest: number, undelivered: number): string[] => [`notify_partner_oldest_open_seconds ${oldest}`, `notify_partner_undelivered ${undelivered}`];

describe('F-06-3 NOTICE N-T38 파트너 알림 지표', () => {
  test('F-06-3 NOTICE N-T38 ⑤ C-13 빈 원장이면 둘 다 0이고 이름표가 없다', async () => {
    const s = stage(new MemoryPartnerNoticeStore());
    expect(await s.scrape()).toEqual(lines(0, 0));
    expect(validateMetricRegistry(s.registry)).toEqual([]);
    expect(s.errors).toEqual([]);
  });

  test('F-06-3 NOTICE N-T38 ⑤ C-13 처리 중인 가장 오래된 행의 나이와, 최근 24시간에 끝내 보내지 못한 수를 낸다', async () => {
    const store = new MemoryPartnerNoticeStore();
    const ended = (ageMs: number) => ({ createdAt: new Date(NOW - 40 * HOUR), finishedAt: new Date(NOW - ageMs) });
    // 다시 보내는 행도 만든 때부터 센다(다음 시도 시각부터 세면 경보가 영영 울리지 않는다)
    put(store, { status: 'RETRYING', attempts: 3, createdAt: new Date(NOW - 2 * HOUR), nextAttemptAt: new Date(NOW + HOUR) });
    put(store, { status: 'PENDING', createdAt: new Date(NOW - 10 * MIN) });
    // 24시간 안의 DEAD·EXPIRED만 센다. 24시간이 지난 것과 보낸 것은 세지 않는다
    put(store, { status: 'DEAD', ...ended(MIN) });
    put(store, { status: 'EXPIRED', ...ended(24 * HOUR - MIN) });
    put(store, { status: 'DEAD', ...ended(24 * HOUR + MIN) });
    put(store, { status: 'EXPIRED', ...ended(30 * HOUR) });
    put(store, { status: 'SENT', ...ended(MIN) });
    expect(await stage(store).scrape()).toEqual(lines(7_200, 2));
  });

  test('F-06-3 NOTICE N-T38 ⑤ C-13 원장을 읽지 못하면 0으로 떨어뜨리지 않고 직전 값을 둔다', async () => {
    const store = new MemoryPartnerNoticeStore();
    put(store, { status: 'PENDING', createdAt: new Date(NOW - 90 * MIN) });
    put(store, { status: 'DEAD', createdAt: new Date(NOW - 3 * HOUR), finishedAt: new Date(NOW - HOUR) });
    let failing = false;
    const s = stage({
      backlog: async (now) => {
        if (failing) throw new Error('원장을 읽지 못했다(시험 주입)');
        return store.backlog(now);
      },
    });
    expect(await s.scrape()).toEqual(lines(5_400, 1));
    failing = true;
    s.at(NOW + MIN);
    expect(await s.scrape()).toEqual(lines(5_400, 1));
    expect(s.errors).toHaveLength(1);
    failing = false;
    s.at(NOW + 2 * MIN);
    expect(await s.scrape()).toEqual(lines(5_520, 1));
  });
});

describe('F-06-3 NOTICE N-T38 시작 조립', () => {
  // main.ts는 DB·Redis·gRPC까지 한꺼번에 띄우므로 이 저장소의 다른 조립 시험처럼 소스로 본다(shop-start-assembly.test.ts)
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');

  test('F-06-3 NOTICE N-T38 ③⑤ C-13 main.ts가 팬 워커와 같은 스위치로 파트너 워커를 켜고 끄며, 지표는 스위치와 상관없이 등록한다', () => {
    const got = /const (\w+) = process\.env\.PEAKET_NOTIFY_WORKER === 'off' \? undefined : service\.app\.get\(PartnerNotificationWorker\);/.exec(main);
    expect(got, 'main.ts가 PartnerNotificationWorker를 꺼내지 않는다').not.toBeNull();
    expect(main).toContain(`${got![1]}?.start();`);
    expect(main).toContain(`${got![1]}?.stop();`);
    expect(main).toMatch(/new PromPartnerNoticeSignals\([\s\S]{0,300}?\)\.register\(service\.metrics\.registry\)/);
  });
});
