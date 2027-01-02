// 현장 확인 '부정 의심'·'판단 불가'를 CS 처리함으로 보내기와 대조 자료 읽기 — 실제 PostgreSQL 18(GAT-310, R-T56 ①②, ADR-0532 결정 1·2·4).
// 진짜: DrizzleScannerGateStore(스캔 판정·표시·이력), GateFlagCases. 대역: ops-svc 자리 하나(ScannerCaseSink 포트, 외부 서비스 경계).
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore, GateFlagCases, type ScannerCaseSink } from '../src/modules/scanner/index.js';
import { DrizzleBoothStore } from '../src/modules/ticket/adapters/db/drizzle-booth-store.js';
import { overrideReviewStoreContract } from '../test/override-review-store-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-23T11:30:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();

let pg: PostgresContainer;
let database: Database;
let store: DrizzleScannerGateStore;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-gat310-int', max: 4 });
  store = new DrizzleScannerGateStore(database);
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

async function ticketOf(eventId: string, holder: string): Promise<string> {
  const id = randomUUID();
  await database.pool.query(
    `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, seat_label, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
     values ($1, $2, $2, $3, $4, $5, 'R구역 12열 7번', '동문', 'ACTIVE', 1, 'qr', 'hash', now())`,
    [id, holder, randomUUID(), eventId, randomUUID()],
  );
  return id;
}

async function keyOf(ticketId: string, account: string | null, o: { reason: string; at: number; revokedAt?: number }): Promise<string> {
  const keyId = Buffer.from(randomUUID().replaceAll('-', '').slice(0, 16), 'hex');
  await database.pool.query('insert into device_key (id, ticket_id, key_id, public_key, account_id, reason, registered_at, revoked_at) values ($1,$2,$3,$4,$5,$6,$7,$8)', [
    randomUUID(),
    ticketId,
    keyId,
    Buffer.alloc(33, 2),
    account,
    o.reason,
    iso(o.at),
    o.revokedAt === undefined ? null : iso(o.revokedAt),
  ]);
  return keyId.toString('base64url');
}

let deviceSeq = 0;
/** 같은 표를 두 번 찍어 '중복 입장' 표시를 만든다. 두 시각 사이는 40초다 */
async function duplicateFlag(eventId: string, ticketId: string, keyId?: string): Promise<string> {
  const session = randomUUID();
  const scan = (at: number) => ({ id: randomUUID(), eventId, ticketId, scannerSessionId: session, direction: 'IN' as const, method: 'QR' as const, result: 'PASS' as const, gateZone: '동문', scannedAtDevice: iso(at), knownSeq: 0, deviceSeq: ++deviceSeq, ...(keyId ? { keyId } : {}) });
  const r = await store.acceptScans({ eventId, deviceId: randomUUID(), sessionId: session, staffAccountId: randomUUID(), scans: [scan(NOW - 100_000), scan(NOW - 60_000)], nowMs: NOW - 30_000 });
  expect(r.flags.map((f) => f.kind)).toEqual(['DUPLICATE']);
  return r.flags[0]!.flagId;
}
const resolve = (eventId: string, flagId: string, status: 'OK' | 'SUSPECT' | 'UNDETERMINED', nowMs: number, note?: string) =>
  store.resolveFlag({ eventId, flagId, status, resolvedBy: randomUUID(), nowMs, ...(note ? { note } : {}) });

type Sent = Parameters<ScannerCaseSink['open']>[0];

const closeEntry = async (eventId: string, closedAtMs: number): Promise<void> => {
  await database.pool.query("insert into entry_close (event_id, closed_at, reason, role_ends_at) values ($1, $2, 'ALL_REPORTED', $2)", [eventId, iso(closedAtMs)]);
};
overrideReviewStoreContract('PostgreSQL', () => ({ store, ticket: (eventId) => ticketOf(eventId, randomUUID()), close: closeEntry }));

test("O-T34 ⑧ 표시가 둘 달린 예외 통과도 책임자의 '내 예외 통과'에 한 줄이고, 검토 결과가 보인다(실제 PostgreSQL)", async () => {
  const [eventId, deviceId, lead, session] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await database.pool.query("insert into scanner_placement (event_id, scanner_device_id, gate_zone, mode, set_by, set_at) values ($1, $2, '동문', 'IN', $3, now())", [eventId, deviceId, lead]);
  const scan = { id: randomUUID(), eventId, ticketId: await ticketOf(eventId, randomUUID()), scannerSessionId: session, direction: 'IN' as const, method: 'OVERRIDE' as const, result: 'PASS' as const, reason: 'OVERRIDE_CAMERA' as const, gateZone: '동문', scannedAtDevice: iso(NOW), clockOffsetMs: 600_000, knownSeq: 0, deviceSeq: ++deviceSeq };
  const { flags } = await store.acceptScans({ eventId, deviceId, sessionId: session, staffAccountId: lead, scans: [scan], nowMs: NOW });
  expect(flags.map((f) => f.kind).sort()).toEqual(['OVERRIDE_REVIEW', 'TIME_UNCERTAIN']);
  await store.recordOverrideReview({ flagId: flags.find((f) => f.kind === 'OVERRIDE_REVIEW')!.flagId, result: 'SUSPECT', reviewedBy: randomUUID(), nowMs: NOW });
  const passes = await new DrizzleBoothStore({ database }).overridePasses({ eventId, staffAccountId: lead, deviceId, limit: 50 });
  expect(passes.map((p) => [p.scanId, p.reviewStatus])).toEqual([[scan.id, 'SUSPECT']]);
});

describe('R-T56 현장 확인 건(실제 PostgreSQL)', () => {
  test("R-T56 ① '부정 의심'·'판단 불가'만 결과를 적은 차례로 보내고, 끊긴 동안은 남겨 같은 eventKey로 다시 보내며, 받은 뒤에는 다시 보내지 않는다", async () => {
    // 보내기는 회차를 가리지 않는다. 앞의 예외 통과 시험이 남긴 보낼 건을 비우고 시작한다
    await database.pool.query('truncate gate_flag cascade');
    const eventId = randomUUID();
    const flags = [];
    for (let i = 0; i < 4; i++) flags.push(await duplicateFlag(eventId, await ticketOf(eventId, randomUUID())));
    const [suspect, undetermined, ok, untouched] = flags as [string, string, string, string];
    await resolve(eventId, undetermined, 'UNDETERMINED', NOW + 2_000);
    await resolve(eventId, suspect, 'SUSPECT', NOW + 1_000);
    await resolve(eventId, ok, 'OK', NOW + 500);

    const sent: Sent[] = [];
    let answer: () => boolean = () => {
      throw new Error('ops-svc에 닿지 못함');
    };
    const sink: ScannerCaseSink = { open: async (c) => (sent.push(c), answer()) };
    const failures: string[] = [];
    const cases = new GateFlagCases({ store, cases: sink, clock: fakeClock({ now: NOW + 10_000 }), sendFailed: (kind) => failures.push(kind) });

    expect(await cases.run()).toBe(0);
    // 받지 않았다(accepted false)도 보낸 것으로 치지 않는다
    answer = () => false;
    expect(await cases.run()).toBe(0);
    expect(failures).toEqual(['FLAGGED', 'FLAGGED', 'FLAGGED', 'FLAGGED']);
    answer = () => true;
    expect(await cases.run()).toBe(2);
    expect(await cases.run()).toBe(0);

    const round = sent.slice(4);
    expect(round.map(({ eventKey: _key, ...c }) => c)).toEqual([
      { kind: 'FLAGGED', sourceId: suspect, category: 'SUSPECT', createdAt: iso(NOW + 1_000), dueBaseAt: iso(NOW + 1_000), eventId },
      { kind: 'FLAGGED', sourceId: undetermined, category: 'UNDETERMINED', createdAt: iso(NOW + 2_000), dueBaseAt: iso(NOW + 2_000), eventId },
    ]);
    expect(sent.slice(0, 2).map((c) => c.eventKey)).toEqual(round.map((c) => c.eventKey));
    expect(round[0]!.eventKey).not.toBe(round[1]!.eventKey);

    // 보낸 뒤 결과를 고쳐도 건은 하나다. 손대지 않은 표시는 보낼 것이 아니다
    await resolve(eventId, suspect, 'UNDETERMINED', NOW + 20_000);
    expect(await cases.run()).toBe(0);
    expect((await database.pool.query('select id from gate_flag where event_id = $1 and case_opened_at is null order by created_at, id', [eventId])).rows.map((r: { id: string }) => r.id).sort()).toEqual([ok, untouched].sort());
  });

  test('R-T56 ② 대조 자료는 스캔·키·양도 이력을 차례대로 주고, 넘길 계정은 그 스캔의 키를 등록한 계정이다(지금 보유자가 아니다)', async () => {
    const eventId = randomUUID();
    const payer = randomUUID();
    const recipient = randomUUID();
    // 입장 뒤 보유자가 결제자로 돌아간 표. 스캔에 쓴 키는 양도받은 사람의 것이다
    const ticketId = await ticketOf(eventId, payer);
    await keyOf(ticketId, payer, { reason: 'ISSUE', at: NOW - 5_000_000, revokedAt: NOW - 4_000_000 });
    const used = await keyOf(ticketId, recipient, { reason: 'TRANSFER', at: NOW - 3_000_000 });
    await database.pool.query("insert into transfer_offer (id, ticket_id, from_account_id, to_account_id, status, expires_at, decided_at, created_at) values ($1,$2,$3,$4,'ACCEPTED',$5,$6,$7)", [
      randomUUID(),
      ticketId,
      payer,
      recipient,
      iso(NOW),
      iso(NOW - 4_000_000),
      iso(NOW - 4_500_000),
    ]);
    const flagId = await duplicateFlag(eventId, ticketId, used);
    await resolve(eventId, flagId, 'SUSPECT', NOW, '두 사람이 같은 QR');

    const review = await store.flagReview(flagId);
    expect(review).toEqual({
      flagId,
      eventId,
      ticketId,
      kind: 'DUPLICATE',
      awareness: 'CONCURRENT',
      status: 'SUSPECT',
      note: '두 사람이 같은 QR',
      createdAtMs: NOW - 30_000,
      resolvedAtMs: NOW,
      ticket: { seatLabel: 'R구역 12열 7번', gateZone: '동문', status: 'ACTIVE' },
      suspectAccountId: recipient,
      scans: [
        { scannedAtMs: NOW - 100_000, gateZone: '동문', direction: 'IN', method: 'QR', result: 'PASS', reason: null, keyNumber: 2, inFlag: false },
        { scannedAtMs: NOW - 60_000, gateZone: '동문', direction: 'IN', method: 'QR', result: 'REJECT', reason: 'ALREADY_IN', keyNumber: 2, inFlag: true },
      ],
      keys: [
        { number: 1, reason: 'ISSUE', registeredAtMs: NOW - 5_000_000, revokedAtMs: NOW - 4_000_000, bySuspect: false },
        { number: 2, reason: 'TRANSFER', registeredAtMs: NOW - 3_000_000, revokedAtMs: null, bySuspect: true },
      ],
      transfers: [{ status: 'ACCEPTED', createdAtMs: NOW - 4_500_000, decidedAtMs: NOW - 4_000_000 }],
      override: null,
    });
  });

  test('R-T56 ② 키를 모르는 스캔이면 지금 보유자가 넘길 계정이고, 없는 표시는 undefined다', async () => {
    const eventId = randomUUID();
    const holder = randomUUID();
    const flagId = await duplicateFlag(eventId, await ticketOf(eventId, holder));
    expect((await store.flagReview(flagId))?.suspectAccountId).toBe(holder);
    expect(await store.flagReview(randomUUID())).toBeUndefined();
  });
});
