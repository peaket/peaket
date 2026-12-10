// J-T26 ⑤⑥: 파트너 예매자 명단 보기·내려받기 접속기록은 ops 감사 저장소로 가는 사건 `audit.data-accessed`를
// core Outbox에 쓴다(소유자 결정 2026-11-16 OPEN[43], ADR-0278). core 표 attendee_export_audit에는 더 쓰지 않는다.
// - 사건 만들기(검사)는 트랜잭션을 열기 전에 하고, 내려받기는 이력(attendee_export)과 Outbox를 한 트랜잭션에 쓴다(Outbox가 마지막 문장).
// - 사건을 쓰지 못하면 명단·파일을 주지 않는다(fail-closed). 표시 이름은 사건에 싣지 않는다.
// 실제 PostgreSQL·Outbox 행은 test-int/export-access-outbox.int.test.ts가 본다.
import { type Database, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import { AttendeeExports, type ExportActor } from '../src/modules/export/application/attendee-exports.js';
import { DrizzleAttendeeExportStore } from '../src/modules/export/adapters/db/drizzle-export-store.js';
import { attendeeExport } from '../src/modules/export/adapters/db/schema.js';
import { MemoryActorNames, MemoryAttendeeExportStore, MemoryPartnerEventLookup } from '../src/modules/export/index.js';
import { jsonDataAccessedCodec } from '../src/modules/export/adapters/data-accessed-outbox.js';
import { downloadAccessEvent, listAccessEvent } from '../src/modules/export/domain/data-accessed.js';
import type { AttendeeExportRecord } from '../src/modules/export/domain/export.js';
import type { AttendeeSource, AttendeeViewRecord, BookersReauth } from '../src/modules/export/domain/ports.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const outboxMock = vi.hoisted(() => ({
  calls: [] as { tx: unknown; clock: unknown; messages: readonly { topic: string; key: string; payload: Uint8Array }[] }[],
  order: [] as string[],
  fail: false,
}));
vi.mock('@peaket/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@peaket/platform')>();
  return {
    ...actual,
    writeOutbox: async (tx: unknown, clock: unknown, messages: readonly { topic: string; key: string; payload: Uint8Array }[]) => {
      outboxMock.calls.push({ tx, clock, messages });
      outboxMock.order.push('outbox');
      if (outboxMock.fail) throw new Error('outbox-down');
      return messages.map(() => 'outbox-id');
    },
  };
});

const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const EVENT = randomUUID();
const OLD_EVENT = randomUUID();
const ACCOUNT = randomUUID();
const createdAt = new Date('2026-11-15T00:00:00Z');
const clock = fakeClock({ now: createdAt.getTime() });
const reauth: BookersReauth = { verify: async () => ({ accountId: ACCOUNT, factors: ['passkey'] }) };
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function twoRows(): AttendeeSource & { listed: number } {
  const s = {
    listed: 0,
    async list() {
      s.listed += 1;
      return {
        items: [
          { orderId: randomUUID(), eventId: EVENT, buyerName: '김민수', buyerPhone: '010-1234-5678', seatLabel: 'A-1', quantity: 1 },
          { orderId: randomUUID(), eventId: EVENT, buyerName: '이서', buyerPhone: '010-9876-5432', seatLabel: 'B-2', quantity: 2 },
        ],
        nextCursor: null,
      };
    },
    async count() {
      return { bookings: 7, tickets: 9 };
    },
  };
  return s;
}

const events = (): MemoryPartnerEventLookup => {
  const e = new MemoryPartnerEventLookup();
  e.add(TENANT, EVENT, 'LUMEN', new Date('2026-12-01T00:00:00Z'));
  e.add(TENANT, OLD_EVENT, '오래된 공연', new Date('2026-08-01T00:00:00Z'));
  return e;
};

const admin: ExportActor = { accountId: ACCOUNT, sessionId: 's-1', role: 'partner_admin', clientIp: '198.51.100.20' };

const record = (o: Partial<AttendeeExportRecord> = {}): AttendeeExportRecord => ({
  exportId: randomUUID(),
  promoterId: TENANT,
  eventId: EVENT,
  actorAccountId: ACCOUNT,
  actorDisplayName: '스텔라 관리자',
  actorRole: 'partner_admin',
  reason: '현장 명단 대조',
  format: 'CSV',
  count: 2,
  result: 'COMPLETED',
  createdAt,
  expiresAt: new Date(createdAt.getTime() + 30 * 24 * 60 * 60 * 1000),
  ...o,
});

const view = (o: Partial<AttendeeViewRecord> = {}): AttendeeViewRecord => ({
  auditId: '0190f3a1-7c2e-7a00-8000-0000000000aa',
  promoterId: TENANT,
  eventId: EVENT,
  actorAccountId: ACCOUNT,
  actorDisplayName: '파트너 관리자',
  actorRole: 'partner_admin',
  count: 2,
  filter: { limit: 50, cursor: 'c1' },
  createdAt,
  clientIp: '203.0.113.9',
  ...o,
});

interface FakeDb {
  db: Database;
  transactions: { options: unknown; tx: unknown }[];
  inserts: { table: unknown; values: Record<string, unknown> }[];
  order: string[];
}

/** Drizzle 가짜 db: transaction 옵션과 attendee_export 넣기를 모은다. Outbox는 writeOutbox 대역이 센다 */
function fakeDb(): FakeDb {
  const transactions: FakeDb['transactions'] = [];
  const inserts: FakeDb['inserts'] = [];
  const order = outboxMock.order;
  const db = {
    transaction: async (fn: (t: unknown) => Promise<unknown>, options: unknown) => {
      const tx = {
        insert: (table: unknown) => ({
          values: async (values: Record<string, unknown>) => {
            inserts.push({ table, values });
            order.push('insert');
          },
        }),
      };
      transactions.push({ options, tx });
      return fn(tx);
    },
  } as unknown as Database;
  return { db, transactions, inserts, order };
}

const app = (store: MemoryAttendeeExportStore, source: AttendeeSource = twoRows()): AttendeeExports =>
  new AttendeeExports({ store, attendees: source, events: events(), reauth, actors: new MemoryActorNames(), clock });

describe('J-T26 ⑤⑥ 접속기록 사건', () => {
  test('J-T26 ⑤ 명단 보기는 LIST 사건 하나를 Outbox에 쓴다', async () => {
    const store = new MemoryAttendeeExportStore();
    const page = await app(store).listAttendees(TENANT, EVENT, { limit: 50 }, { ...admin, clientIp: '203.0.113.7' });
    expect(page.items).toHaveLength(2);

    expect(store.events).toHaveLength(1);
    const { topic, key, value } = store.events[0]!;
    expect(topic).toBe('audit.data-accessed');
    expect(key).toBe(ACCOUNT);
    expect(value).toStrictEqual({
      eventKey: expect.stringMatching(UUID_V7),
      sourceService: 'core-svc',
      actorAccountId: ACCOUNT,
      actorRole: 'partner_admin',
      action: 'LIST',
      targetKind: 'ATTENDEE_LIST',
      promoterId: TENANT,
      eventId: EVENT,
      pageLimit: 50,
      targetCount: 2,
      sourceIp: '203.0.113.7',
      occurredAt: '2026-11-15T00:00:00.000Z',
    });
    // 받은 커서가 없으면 cursor 키를 두지 않고, 표시 이름은 싣지 않는다
    expect(value).not.toHaveProperty('cursor');
    expect(JSON.stringify(value)).not.toContain('파트너 관리자');
    expect(value.eventKey).not.toBe(TENANT);

    // 받은 커서가 있으면 원문 그대로 싣고, 사건마다 새 eventKey다
    await app(store).listAttendees(TENANT, EVENT, { limit: 50, cursor: 'c1' }, admin);
    const second = store.events[1]!.value;
    expect(second).toMatchObject({ pageLimit: 50, cursor: 'c1', targetCount: 2 });
    expect(second.eventKey).toMatch(UUID_V7);
    expect(second.eventKey).not.toBe(value.eventKey);
  });

  test('J-T26 ⑤ 사건을 쓰지 못하면 명단을 돌려주지 않는다', async () => {
    const store = new MemoryAttendeeExportStore();
    store.failNextEvent = new Error('outbox-down');
    const source = twoRows();
    await expect(app(store, source).listAttendees(TENANT, EVENT, { limit: 50 }, admin)).rejects.toThrow('outbox-down');
    expect(store.events).toHaveLength(0);
    expect(source.listed).toBe(1);
  });

  test('J-T26 ⑤ 사건 칸이 빠지면 Outbox를 건드리지 않고 실패한다', async () => {
    const bad: [string, () => unknown][] = [
      ['행위자 없음', () => listAccessEvent(view({ actorAccountId: '' }))],
      ['역할 없음', () => listAccessEvent(view({ actorRole: '' }))],
      ['회차 없음', () => listAccessEvent(view({ eventId: '' }))],
      ['IP 아님', () => listAccessEvent(view({ clientIp: 'abc' }))],
      ['건수 음수', () => listAccessEvent(view({ count: -1 }))],
      ['사유 빈 내려받기', () => downloadAccessEvent(record({ reason: '' }), { clientIp: '203.0.113.9' })],
      ['형식 없는 내려받기', () => downloadAccessEvent(record({ format: undefined as unknown as 'CSV' }), { clientIp: '203.0.113.9' })],
    ];
    for (const [what, fn] of bad) expect(fn, what).toThrow();
    // 오류 글에는 값(IP·계정 ID)을 싣지 않는다
    const messages = bad.map(([, fn]) => {
      try {
        fn();
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    });
    expect(messages.join(' ')).not.toContain('203.0.113.9');
    expect(messages.join(' ')).not.toContain(ACCOUNT);

    // 계약 생성 Zod로 한 번 더 보는 부호기도 계약 밖 사건을 거절한다
    expect(() => jsonDataAccessedCodec.encode({ ...listAccessEvent(view()), sourceIp: undefined as unknown as string })).toThrow();

    // 저장소는 사건을 만들다 실패하면 트랜잭션을 열지 않는다
    outboxMock.calls.length = 0;
    const f = fakeDb();
    const store = new DrizzleAttendeeExportStore(f.db, clock);
    await expect(store.recordView(view({ clientIp: 'abc' }))).rejects.toThrow();
    await expect(store.recordExport(record(), { clientIp: 'not-an-ip' })).rejects.toThrow();
    expect(f.transactions).toHaveLength(0);
    expect(outboxMock.calls).toHaveLength(0);
  });

  test('J-T26 ⑥ 내려받기는 이력과 DOWNLOAD 사건을 한 트랜잭션에 쓴다', async () => {
    outboxMock.calls.length = 0;
    outboxMock.order.length = 0;
    outboxMock.fail = false;
    const f = fakeDb();
    const r = record();
    await new DrizzleAttendeeExportStore(f.db, clock).recordExport(r, { clientIp: '203.0.113.9' });

    expect(f.transactions).toHaveLength(1);
    expect(f.transactions[0]!.options).toEqual({ tenantId: TENANT, accessMode: 'read write' });
    expect(f.inserts.map((i) => i.table)).toEqual([attendeeExport]);
    expect(f.inserts[0]!.values).toMatchObject({
      id: r.exportId,
      promoterId: TENANT,
      eventId: EVENT,
      actorAccountId: ACCOUNT,
      actorDisplayName: '스텔라 관리자',
      actorRole: 'partner_admin',
      reason: '현장 명단 대조',
      format: 'CSV',
      count: 2,
      result: 'COMPLETED',
      createdAt,
      expiresAt: r.expiresAt,
    });

    expect(outboxMock.calls).toHaveLength(1);
    expect(outboxMock.calls[0]!.tx).toBe(f.transactions[0]!.tx);
    expect(f.order).toEqual(['insert', 'outbox']);
    const msg = outboxMock.calls[0]!.messages[0]!;
    expect(msg.topic).toBe('audit.data-accessed');
    expect(msg.key).toBe(ACCOUNT);
    expect(JSON.parse(Buffer.from(msg.payload).toString('utf8'))).toStrictEqual({
      eventKey: r.exportId,
      sourceService: 'core-svc',
      actorAccountId: ACCOUNT,
      actorRole: 'partner_admin',
      action: 'DOWNLOAD',
      targetKind: 'ATTENDEE_LIST',
      promoterId: TENANT,
      eventId: EVENT,
      reason: '현장 명단 대조',
      format: 'CSV',
      targetCount: 2,
      sourceIp: '203.0.113.9',
      occurredAt: '2026-11-15T00:00:00.000Z',
    });
    // 옛 표(attendee_export_audit)에 쓰지 않는다
    expect(f.inserts.map((i) => String((i.table as { getTableName?: () => string }).getTableName?.()))).not.toContain('attendee_export_audit');
  });

  test('J-T26 ⑥ 사건 쓰기가 실패하면 이력도 남지 않고 파일을 주지 않는다', async () => {
    outboxMock.calls.length = 0;
    outboxMock.fail = true;
    try {
      const f = fakeDb();
      await expect(new DrizzleAttendeeExportStore(f.db, clock).recordExport(record(), { clientIp: '203.0.113.9' })).rejects.toThrow('outbox-down');
      expect(f.transactions).toHaveLength(1);

      // 메모리 저장소도 outbox 실패면 이력을 남기지 않는다(HTTP 경계는 export.test.ts가 본다)
      const store = new MemoryAttendeeExportStore();
      store.failNextEvent = new Error('outbox-down');
      await expect(app(store).create(TENANT, EVENT, admin, 'token', { reason: '감사 실패', format: 'CSV' })).rejects.toThrow('outbox-down');
      expect(store.rows).toHaveLength(0);
      expect(store.events).toHaveLength(0);
    } finally {
      outboxMock.fail = false;
    }
  });

  test('J-T26 ⑤ 명단을 보이지 않은 요청(404·410)과 행위자 없는 요청은 사건을 남기지 않는다', async () => {
    const store = new MemoryAttendeeExportStore();
    const app0 = app(store);
    await expect(app0.listAttendees(OTHER_TENANT, EVENT, { limit: 50 }, admin)).rejects.toMatchObject({ status: 404 });
    await expect(app0.listAttendees(TENANT, OLD_EVENT, { limit: 50 }, admin)).rejects.toMatchObject({ status: 410 });
    for (const actor of [undefined as unknown as ExportActor, { accountId: '', sessionId: 's-1', role: 'partner_admin', clientIp: '198.51.100.20' }]) {
      await expect(app0.listAttendees(TENANT, EVENT, { limit: 50 }, actor), JSON.stringify(actor ?? null)).rejects.toThrow();
    }
    expect(store.events).toHaveLength(0);
  });

  test('A2-19 R2 J-T26 ⑤⑥ 접속지를 정하지 못하면 원천을 읽지 않고 실패한다', async () => {
    for (const clientIp of ['', 'abc', '300.1.1.1']) {
      const actor: ExportActor = { ...admin, clientIp };
      const source = twoRows();
      const store = new MemoryAttendeeExportStore();
      const usecase = app(store, source);
      await expect(usecase.listAttendees(TENANT, EVENT, { limit: 50 }, actor), `보기 ${JSON.stringify(clientIp)}`).rejects.toThrow();
      await expect(usecase.create(TENANT, EVENT, actor, 'token', { reason: '접속지 없음', format: 'CSV' }), `내려받기 ${JSON.stringify(clientIp)}`).rejects.toThrow();
      expect(source.listed, clientIp).toBe(0);
      expect(store.events, clientIp).toHaveLength(0);
    }
  });
});

describe('J-T26 ⑤⑥ 접속기록 마이그레이션·보존', () => {
  test('J-T26 ⑤⑥ 0069는 core_partner에 Outbox 넣기와 시퀀스 사용만 준다', () => {
    const sql = read('migrations/0069_outbox_partner_grant.sql');
    const grants = sql.match(/GRANT[^;]+;/g) ?? [];
    expect(grants).toHaveLength(2);
    expect(grants[0]).toMatch(/GRANT INSERT ON "outbox" TO core_partner/);
    expect(grants[1]).toMatch(/GRANT USAGE ON SEQUENCE "outbox_seq" TO core_partner/);
    expect(sql).not.toMatch(/SELECT|UPDATE|DELETE/i);
    const journal = JSON.parse(read('migrations/meta/_journal.json')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries.find((e) => e.idx === 69)?.tag).toBe('0069_outbox_partner_grant');
  });

  test('J-T26 ⑤⑥ 접속기록 보존 끝은 접근한 때 + 2년(UTC 달력)이다', async () => {
    const { accessLogRetainUntil } = await import('../src/modules/export/domain/export.js');
    expect(accessLogRetainUntil(new Date('2026-11-15T00:00:00Z')).toISOString()).toBe('2028-11-15T00:00:00.000Z');
    expect(accessLogRetainUntil(new Date('2028-02-29T12:00:00Z')).toISOString()).toBe('2030-03-01T12:00:00.000Z');
  });
});
