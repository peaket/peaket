// ticket-svc 계정 입장 기기 실제 PostgreSQL 통합 시험(마이그레이션 0027, 활성 1대, 티켓별 device_key 바인딩·scanner_change).
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { exportJWK, generateKeyPair } from 'jose';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleAdmissionDeviceStore } from '../src/modules/ticket/adapters/db/drizzle-admission-device-store.js';
import { DrizzleDeviceKeyStore } from '../src/modules/ticket/adapters/db/drizzle-device-key-store.js';
import { DrizzleTransferStore } from '../src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DeviceKeys } from '../src/modules/ticket/application/device-keys.js';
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
let transfers: DrizzleTransferStore;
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
  transfers = new DrizzleTransferStore({ database, deviceKeys: deviceKeyStore });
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

  test('탈퇴 처리가 끝나면 폐기한 것까지 그 계정의 입장 기기만 모두 지우고 파기 기록을 남긴다', async () => {
    const [account, other] = [randomUUID(), randomUUID()];
    const first = await devices.register(account, { publicKeyJwk: await jwk(), name: '옛 휴대폰', platform: 'mobile' });
    await devices.register(account, { publicKeyJwk: await jwk(), name: '새 휴대폰', platform: 'mobile' });
    await devices.remove(account, first.device.deviceId);
    await devices.register(other, { publicKeyJwk: await jwk(), name: '다른 사람', platform: 'mobile' });
    // 서비스 연결은 Outbox를 읽지 못한다. 관리 연결로 본다
    const recordsOf = async () => {
      const admin = new Client({ connectionString: pg.url });
      await admin.connect();
      try {
        const { rows } = await admin.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by seq");
        return rows.map((row) => JSON.parse(row.payload.toString('utf8')) as { target: string; refs: string[] }).filter((r) => r.refs.includes(account));
      } finally {
        await admin.end();
      }
    };

    expect(await transfers.processAccountWithdrawal({ accountId: account, nowMs: NOW })).toMatchObject({ state: 'DONE' });
    await transfers.processAccountWithdrawal({ accountId: account, nowMs: NOW + 1_000 });

    const left = await database.pool.query('select account_id from account_admission_device where account_id = any($1)', [[account, other]]);
    expect(left.rows).toEqual([{ account_id: other }]);
    expect(await recordsOf()).toMatchObject([{ service: 'ticket-svc', target: 'admission-device', basis: 'WITHDRAWAL', refs: [account] }]);
  });

  const issueOne = async (account: string, eventId: string, eventStartsAtMs: number): Promise<{ ticketId: string; orderId: string }> => {
    const issued = await tickets.issue({ orderId: randomUUID(), eventId, payerAccountId: account, seatIds: [randomUUID()], issueGeneration: 0, eventStartsAtMs });
    return issued.tickets[0]!;
  };
  const changesOf = async (eventId: string, ticketId: string) =>
    (await database.pool.query("select kind, payload->>'keyId' as key_id from scanner_change where event_id = $1 and payload->>'ticketId' = $2 order by seq", [eventId, ticketId])).rows as { kind: string; key_id: string | null }[];
  const listed = async (account: string, ticketId: string) => (await tickets.list({ accountId: account, limit: 10 })).tickets.find((t) => t.ticketId === ticketId);

  test('O-T57 ② 발권하면 산 사람의 활성 입장 기기를 바로 잇고 스캐너에 알린다. 입장이 시작된 회차도 같고, 활성 기기가 없으면 잇지 않는다', async () => {
    const [account, eventId] = [randomUUID(), randomUUID()];
    const none = await issueOne(account, eventId, NOW + 3_600_000);
    expect(await activeKey(none.ticketId)).toBeUndefined();
    const active = await jwk();
    await devices.register(account, { publicKeyJwk: active, name: '활성', platform: 'mobile' });
    await devices.register(account, { publicKeyJwk: await jwk(), name: '예비', platform: 'tablet' });

    const before = await issueOne(account, eventId, NOW + 3_600_000);
    expect(await activeKey(before.ticketId)).toBe(keyIdText(active));
    expect(await changesOf(eventId, before.ticketId)).toEqual([
      { kind: 'TICKET_STATUS', key_id: null },
      { kind: 'KEY_REGISTERED', key_id: keyIdText(active) },
    ]);
    expect((await listed(account, before.ticketId))?.gate.admissionKeyId).toBe(keyIdText(active));

    const late = await issueOne(account, randomUUID(), NOW - 1);
    expect(await activeKey(late.ticketId)).toBe(keyIdText(active));
  });

  test('O-T57 ③ 양도를 받으면 보낸 사람의 키를 폐기했다고 스캐너에 알리고 받는 사람의 활성 기기를 잇는다. 돌려주면 거꾸로 한다', async () => {
    const [payer, receiver, eventId] = [randomUUID(), randomUUID(), randomUUID()];
    const [payerKey, receiverKey] = [await jwk(), await jwk()];
    await devices.register(payer, { publicKeyJwk: payerKey, name: '보낸 분', platform: 'mobile' });
    await devices.register(receiver, { publicKeyJwk: receiverKey, name: '받는 분', platform: 'mobile' });
    const { ticketId } = await issueOne(payer, eventId, NOW + 5 * 24 * 3_600_000);
    const offerId = randomUUID();
    await transfers.createOffer({ offerId, ticketId, fromAccountId: payer, toAccountId: receiver, status: 'OFFERED', expiresAtMs: NOW + 3_600_000, createdAtMs: NOW }, NOW);
    expect((await transfers.accept({ offerId, accountId: receiver, nowMs: NOW })).kind).toBe('OK');
    expect(await activeKey(ticketId)).toBe(keyIdText(receiverKey));
    expect((await transfers.returnToPayer({ ticketId, accountId: receiver, nowMs: NOW + 1, idempotencyKey: randomUUID() })).kind).toBe('OK');
    expect(await activeKey(ticketId)).toBe(keyIdText(payerKey));
    expect((await changesOf(eventId, ticketId)).filter((c) => c.kind.startsWith('KEY_'))).toEqual([
      { kind: 'KEY_REGISTERED', key_id: keyIdText(payerKey) },
      { kind: 'KEY_REVOKED', key_id: keyIdText(payerKey) },
      { kind: 'KEY_REGISTERED', key_id: keyIdText(receiverKey) },
      { kind: 'KEY_REVOKED', key_id: keyIdText(receiverKey) },
      { kind: 'KEY_REGISTERED', key_id: keyIdText(payerKey) },
    ]);
  });

  test('O-T57 ④ 입장 시작 뒤 기기를 지워 키가 빈 표는 재인증해도 다른 기기로 옮기지 못하고, 키가 없던 표는 첫 등록을 받는다', async () => {
    const account = randomUUID();
    const eventId = randomUUID();
    const keys = new DeviceKeys({ store: new DrizzleDeviceKeyStore({ database, changes: gate }), clock, reauth: { verify: async () => true } });
    const register = async (ticketId: string, publicKeyJwk: PublicKeyJwk) => keys.register({ ticketId, accountId: account, sessionId: randomUUID(), publicKeyJwk, reason: 'ISSUE', reauthToken: 'token' });
    const unopened = await issueOne(account, eventId, NOW - 1);
    const phone = await jwk();
    expect((await register(unopened.ticketId, phone)).keyId).toBe(keyIdText(phone));

    const device = await devices.register(account, { publicKeyJwk: await jwk(), name: '입장한 휴대폰', platform: 'mobile' });
    const entered = await issueOne(account, eventId, NOW - 1);
    await devices.remove(account, device.device.deviceId);
    expect(await activeKey(entered.ticketId)).toBeUndefined();
    await expect(register(entered.ticketId, await jwk())).rejects.toMatchObject({ code: 'REISSUE_AT_BOOTH' });
  });
});
