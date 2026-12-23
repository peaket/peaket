// ticket-svc 계정 입장 기기 실제 PostgreSQL 통합 시험(마이그레이션 0027, 활성 1대, 티켓별 device_key 바인딩·scanner_change).
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { exportJWK, generateKeyPair } from 'jose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleAdmissionDeviceStore } from '../src/modules/ticket/adapters/db/drizzle-admission-device-store.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { AdmissionDevices } from '../src/modules/ticket/application/admission-devices.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { deviceKeyMaterialOf, type PublicKeyJwk } from '../src/modules/ticket/domain/device-key.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-19T10:00:00.000Z');
const EVENT = '0190f3a1-7c2e-7a00-8000-000000000201';
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000202';

let pg: PostgresContainer;
let database: Database;
let gate: DrizzleScannerGateStore;
let tickets: TicketService;
let store: DrizzleAdmissionDeviceStore;
let devices: AdmissionDevices;
let clock: ReturnType<typeof fakeClock>;

async function jwk(): Promise<PublicKeyJwk> {
  return (await exportJWK((await generateKeyPair('ES256', { extractable: true })).publicKey)) as PublicKeyJwk;
}
const keyIdText = (j: PublicKeyJwk): string => Buffer.from(deviceKeyMaterialOf(j).keyId).toString('base64url');
const activeKey = async (ticketId: string): Promise<string | undefined> => {
  const r = await database.pool.query('select key_id from device_key where ticket_id = $1 and revoked_at is null', [ticketId]);
  return r.rows[0] ? Buffer.from(r.rows[0].key_id).toString('base64url') : undefined;
};

beforeAll(async () => {
  pg = await startPostgres();
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-admission-device-int', max: 8 });
  await migrateTicket(pg.url);
  clock = fakeClock({ now: NOW });
  gate = new DrizzleScannerGateStore(database);
  const deviceKeyStore = new DrizzleDeviceKeyStore({ database, changes: gate });
  store = new DrizzleAdmissionDeviceStore({ database, changes: gate });
  tickets = new TicketService({ store: new DrizzleTicketStore({ database, changes: gate, deviceKeys: deviceKeyStore }), clock });
  devices = new AdmissionDevices({ store, clock });
});

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

describe('계정 입장 기기 PostgreSQL [ADR-0493]', () => {
  test('0027 마이그레이션이 계정 기기 표·부분 유니크·CHECK를 만들고 다시 적용해도 같다', async () => {
    expect((await migrateTicket(pg.url)).applied).toEqual([]);
    const tables = await database.pool.query("select table_name from information_schema.tables where table_schema='public' and table_name='account_admission_device'");
    expect(tables.rows).toEqual([{ table_name: 'account_admission_device' }]);
    const indexes = await database.pool.query("select indexname from pg_indexes where schemaname='public' and tablename='account_admission_device' order by indexname");
    expect(indexes.rows.map((r) => r.indexname)).toEqual(expect.arrayContaining(['account_admission_device_active_uq', 'account_admission_device_key_uq', 'account_admission_device_client_uq', 'account_admission_device_account_idx']));
    const cols = await database.pool.query("select column_name from information_schema.columns where table_schema='public' and table_name='account_admission_device' and column_name='client_device_id'");
    expect(cols.rows).toEqual([{ column_name: 'client_device_id' }]);
  });

  test('같은 clientDeviceId로 키가 바뀌어도 같은 기기 행에서 키와 티켓 바인딩만 교체한다', async () => {
    const account = '0190f3a1-7c2e-7a00-8000-000000000222';
    const issued = await tickets.issue({ orderId: randomUUID(), eventId: EVENT, payerAccountId: account, seatIds: [randomUUID()], issueGeneration: 0, eventStartsAtMs: NOW + 3_600_000 });
    const ticketId = issued.tickets[0]!.ticketId;
    const clientDeviceId = 'client-device-id-inttest';
    const j1 = await jwk();
    const first = await devices.register(account, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
    const j2 = await jwk();
    const again = await devices.register(account, { publicKeyJwk: j2, name: 'Chrome · Windows', platform: 'desktop', clientDeviceId });
    expect(again.device.deviceId).toBe(first.device.deviceId);
    expect(again.reboundTicketCount).toBe(1);
    expect(await activeKey(ticketId)).toBe(keyIdText(j2));
    const count = await database.pool.query('select count(*)::int n from account_admission_device where account_id=$1 and revoked_at is null', [account]);
    expect(count.rows[0].n).toBe(1);
  });

  test('활성 기기 1대·한도 3대, 활성 전환·삭제 시 티켓 device_key와 scanner_change를 같은 트랜잭션에서 맞춘다', async () => {
    const issued = await tickets.issue({ orderId: randomUUID(), eventId: EVENT, payerAccountId: ACCOUNT, seatIds: [randomUUID()], issueGeneration: 0, eventStartsAtMs: NOW + 3_600_000 });
    const ticketId = issued.tickets[0]!.ticketId;

    const j1 = await jwk();
    const first = await devices.register(ACCOUNT, { publicKeyJwk: j1, name: 'Chrome · Windows', platform: 'desktop' });
    expect(first.device.active).toBe(true);
    expect(first.reboundTicketCount).toBe(1);
    expect(await activeKey(ticketId)).toBe(keyIdText(j1));

    const j2 = await jwk();
    const second = await devices.register(ACCOUNT, { publicKeyJwk: j2, name: 'Safari · iPhone', platform: 'mobile' });
    expect(second.device.active).toBe(false);
    expect(await activeKey(ticketId)).toBe(keyIdText(j1));

    const switched = await devices.activate(ACCOUNT, second.device.deviceId);
    expect(switched.device.active).toBe(true);
    expect(switched.reboundTicketCount).toBe(1);
    expect(await activeKey(ticketId)).toBe(keyIdText(j2));
    const changes = await database.pool.query("select kind from scanner_change where event_id = $1 order by seq", [EVENT]);
    expect(changes.rows.map((r) => r.kind)).toEqual(expect.arrayContaining(['KEY_REGISTERED', 'KEY_REVOKED']));

    const j3 = await jwk();
    await devices.register(ACCOUNT, { publicKeyJwk: j3, name: 'Tablet', platform: 'tablet' });
    await expect(devices.register(ACCOUNT, { publicKeyJwk: await jwk(), name: 'Over', platform: 'mobile' })).rejects.toMatchObject({ code: 'LIMIT' });

    const j4 = await jwk();
    const replaced = await devices.register(ACCOUNT, { publicKeyJwk: j4, name: 'New Phone', platform: 'mobile', replaceDeviceId: second.device.deviceId });
    expect(replaced.device.active).toBe(true);
    expect(replaced.replacedDeviceId).toBe(second.device.deviceId);
    expect(await activeKey(ticketId)).toBe(keyIdText(j4));
    const activeCount = await database.pool.query('select count(*)::int n from account_admission_device where account_id=$1 and active and revoked_at is null', [ACCOUNT]);
    expect(activeCount.rows[0].n).toBe(1);

    const removed = await devices.remove(ACCOUNT, replaced.device.deviceId);
    expect(removed.activeDevice).not.toBeNull();
    expect(removed.revokedTicketCount).toBe(1);
    expect(await activeKey(ticketId)).toBe(keyIdText(removed.activeDevice!.keyId === keyIdText(j1) ? j1 : j3));
  });

  test('입장이 시작된 티켓은 자동 키 교체에서 동결하고 frozenTicketCount로 센다', async () => {
    const account = '0190f3a1-7c2e-7a00-8000-000000000299';
    const started = await tickets.issue({ orderId: randomUUID(), eventId: randomUUID(), payerAccountId: account, seatIds: [randomUUID()], issueGeneration: 0, eventStartsAtMs: NOW - 1 });
    const ticketId = started.tickets[0]!.ticketId;
    const out = await devices.register(account, { publicKeyJwk: await jwk(), name: 'Started', platform: 'desktop' });
    expect(out.frozenTicketCount).toBe(1);
    expect(out.reboundTicketCount).toBe(0);
    expect(await activeKey(ticketId)).toBeUndefined();
  });
});
