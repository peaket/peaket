// J-T26 ⑤⑥(실제 PostgreSQL 18): 파트너 예매자 명단 보기·내려받기 접속기록이 core Outbox 사건 `audit.data-accessed`로
// 나가고, core 표 `attendee_export_audit`에는 더 쓰지 않는 것을 본다(소유자 결정 2026-11-16 OPEN[43], ADR-0278).
// 내려받기는 이력(attendee_export)과 Outbox가 한 트랜잭션이라 Outbox 쓰기가 실패하면(트리거로 넣는다) 이력도 남지 않는다.
// 저장은 운영과 같은 파트너 DB 역할(core_partner, 행 보안)로 하고, 확인은 관리자 풀의 직접 SQL로 읽는다.
import 'reflect-metadata';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleAttendeeExportStore } from '../src/modules/export/adapters/db/drizzle-export-store.js';
import type { AttendeeExportRecord } from '../src/modules/export/domain/export.js';
import type { AttendeeViewRecord } from '../src/modules/export/domain/ports.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

let pg: PostgresContainer;
let admin: Database;
let partner: Database;
const A = randomUUID();
const B = randomUUID();
const EVENT = randomUUID();
const ACCOUNT = randomUUID();
const createdAt = new Date('2026-11-15T00:00:00Z');
const clock = fakeClock({ now: createdAt.getTime() });

const record = (o: Partial<AttendeeExportRecord> = {}): AttendeeExportRecord => ({
  exportId: randomUUID(),
  promoterId: A,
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
  auditId: randomUUID(),
  promoterId: A,
  eventId: EVENT,
  actorAccountId: ACCOUNT,
  actorDisplayName: '파트너 관리자',
  actorRole: 'partner_admin',
  count: 49,
  filter: { limit: 50, cursor: 'opaque-c' },
  createdAt,
  clientIp: '198.51.100.30',
  ...o,
});

interface OutboxRow {
  topic: string;
  msg_key: string;
  payload: Buffer;
}

const outboxOf = async (topic: string, key: string, afterSeq: string): Promise<OutboxRow[]> =>
  (
    await admin.pool.query<OutboxRow>(
      'select topic, msg_key, payload from outbox where topic = $1 and msg_key = $2 and seq > $3::bigint order by seq',
      [topic, key, afterSeq],
    )
  ).rows;

const maxSeq = async (): Promise<string> => String((await admin.pool.query<{ s: string | null }>('select max(seq)::text as s from outbox')).rows[0]?.s ?? '0');

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-export-outbox-admin', max: 2 });
  // Outbox 일 파티션은 마이그레이션 뒤 실행기가 실제 시계로 만든다(docs/devops.md §7.2, docs/data.md Outbox 일 파티션). 시험은 가짜 시계 날의 파티션을 따로 만든다
  await ensureOutboxPartitions(admin, clock);
  partner = await loginFor(admin, pg, 'core_partner_export_outbox', 'core_partner', 2);
});
afterAll(async () => {
  await partner?.close();
  await admin?.close();
  pg?.stop();
});

describe('J-T26 ⑤⑥ core Outbox 접속기록(실제 DB)', () => {
  test('J-T26 ⑤⑥ core_partner로 Outbox에 넣을 수 있고 읽거나 고치거나 지우지는 못한다', async () => {
    const grants = (
      await admin.pool.query<{ insert: boolean; select: boolean; update: boolean; delete: boolean; seq: boolean }>(
        `select has_table_privilege('core_partner', 'outbox', 'INSERT') as insert,
                has_table_privilege('core_partner', 'outbox', 'SELECT') as select,
                has_table_privilege('core_partner', 'outbox', 'UPDATE') as update,
                has_table_privilege('core_partner', 'outbox', 'DELETE') as delete,
                has_sequence_privilege('core_partner', 'outbox_seq', 'USAGE') as seq`,
      )
    ).rows[0]!;
    expect(grants).toEqual({ insert: true, select: false, update: false, delete: false, seq: true });

    await expect(partner.db.execute(sql`select count(*) from outbox`)).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(partner.db.execute(sql`update outbox set sent_at = now() where false`)).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(partner.db.execute(sql`delete from outbox where false`)).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  test('J-T26 ⑤ 명단 보기는 LIST 사건 한 줄을 Outbox에 쓰고 attendee_export_audit에는 쓰지 않는다', async () => {
    const before = await maxSeq();
    const v = view();
    await new DrizzleAttendeeExportStore(partner, clock).recordView(v);

    const rows = await outboxOf('audit.data-accessed', ACCOUNT, before);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.msg_key).toBe(ACCOUNT);
    expect(JSON.parse(rows[0]!.payload.toString('utf8'))).toStrictEqual({
      eventKey: v.auditId,
      sourceService: 'core-svc',
      actorAccountId: ACCOUNT,
      actorRole: 'partner_admin',
      action: 'LIST',
      targetKind: 'ATTENDEE_LIST',
      promoterId: A,
      eventId: EVENT,
      pageLimit: 50,
      cursor: 'opaque-c',
      targetCount: 49,
      sourceIp: '198.51.100.30',
      occurredAt: '2026-11-15T00:00:00.000Z',
    });
    expect((await admin.pool.query('select 1 from attendee_export_audit where id = $1', [v.auditId])).rows).toHaveLength(0);
  });

  test('J-T26 ⑥ 내려받기는 이력과 DOWNLOAD 사건을 한 트랜잭션에 쓴다', async () => {
    const before = await maxSeq();
    const r = record();
    await new DrizzleAttendeeExportStore(partner, clock).recordExport(r, { clientIp: '2001:db8::5' });

    expect((await admin.pool.query('select count(*)::int as n from attendee_export where id = $1', [r.exportId])).rows[0].n).toBe(1);
    const rows = await outboxOf('audit.data-accessed', ACCOUNT, before);
    expect(rows).toHaveLength(1);
    const payload = JSON.parse(rows[0]!.payload.toString('utf8')) as Record<string, unknown>;
    expect(payload).toMatchObject({ eventKey: r.exportId, action: 'DOWNLOAD', targetCount: 2, reason: '현장 명단 대조', format: 'CSV', sourceIp: '2001:db8::5' });
    expect(payload).not.toHaveProperty('cursor');
    expect((await admin.pool.query('select 1 from attendee_export_audit where id = $1', [r.exportId])).rows).toHaveLength(0);
  });

  test('J-T26 ⑥ Outbox 쓰기가 실패하면 attendee_export도 남지 않는다', async () => {
    const r = record();
    // Outbox 넣기 실패는 outbox BEFORE INSERT 트리거로 넣고 끝에 지운다(일 파티션은 실행기가 실제 시계로 만들어 '먼 날' 꼴은 날짜에 기댄다)
    await admin.pool.query(`CREATE OR REPLACE FUNCTION cifix2_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'cifix2 outbox down'; END $$`);
    await admin.pool.query('CREATE TRIGGER cifix2_fail_outbox BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION cifix2_fail_outbox()');
    let err: unknown;
    try {
      err = await new DrizzleAttendeeExportStore(partner, clock).recordExport(r, { clientIp: '198.51.100.30' }).then(() => undefined, (e: unknown) => e);
    } finally {
      await admin.pool.query('DROP TRIGGER IF EXISTS cifix2_fail_outbox ON outbox');
    }
    // 던진 까닭이 그 Outbox 실패다(다른 오류로 던져도 통과하지 않게 원인 사슬의 글을 본다)
    const chain: string[] = [];
    for (let e = err; e instanceof Error; e = (e as { cause?: unknown }).cause) chain.push(e.message);
    expect(chain.join(' <- ')).toMatch(/cifix2 outbox down/);
    expect((await admin.pool.query('select count(*)::int as n from attendee_export where id = $1', [r.exportId])).rows[0].n).toBe(0);
  });

  test('J-T26 ⑤⑥ core_partner는 다른 테넌트 맥락에서도 Outbox에 넣는다(테넌트 옵션은 이력·조회에만 듣는다)', async () => {
    const before = await maxSeq();
    await new DrizzleAttendeeExportStore(partner, clock).recordView(view({ promoterId: B, actorAccountId: randomUUID() }));
    const other = await admin.pool.query<{ n: number }>("select count(*)::int as n from outbox where topic = 'audit.data-accessed' and seq > $1::bigint", [before]);
    expect(other.rows[0]!.n).toBe(1);
  });
});
