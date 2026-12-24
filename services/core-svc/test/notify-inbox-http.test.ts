// F-06-10 N-T33: 알림함 목록·커서·안 읽은 수·하나 읽음·남의 항목 404·401·개인정보 비노출(core-svc notify).
// 정본: docs/features/notify.md §4.11, docs/api/openapi.yaml listNotifications·createNotificationRead, ADR-0390.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  MemoryNotificationInboxStore,
  type NotificationInboxCategory,
  type NotificationInboxRecord,
  type Vars,
} from '../src/modules/notify/index.js';
import { FakeIdentity, NOW_MS, fan, quiet } from './support.js';

const store = new MemoryNotificationInboxStore();
const clock = fakeClock({ now: NOW_MS });
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, notify: { fanNotify: { inboxStore: store } } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});

let sequence = 0;
/** 알림함 행 하나를 심는다. 시각이 같지 않게 순서를 주고, logicalKey는 시험이 정한다 */
const seed = async (o: {
  accountId: string;
  kind?: string;
  category?: NotificationInboxCategory;
  createdAt?: Date;
  vars?: Vars;
  logicalKey?: string;
  targetRef?: string | null;
  templateVersion?: string;
  readAt?: Date | null;
  /** 같은 논리 키를 다시 넣는 시험은 false를 준다 */
  expectedCreated?: boolean;
}): Promise<NotificationInboxRecord> => {
  sequence += 1;
  const id = randomUUID();
  const record: NotificationInboxRecord = {
    id,
    accountId: o.accountId,
    logicalKey: o.logicalKey ?? `${o.kind ?? 'BOOKING_CONFIRMED'}:${randomUUID()}:${o.accountId}`,
    kind: o.kind ?? 'BOOKING_CONFIRMED',
    category: o.category ?? 'BOOKING',
    targetRef: o.targetRef ?? null,
    vars: o.vars ?? {},
    templateVersion: o.templateVersion ?? 'v1',
    createdAt: o.createdAt ?? new Date(NOW_MS + sequence * 1_000),
    readAt: o.readAt ?? null,
  };
  const made = await store.insert(record);
  expect(made).toEqual({ created: o.expectedCreated ?? true });
  return record;
};

const list = (accountId: string, query = '') => svc.http.inject({ method: 'GET', url: `/v1/notifications${query}`, headers: fan(accountId) });
const read = (accountId: string, notificationId: string) =>
  svc.http.inject({ method: 'POST', url: `/v1/notifications/${notificationId}/read`, headers: fan(accountId) });
const unreadCount = (accountId: string) => svc.http.inject({ method: 'GET', url: '/v1/notification-unread-count', headers: fan(accountId) });
const readAll = (accountId: string) => svc.http.inject({ method: 'POST', url: '/v1/notification-read-all', headers: fan(accountId) });
const body = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const itemsOf = (r: { payload: string }) => body(r).items as { notificationId: string; category: string; title: string; body: string; url: string | null; createdAt: string; readAt: string | null }[];
const rowOf = (id: string): NotificationInboxRecord => [...store.rows.values()].find((r) => r.id === id)!;

describe('N-T33 알림함 목록', () => {
  test('N-T33 ① 본인 것만 최근 순으로 주고 커서로 다음 장을 잇는다', async () => {
    const account = randomUUID();
    const other = randomUUID();
    const made = [0, 1, 2, 3, 4].map((i) => {
      const row = { accountId: account, createdAt: new Date(NOW_MS + i * 1_000), category: i % 2 === 0 ? ('BOOKING' as const) : ('PAYMENT' as const) };
      return row;
    });
    const rows = await Promise.all(made.map((o) => seed(o)));
    await seed({ accountId: other, createdAt: new Date(NOW_MS + 99_000) });

    const first = await list(account, '?limit=2');
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    const page1 = body(first);
    expect(itemsOf(first).map((i) => i.notificationId)).toEqual([rows[4]!.id, rows[3]!.id]);
    expect(page1.nextCursor).toEqual(expect.any(String));
    expect(page1.unreadCount).toBe(5);

    const second = await list(account, `?limit=2&cursor=${encodeURIComponent(String(page1.nextCursor))}`);
    expect(second.statusCode).toBe(200);
    expect(itemsOf(second).map((i) => i.notificationId)).toEqual([rows[2]!.id, rows[1]!.id]);
    expect(body(second).unreadCount).toBe(5);

    const third = await list(account, `?limit=2&cursor=${encodeURIComponent(String(body(second).nextCursor))}`);
    expect(itemsOf(third).map((i) => i.notificationId)).toEqual([rows[0]!.id]);
    expect(body(third).nextCursor).toBeNull();
    expect(itemsOf(third).every((i) => i.notificationId !== undefined)).toBe(true);
  });

  test('N-T33 ② 분류·안 읽음 거르기와 안 읽은 수를 지키고, 잘못된 조건은 400이다', async () => {
    const account = randomUUID();
    const booking = await seed({ accountId: account, category: 'BOOKING' });
    const payment = await seed({ accountId: account, category: 'PAYMENT' });
    const security = await seed({ accountId: account, category: 'SECURITY', readAt: new Date(NOW_MS) });
    const ad = await seed({ accountId: account, category: 'AD' });

    const filtered = await list(account, '?category=PAYMENT,SECURITY');
    expect(filtered.statusCode).toBe(200);
    expect(itemsOf(filtered).map((i) => i.notificationId)).toEqual([security.id, payment.id]);
    // unreadCount는 거르기와 상관없이 그 계정의 안 읽은 항목 수다
    expect(body(filtered).unreadCount).toBe(3);

    const unread = await list(account, '?unreadOnly=true');
    expect(itemsOf(unread).map((i) => i.notificationId)).toEqual([ad.id, payment.id, booking.id]);
    expect(body(unread).unreadCount).toBe(3);

    const both = await list(account, '?unreadOnly=true&category=BOOKING');
    expect(itemsOf(both).map((i) => i.notificationId)).toEqual([booking.id]);

    const unknown = await list(account, '?category=NOPE');
    expect(unknown.statusCode).toBe(400);
    expect(String(body(unknown).type)).toMatch(/invalid-category$/);

    const emptyCategory = await list(account, '?category=');
    expect(emptyCategory.statusCode).toBe(400);

    const badCursor = await list(account, '?cursor=not-a-cursor');
    expect(badCursor.statusCode).toBe(400);
    expect(String(body(badCursor).type)).toMatch(/invalid-cursor$/);

    // 날짜가 담지 못하는 큰 시각도 500이 아니라 400이다
    const farCursor = Buffer.from(`v1:${Number.MAX_SAFE_INTEGER}:${randomUUID()}`).toString('base64url');
    expect((await list(account, `?cursor=${farCursor}`)).statusCode).toBe(400);

    const bigLimit = await list(account, '?limit=51');
    expect(bigLimit.statusCode).toBe(400);
    expect(String(body(bigLimit).type)).toMatch(/invalid-limit$/);
  });

  test('N-T33 ② 안 읽은 수는 읽음 표시 뒤 줄고 거른 목록과도 맞는다', async () => {
    const account = randomUUID();
    const first = await seed({ accountId: account });
    await seed({ accountId: account });
    await seed({ accountId: account });

    expect(body(await list(account)).unreadCount).toBe(3);
    expect((await read(account, first.id)).statusCode).toBe(204);
    expect(body(await list(account)).unreadCount).toBe(2);
    expect(itemsOf(await list(account, '?unreadOnly=true'))).toHaveLength(2);
  });
});

describe('N-T33 알림함 읽음', () => {
  test('N-T33 ③ 하나 읽음은 204·멱등이고 첫 읽은 시각을 지킨다', async () => {
    const account = randomUUID();
    const row = await seed({ accountId: account });

    const first = await read(account, row.id);
    expect(first.statusCode).toBe(204);
    expect(first.headers['cache-control']).toBe('private, no-store');
    const firstReadAt = rowOf(row.id).readAt;
    expect(firstReadAt).toEqual(new Date(clock.now()));

    // 두 번째 요청이 와도 읽은 시각은 처음 값 그대로다
    clock.advance(60_000);
    const again = await read(account, row.id);
    expect(again.statusCode).toBe(204);
    expect(rowOf(row.id).readAt).toEqual(firstReadAt);
    clock.advance(-60_000);

    const page = itemsOf(await list(account));
    expect(page[0]).toMatchObject({ notificationId: row.id, readAt: firstReadAt!.toISOString() });
  });

  test('N-T33 ④ 남의 항목·없는 항목은 404이고 남의 행은 바뀌지 않는다', async () => {
    const owner = randomUUID();
    const stranger = randomUUID();
    const row = await seed({ accountId: owner });

    const others = await read(stranger, row.id);
    expect(others.statusCode).toBe(404);
    expect(others.headers['cache-control']).toBe('private, no-store');
    expect(String(body(others).type)).toMatch(/notification-not-found$/);
    expect(rowOf(row.id).readAt).toBeNull();

    const missing = await read(owner, randomUUID());
    expect(missing.statusCode).toBe(404);
    expect(String(body(missing).type)).toMatch(/notification-not-found$/);
  });

  test('N-T33 ⑤ 로그인하지 않은 목록·읽음 요청은 401이다', async () => {
    const anonymousList = await svc.http.inject({ method: 'GET', url: '/v1/notifications' });
    expect(anonymousList.statusCode).toBe(401);
    const anonymousRead = await svc.http.inject({ method: 'POST', url: `/v1/notifications/${randomUUID()}/read` });
    expect(anonymousRead.statusCode).toBe(401);
  });
});

describe('N-T33 알림함 개인정보·보존 칸', () => {
  test('N-T33 ⑥ 응답의 제목·본문은 문안으로 만들고, 변수에 섞인 주소·전화번호·본문 원문은 싣지 않는다', async () => {
    const account = randomUUID();
    const secretBody = '예매 확정 본문 원문입니다';
    const row = await seed({
      accountId: account,
      kind: 'BOOKING_CONFIRMED',
      category: 'BOOKING',
      targetRef: randomUUID(),
      templateVersion: 'v1',
      vars: {
        productionName: '겨울 콘서트',
        eventStartsAt: '2026-12-24T10:00:00.000Z',
        venueName: '피켓홀',
        seatSummary: 'A구역 2매',
        amount: 110_000,
        bookingNoLast4: '1234',
        orderId: randomUUID(),
        // 아래 셋은 정본 §12 허용 목록 밖이다. 저장소에 섞여 있어도 응답으로 나가면 안 된다
        address: '서울특별시 중구 세종대로 1',
        phone: '010-1234-5678',
        email: 'fan@example.com',
        body: secretBody,
      },
    });

    const r = await list(account);
    expect(r.statusCode).toBe(200);
    const item = itemsOf(r)[0]!;
    expect(item.notificationId).toBe(row.id);
    expect(item.title).toContain('겨울 콘서트');
    expect(item.body).toContain('A구역 2매');
    expect(item.url).toBe('/my/tickets');
    expect(item).not.toHaveProperty('vars');
    const text = JSON.stringify(item);
    for (const leak of ['서울특별시 중구 세종대로 1', '010-1234-5678', 'fan@example.com', secretBody]) {
      expect(text).not.toContain(leak);
    }
  });

  test('N-T33 ⑦ 논리 키가 같으면 한 항목이고, 보존에 필요한 칸을 그대로 둔다', async () => {
    const account = randomUUID();
    const logicalKey = `BOOKING_CONFIRMED:${randomUUID()}:CONFIRMED:${account}`;
    const createdAt = new Date(NOW_MS - 30 * 24 * 60 * 60 * 1_000);
    const first = await seed({ accountId: account, logicalKey, createdAt, targetRef: 'order-1', templateVersion: 'v3' });
    const duplicate = await seed({ accountId: account, logicalKey, createdAt: new Date(NOW_MS), targetRef: 'order-1', templateVersion: 'v3', expectedCreated: false });

    expect(await store.insert(first)).toEqual({ created: false });
    expect([...store.rows.values()].filter((r) => r.accountId === account)).toHaveLength(1);
    const stored = rowOf(first.id);
    expect(stored).toMatchObject({ logicalKey, targetRef: 'order-1', templateVersion: 'v3', createdAt, readAt: null });
    expect(duplicate.id).not.toBe(first.id);

    const page = itemsOf(await list(account));
    expect(page[0]!.createdAt).toBe(createdAt.toISOString());
    expect(page[0]!.readAt).toBeNull();

    expect((await read(account, first.id)).statusCode).toBe(204);
    expect(rowOf(first.id).createdAt).toEqual(createdAt);
    expect(rowOf(first.id).readAt).not.toBeNull();
  });
});

describe('N-T33 알림함 안 읽은 수·모두 읽음', () => {
  test('N-T33 ⑧ 안 읽은 수는 본인 것의 read_at IS NULL만 센다', async () => {
    const account = randomUUID();
    const other = randomUUID();
    await seed({ accountId: account });
    await seed({ accountId: account });
    const alreadyRead = await seed({ accountId: account, readAt: new Date(NOW_MS) });
    await seed({ accountId: other });

    const mine = await unreadCount(account);
    expect(mine.statusCode).toBe(200);
    expect(mine.headers['cache-control']).toBe('private, no-store');
    expect(body(mine)).toEqual({ count: 2 });
    expect(body(await unreadCount(other))).toEqual({ count: 1 });
    expect(rowOf(alreadyRead.id).readAt).toEqual(new Date(NOW_MS));

    // 목록의 unreadCount와 같은 값이다
    expect(body(await list(account)).unreadCount).toBe(2);
  });

  test('N-T33 ⑨ 모두 읽음은 본인 것만 바꾸고 응답은 204, no-store다', async () => {
    const account = randomUUID();
    const oldRead = await seed({ accountId: account, readAt: new Date(NOW_MS - 1_000) });
    const unread1 = await seed({ accountId: account });
    const unread2 = await seed({ accountId: account });

    const r = await readAll(account);
    expect(r.statusCode).toBe(204);
    expect(r.headers['cache-control']).toBe('private, no-store');
    expect(body(await unreadCount(account))).toEqual({ count: 0 });
    expect(itemsOf(await list(account, '?unreadOnly=true'))).toEqual([]);
    expect(rowOf(unread1.id).readAt).toEqual(new Date(clock.now()));
    expect(rowOf(unread2.id).readAt).toEqual(new Date(clock.now()));
    expect(rowOf(oldRead.id).readAt).toEqual(new Date(NOW_MS - 1_000));
  });

  test('N-T33 ⑩ 모두 읽음을 두 번 불러도 첫 읽은 시각을 지킨다', async () => {
    const account = randomUUID();
    const row = await seed({ accountId: account });
    const before = clock.now();

    expect((await readAll(account)).statusCode).toBe(204);
    const firstReadAt = rowOf(row.id).readAt;
    expect(firstReadAt).toEqual(new Date(before));

    clock.advance(60_000);
    expect((await readAll(account)).statusCode).toBe(204);
    expect(rowOf(row.id).readAt).toEqual(firstReadAt);
    expect(body(await unreadCount(account))).toEqual({ count: 0 });
    clock.advance(-60_000);
  });

  test('N-T33 ⑪ 남의 계정 안 읽은 행은 그대로 둔다', async () => {
    const me = randomUUID();
    const other = randomUUID();
    const mine = await seed({ accountId: me });
    const theirs = await seed({ accountId: other });

    expect((await readAll(me)).statusCode).toBe(204);
    expect(rowOf(mine.id).readAt).not.toBeNull();
    expect(rowOf(theirs.id).readAt).toBeNull();
    expect(body(await unreadCount(other))).toEqual({ count: 1 });
  });

  test('N-T33 ⑫ 로그인하지 않은 안 읽은 수·모두 읽음 요청은 401이다', async () => {
    const anonymousCount = await svc.http.inject({ method: 'GET', url: '/v1/notification-unread-count' });
    expect(anonymousCount.statusCode).toBe(401);
    const anonymousReadAll = await svc.http.inject({ method: 'POST', url: '/v1/notification-read-all' });
    expect(anonymousReadAll.statusCode).toBe(401);
  });
});
