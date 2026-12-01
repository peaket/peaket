// F-06-5 팬 조회 가림 열람의 접속기록이 실제 ops DB의 불변 감사 체인에 남는지 본다(PostgreSQL).
// 정본: openapi createOpsFanUnmasking(응답 전에 admin_data_access(action VIEW_UNMASKED, target_kind FAN_PROFILE)를 남기고, 실패하면 503),
// docs/data.md audit_chain, docs/security/data-classification.md '관리자 시스템 접속기록'.
// 이 가지에는 admin_data_access 표 마이그레이션이 아직 없어 첫 구현은 같은 칸을 감사 체인 기록 ADMIN_DATA_ACCESS_RECORDED로 남긴다(계획 F-06-5 §4).
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { FAN_ACCESS_RECORD_TYPE, MemoryFanLookupSource, type FanSeed } from '../src/modules/fan-lookup/index.js';
import { FakeIdentity } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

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
  test('F-06-5 ④ 열람은 원문을 주기 전에 감사 체인에 ADMIN_DATA_ACCESS_RECORDED 한 줄을 남기고, 그 기록에 원문 이름·전화·이메일은 없다 [ASVS v5.0.0-16.3.2]', async () => {
    const clock = fakeClock({ now: NOW });
    const identity = new FakeIdentity();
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
        headers: { ...identity.ops('cs_lead'), 'content-type': 'application/json' },
        payload: JSON.stringify({ fields: ['NAME', 'PHONE'], reason: REASON }),
      });
      expect(r.statusCode).toBe(200);

      const rows = await raw.query('select record_type, record_id, record_json from audit_chain where record_type = $1', [FAN_ACCESS_RECORD_TYPE]);
      expect(rows.rowCount).toBe(1);
      const record = rows.rows[0]!;
      const json = typeof record.record_json === 'string' ? (JSON.parse(record.record_json) as Record<string, unknown>) : record.record_json;
      expect(json).toMatchObject({
        recordType: FAN_ACCESS_RECORD_TYPE,
        recordId: record.record_id,
        at: '2026-12-02T05:00:00.000Z',
        payload: {
          action: 'VIEW_UNMASKED',
          targetKind: 'FAN_PROFILE',
          targetAccountId: A,
          fields: ['NAME', 'PHONE'],
          orderId: null,
          targetCount: 2,
          reason: REASON,
          occurredAt: '2026-12-02T05:00:00.000Z',
        },
      });
      const text = JSON.stringify(json);
      for (const rawValue of ['김테스트', '+821000005678', 'fan-looking@example.test']) expect(text).not.toContain(rawValue);
      const head = await raw.query('select last_hash from audit_chain_head');
      expect(Buffer.from(head.rows[0]?.last_hash as Buffer).toString('hex')).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await svc.close();
    }
  });
});
