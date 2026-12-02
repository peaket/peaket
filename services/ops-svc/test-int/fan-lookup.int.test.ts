// F-06-5 팬 조회 가림 열람의 접속기록이 실제 ops DB의 admin_data_access 행과 불변 감사 체인에 남는지 본다(PostgreSQL).
// 정본: openapi createOpsFanUnmasking(응답 전에 admin_data_access(action VIEW_UNMASKED, target_kind FAN_PROFILE)를 남기고, 실패하면 503),
// docs/data.md admin_data_access·audit_chain(체인 payload는 행 해시만, 접속지 원문은 행에만),
// docs/security/data-classification.md '관리자 시스템 접속기록', docs/features/control-tower.md C-T19.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createDatabase, createHotRedis, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import {
  ADMIN_DATA_ACCESS_RECORD_TYPE,
  DrizzleAdminDataAccessStore,
  DrizzleAuditChain,
  accessLogRetainUntil,
  adminDataAccessRowSha256,
  type AdminDataAccessRow,
} from '../src/modules/audit/index.js';
import { DrizzleFanRestrictions, DrizzleOpsFanCases, MemoryFanLookupSource, RedisUnmaskDailyCounter, unmaskDailyKey, type FanSeed } from '../src/modules/fan-lookup/index.js';
import { FakeIdentity } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey } from './valkey.js';

const NOW = Date.parse('2026-12-02T05:00:00.000Z');
const A = '0194f065-0000-7000-8000-0000000000aa';
const REASON = '분쟁 접수 #123 확인';

const seed: FanSeed = {
  accountId: A,
  memberCode: 'PK7-42Q9',
  nickname: '가온',
  status: 'ACTIVE',
  name: '김테스트',
  phone: '+821000005678',
  email: 'fan-looking@example.test',
  orders: [{ orderId: 'order-1', orderNo: '2026120200001', kind: 'TICKET', eventId: 'event-1', title: '가짜 공연', status: 'CONFIRMED', amount: 120_000, orderedAt: '2026-12-01T10:00:00.000Z', buyerName: '김테스트', buyerPhone: '+821000005678' }],
};

let container: PostgresContainer | undefined;
let database: Database;
let raw: pg.Client;

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f065-${process.pid}` });
  await migrateOps(container.url);
  database = createDatabase({ url: container.url, applicationName: 'ops-svc-f065-int', max: 4 });
  raw = new pg.Client({ connectionString: container.url });
  await raw.connect();
});

afterAll(async () => {
  await raw?.end().catch(() => undefined);
  await database?.close();
  container?.stop();
});

describe('F-06-5 ④ 가림 열람 접속기록(PostgreSQL)', () => {
  test('F-06-5 ④ 열람은 원문을 주기 전에 admin_data_access 행 하나와 ADMIN_DATA_ACCESS_RECORDED 체인 한 줄을 한 트랜잭션에 남기고, 체인에는 행 해시만 둔다 [ASVS v5.0.0-16.3.2]', async () => {
    const clock = fakeClock({ now: NOW });
    const identity = new FakeIdentity();
    const me = identity.ops('cs_lead');
    const source = new MemoryFanLookupSource([seed]);
    const logs = new Writable({ write(_c, _e, cb) { cb(); } });
    const svc = await createService({
      name: 'ops-svc',
      module: AppModule.register({
        database,
        background: false,
        fanLookup: { accounts: source, orders: source.orders, tickets: source.tickets, transfers: source.transfers, queue: source.queue, cases: source.cases },
      }),
      env: { PEAKET_ENV: 'ci' },
      clock,
      logDestination: logs,
      adminAuthz: identity,
    });
    try {
      const r = await svc.http.inject({
        method: 'POST',
        url: `/v1/ops/fans/${A}/unmaskings`,
        headers: { ...me, 'content-type': 'application/json' },
        payload: JSON.stringify({ fields: ['NAME', 'PHONE'], reason: REASON }),
      });
      expect(r.statusCode).toBe(200);

      const access = await raw.query('select * from admin_data_access');
      expect(access.rowCount).toBe(1);
      const row = access.rows[0]!;
      expect(row).toMatchObject({
        admin_account_id: me['x-user-id'],
        actor_role: 'cs_lead',
        promoter_id: null,
        action: 'VIEW_UNMASKED',
        target_kind: 'FAN_PROFILE',
        event_id: null,
        reason: REASON,
        target_count: 2,
        format: null,
        source_service: 'ops-svc',
      });
      expect(row.source_ip).toMatch(/^[0-9a-f.:]+$/i);
      expect(row.filter).toMatchObject({ targetAccountId: A, fields: ['NAME', 'PHONE'] });
      expect(new Date(row.occurred_at).getTime()).toBe(NOW);
      expect(new Date(row.recorded_at).getTime()).toBe(NOW);
      expect(new Date(row.retain_until).getTime()).toBe(accessLogRetainUntil(NOW));

      const chainRows = await raw.query('select record_type, record_id, record_json from audit_chain where record_type = $1', [ADMIN_DATA_ACCESS_RECORD_TYPE]);
      expect(chainRows.rowCount).toBe(1);
      const chainRow = chainRows.rows[0]!;
      const json = typeof chainRow.record_json === 'string' ? (JSON.parse(chainRow.record_json) as Record<string, unknown>) : chainRow.record_json;
      expect(json).toMatchObject({ recordType: ADMIN_DATA_ACCESS_RECORD_TYPE, recordId: row.id, at: '2026-12-02T05:00:00.000Z' });
      expect(Object.keys(json.payload as Record<string, unknown>)).toEqual(['rowSha256']);
      const rowForHash: AdminDataAccessRow = {
        id: row.id,
        adminAccountId: row.admin_account_id,
        actorRole: row.actor_role,
        promoterId: null,
        action: 'VIEW_UNMASKED',
        targetKind: 'FAN_PROFILE',
        eventId: null,
        filter: row.filter,
        occurredAtMs: NOW,
        reason: REASON,
        targetCount: 2,
        format: null,
        sourceIp: row.source_ip,
        sourceService: 'ops-svc',
        recordedAtMs: NOW,
        retainUntilMs: accessLogRetainUntil(NOW),
      };
      expect((json.payload as { rowSha256: string }).rowSha256).toBe(adminDataAccessRowSha256(rowForHash));
      const text = JSON.stringify(json);
      for (const rawValue of ['김테스트', '+821000005678', 'fan-looking@example.test', row.source_ip, REASON, A]) expect(text).not.toContain(rawValue);

      const head = await raw.query('select last_hash from audit_chain_head');
      expect(Buffer.from(head.rows[0]?.last_hash as Buffer).toString('hex')).toMatch(/^[0-9a-f]{64}$/);

      // 체인 검증의 원본 대조는 지금 행의 해시를 다시 계산해 맞춘다. 행을 고치면 찾아낸다
      const chain = new DrizzleAuditChain(database);
      const [entry] = await chain.entriesBetween(1, 999);
      expect(await chain.sourceMatches(entry!)).toBe(true);
      await raw.query('update admin_data_access set source_ip = $1::inet where id = $2::uuid', ['198.51.100.9', row.id]);
      expect(await chain.sourceMatches(entry!)).toBe(false);

      // FR-064 매일 탐지·월 점검이 읽는 면은 [시작, 끝)이다
      const store = new DrizzleAdminDataAccessStore(database);
      expect((await store.between(NOW, NOW + 1)).map((x) => x.id)).toEqual([row.id]);
      expect(await store.between(NOW + 1, NOW + 2)).toEqual([]);

      // 2026-12-03 이전 팬 열람 기록(행 없이 체인에만 있던 과도기)은 원본 대조 대상이 아니다
      await chain.append({
        recordType: ADMIN_DATA_ACCESS_RECORD_TYPE,
        recordId: '0194f065-0000-7000-8000-0000000000ff',
        payload: { action: 'VIEW_UNMASKED', targetKind: 'FAN_PROFILE', targetAccountId: A, fields: ['NAME'], targetCount: 1, reason: REASON, occurredAt: '2026-12-02T05:00:00.000Z' },
        nowMs: NOW,
      });
      const legacy = (await chain.entriesBetween(2, 2))[0]!;
      expect(await chain.sourceMatches(legacy)).toBe(true);
    } finally {
      await svc.close();
    }
  });
});

describe('F-06-5 ⑤ 문의·건과 예매 제한 읽기(PostgreSQL)', () => {
  test('F-06-5 ⑤ core 문의 ID와 verification_case.account_id로 그 계정의 건만 고르고, 조사 소명은 빼며, 지금 ACTIVE 예매 제한을 읽는다 [ASVS v5.0.0-8.2.2]', async () => {
    const inquiryId = '0194f065-0000-7000-8000-0000000000d1';
    const inquiryCase = '0194f065-0000-7000-8000-0000000000e1';
    const appealCase = '0194f065-0000-7000-8000-0000000000e2';
    const hiddenCase = '0194f065-0000-7000-8000-0000000000e3';
    const restrictionId = '0194f065-0000-7000-8000-0000000000f1';
    await raw.query(
      `insert into cs_case (id, kind, target_ref, status, category, created_at, updated_at) values
         ($1::uuid, 'INQUIRY', $2, 'OPEN', 'ACCOUNT', $5::timestamptz, $5::timestamptz),
         ($3::uuid, 'VERIFICATION_APPEAL', 'appeal-1', 'OPEN', '', $5::timestamptz, $5::timestamptz),
         ($4::uuid, 'APPEAL', 'appeal-2', 'OPEN', 'FRAUD_CASE', $5::timestamptz, $5::timestamptz)`,
      [inquiryCase, inquiryId, appealCase, hiddenCase, '2026-12-01T00:00:00.000Z'],
    );
    await raw.query(`insert into verification_case (id, case_id, account_id, status, created_at, updated_at) values ($1::uuid, $2::uuid, $3::uuid, 'PENDING', $4::timestamptz, $4::timestamptz)`, [
      '0194f065-0000-7000-8000-0000000000f2',
      appealCase,
      A,
      '2026-12-01T00:00:00.000Z',
    ]);
    await raw.query(
      `insert into booking_restriction (id, account_id, reason_code, starts_at, ends_at, appeal_due_at, status, version)
       values ($1::uuid, $2::uuid, 'FRAUD', $3::timestamptz, $4::timestamptz, $5::timestamptz, 'ACTIVE', 1)`,
      [restrictionId, A, '2026-11-01T00:00:00.000Z', '2027-11-01T00:00:00.000Z', '2026-11-30T00:00:00.000Z'],
    );

    const cases = new DrizzleOpsFanCases({
      database,
      now: () => NOW,
      inquiries: { list: async (accountId) => (accountId === A ? [{ inquiryId, category: 'ACCOUNT', status: 'RECEIVED', caseId: inquiryCase, createdAt: '2026-12-01T00:00:00.000Z' }] : []) },
    });
    const page = await cases.page([A], { accountId: 'admin-1', role: 'cs_agent' }, { after: null, limit: 10 });
    expect(page.items.map((c) => c.caseId).sort()).toEqual([inquiryCase, appealCase].sort());
    expect(page.items.find((c) => c.caseId === hiddenCase)).toBeUndefined();
    expect(await cases.selfRequestCaseIds([A])).toEqual(expect.arrayContaining([inquiryCase, appealCase]));

    const restriction = await new DrizzleFanRestrictions(database).activeOf([A]);
    expect(restriction).toMatchObject({ reasonCode: 'FRAUD', startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2027-11-01T00:00:00.000Z' });
  });
});

describe('F-06-5 ⑨ 하루 상한 공용 카운터(실제 Valkey)', () => {
  test('F-06-5 ⑨ 두 연결(파드)이 같은 Redis 키에 200회를 합산하고 201번째에 201을 받는다 [ASVS v5.0.0-16.3.2]', async () => {
    const valkey = await startValkey();
    const first = await createHotRedis({ url: valkey.url });
    const second = await createHotRedis({ url: valkey.url });
    try {
      const a = new RedisUnmaskDailyCounter(first);
      const b = new RedisUnmaskDailyCounter(second);
      for (let i = 1; i <= 200; i++) expect(await a.hit('0194f065-0000-7000-8000-0000000000b1', A, 20_000)).toBe(i);
      expect(await b.hit('0194f065-0000-7000-8000-0000000000b1', A, 20_000)).toBe(201);
      const ttl = Number(await first.command(['TTL', unmaskDailyKey('0194f065-0000-7000-8000-0000000000b1', A, 20_000)]));
      expect(ttl).toBeGreaterThan(0);
    } finally {
      await first.close();
      await second.close();
      valkey.stop();
    }
  });
});
