// F-06-1-int N-T19 ㉕~㉘: 월렛 열기 안내 예약 생산자의 실제 PostgreSQL·gRPC 왕복 통합 시험(GAT-250, 계획 docs/review/plans/F-06-1-int.md §2.1).
// 정본: docs/features/notify.md §4.15·§12 N-T19, ADR-0438 결정 3·5·7·8, docs/design/d5-screen-blueprint.md §9.1(4253·4318), docs/data.md ticket·device_key·notification_job.
// - 진짜: 한 PostgreSQL 18 컨테이너의 core DB(core 마이그레이션, core_app·core_notify·core_partner 로그인)와 `ticket` DB(ticket 마이그레이션),
//   ticket-svc gRPC 서버(ticketServiceHandlers + ListWalletReminderCandidates + Drizzle 후보 저장소, 내부 토큰 켬), core AppModule(DB 조립)의
//   생산자·인테이크·중복 키·저장소·워커·가드·gRPC 클라이언트.
// - 가짜(경계만): 메일·문자 전송기(Fake*Transport), 받는 사람 조회(MemoryRecipientDirectory, identity-svc 경계), 시계(고정), 지표는 진짜 PromNotifySignals를 시험 레지스트리에 붙여 읽는다.
// - 기대 시각은 정본 규칙(D-1 = 시작일(KST) 전날 18:00, DAY = 시작일 09:00·입장 10:00 전이면 08:00, 24H = 입장 24시간 전·밤이면 앞의 20:00)으로 이 파일이 직접 적는다.
//   코드의 슬롯 함수·상수로 기대값을 만들지 않는다.
// - 시험마다 서로 다른 주(週)의 시각을 쓰고(28시간 창이 겹치지 않게), 시작 때 발송 작업·중복 키·원장을 비운다(TA-V09).
// - core-svc 통합 시험이 ticket-svc 원본을 상대 경로로 가져온다(계획 §5 열린 질문 4).
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import { randomBytes, randomUUID } from 'node:crypto';
import { type AddressInfo, createServer as createNetServer } from 'node:net';
import { Writable } from 'node:stream';
import {
  createDatabase,
  createService,
  type Database,
  ensureMonthlyPartitions,
  fakeClock,
  type FakeClock,
  INTERNAL_GRPC_CALLER_HEADER,
  INTERNAL_GRPC_TOKEN_HEADER,
  PlatformMetrics,
  type StartedGrpcServer,
} from '@peaket/platform';
import pgLib from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleNotificationEventDirectory } from '../src/modules/notify/adapters/db/drizzle-event-directory.js';
import {
  DrizzleFanNotifyStore,
  FakeMailTransport,
  FakePushTransport,
  FakeSmsTransport,
  FanNotificationWorker,
  type FanNotifyWiring,
  GrpcWalletReminderSource,
  MailTransportError,
  MemoryRecipientDirectory,
  NotificationIntake,
  PromNotifySignals,
  type WalletReminderCandidate,
  WalletOpenReminderProducer,
  WalletReminderGuard,
} from '../src/modules/notify/index.js';
import { FakeIdentity, testMedia } from '../test/support.js';
import { OPTOUT_KEY } from '../test/fan-notify-support.js';
import { migrateTicket } from '../../ticket-svc/scripts/migrate.mjs';
import { startGrpcServer } from '../../ticket-svc/src/grpc-server.js';
import { DrizzleTicketStore } from '../../ticket-svc/src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { DrizzleWalletReminderCandidateRepository } from '../../ticket-svc/src/modules/ticket/adapters/db/drizzle-wallet-reminder-candidates.js';
import { DrizzleScannerGateStore } from '../../ticket-svc/src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { TicketService } from '../../ticket-svc/src/modules/ticket/application/ticket-service.js';
import { ListWalletReminderCandidates } from '../../ticket-svc/src/modules/ticket/application/wallet-reminder-candidates.js';
import { ticketPackage, ticketServiceHandlers } from '../../ticket-svc/src/modules/ticket/inbound/ticket.grpc.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { ensureNotifyLogin, loginFor } from './roles.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** KST(UTC+9) 고정. 한국은 서머타임이 없다 */
const kst = (text: string): Date => new Date(`${text}+09:00`);
/** 파티션·서비스 시계의 시작. 모든 시험 시각은 이 달(2026-12, KST) 안이다 */
const CLOCK_START = kst('2026-12-01T00:00:00');
/** 시험이 실행 중에 만든 내부 토큰(서버와 core 조립이 같은 값을 쓴다) */
const INTERNAL_TOKEN = randomUUID();
const quiet = () => new Writable({ write: (_c, _e, cb) => cb() });

let pgc: PostgresContainer;
let admin: Database;
let appDb: Database;
let notifyDb: Database;
let partnerDb: Database;
let ticketDb: Database;
let tickets: TicketService;
let ticketServer: StartedGrpcServer;
let ticketAddress: string;
let svc: Awaited<ReturnType<typeof createService>>;
let clock: FakeClock;
const ticketClock = fakeClock({ now: CLOCK_START.getTime() });
const mail = new FakeMailTransport();
const sms = new FakeSmsTransport();
const recipients = new MemoryRecipientDirectory();
const registry = new PlatformMetrics('core-svc-wallet-reminder-int').registry;
const signals = new PromNotifySignals().register(registry);
const opened: { close(): void }[] = [];

const PROMOTER = randomUUID();
const PLACE = randomUUID();
const PRODUCTION = randomUUID();

async function createNamedDatabase(serverUrl: string, name: string): Promise<string> {
  const client = new pgLib.Client({ connectionString: serverUrl });
  await client.connect();
  try {
    await client.query(`create database "${name}"`);
  } finally {
    await client.end();
  }
  return serverUrl.replace(/\/peaket$/, `/${name}`);
}

async function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  pgc = await startPostgres();
  const ticketUrl = await createNamedDatabase(pgc.url, 'ticket');
  await migrateCore(pgc.url);
  await migrateTicket(ticketUrl);
  admin = createDatabase({ url: pgc.url, applicationName: 'core-svc-wallet-reminder-int', max: 4 });
  ticketDb = createDatabase({ url: ticketUrl, applicationName: 'ticket-svc-wallet-reminder-int', max: 4 });
  clock = fakeClock({ now: CLOCK_START.getTime() });
  // 고정 시계의 달로 원장 파티션을 만든다(실제 시계로 만들면 달이 바뀐 날 깨진다)
  await ensureMonthlyPartitions(admin, clock, { table: 'notification_delivery', key: 'timestamptz' });

  // 실제 ticket-svc gRPC: 발권 쓰임새와 월렛 안내 후보 조회, 내부 토큰을 켠 처리기
  tickets = new TicketService({ store: new DrizzleTicketStore({ database: ticketDb, changes: new DrizzleScannerGateStore(ticketDb) }), clock: ticketClock });
  ticketServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [
      {
        definition: ticketPackage().TicketService.service,
        handlers: ticketServiceHandlers({ ticket: tickets, walletReminderCandidates: new ListWalletReminderCandidates(new DrizzleWalletReminderCandidateRepository(ticketDb)) }, () => {}, { internalToken: INTERNAL_TOKEN }),
      },
    ],
  });
  ticketAddress = `127.0.0.1:${ticketServer.port}`;

  // core 회차의 카탈로그(관리자 연결)
  await admin.pool.query('insert into promoter (id, legal_name, commission_rate_bp) values ($1, $2, $3)', [PROMOTER, '(주)월렛안내기획', 1000]);
  await admin.pool.query('insert into place (id, name, address, region, created_by) values ($1, $2, $3, $4, $5)', [PLACE, '피켓홀', '서울 어딘가 1', '서울', PROMOTER]);
  await admin.pool.query("insert into production (id, promoter_id, place_id, title, genre, sale_review) values ($1, $2, $3, '월렛 안내 공연', '콘서트', 'DRAFT')", [PRODUCTION, PROMOTER, PLACE]);

  // 운영과 같은 역할의 연결: 팬 경로·회차 읽기 core_app, 발송기(작업·원장·알림함 쓰기) core_notify
  appDb = await loginFor(admin, pgc, 'core_app_wallet_reminder', 'core_app', 4);
  partnerDb = await loginFor(admin, pgc, 'core_partner_wallet_reminder', 'core_partner', 2);
  notifyDb = createDatabase({ url: await ensureNotifyLogin(admin, pgc), applicationName: 'core-svc-wallet-reminder-notify', max: 4 });
  const wiring: FanNotifyWiring = { mail, push: new FakePushTransport(), sms, recipients, optOutKey: OPTOUT_KEY, notifySignals: signals };
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      database: appDb,
      notifyDatabase: notifyDb,
      partnerDatabase: partnerDb,
      media: testMedia(),
      notify: { fanNotify: wiring, env: { PEAKET_ENV: 'ci', PEAKET_TICKET_GRPC_URL: ticketAddress, PEAKET_INTERNAL_GRPC_TOKEN: INTERNAL_TOKEN } },
    }),
    env: { PEAKET_ENV: 'ci', PORT: '0', PEAKET_MANAGEMENT_PORT: '0' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
}, 240_000);

afterAll(async () => {
  for (const c of opened) c.close();
  await svc?.close().catch(() => {});
  await ticketServer?.close().catch(() => {});
  await Promise.allSettled([appDb?.close(), notifyDb?.close(), partnerDb?.close(), ticketDb?.close()]);
  await admin?.close().catch(() => {});
  pgc?.stop();
});

beforeEach(async () => {
  // 앞 시험의 발송 작업이 뒤 시험의 processDue에 섞이지 않게 비운다(작업은 중복 키에 cascade로 묶여 있다)
  await admin.pool.query('truncate notification_dedup cascade');
  await admin.pool.query('delete from notification_delivery');
  mail.sent.length = 0;
  mail.fail.length = 0;
  sms.sent!.length = 0;
});

/** 서비스 시계를 그 시각으로 민다(앞으로만) */
function at(t: Date): Date {
  if (t.getTime() > clock.now()) clock.advance(t.getTime() - clock.now());
  return t;
}

async function insertEvent(o: { startsAt: Date; entryOpensAt: Date | null; status?: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED' }): Promise<string> {
  const id = randomUUID();
  await admin.pool.query(
    'insert into event (id, production_id, promoter_id, venue_id, open_at, starts_at, ends_at, entry_opens_at, status, version) values ($1, $2, $3, null, $4, $5, $6, $7, $8, 1)',
    [id, PRODUCTION, PROMOTER, new Date(o.startsAt.getTime() - 30 * DAY), o.startsAt, new Date(o.startsAt.getTime() + 2 * HOUR), o.entryOpensAt, o.status ?? 'SCHEDULED'],
  );
  return id;
}

/** 실제 ticket-svc 발권(한 주문에 seats장). 결제자가 처음 보유자다 */
async function issue(eventId: string, payer: string, startsAt: Date, seats = 1): Promise<string[]> {
  const r = await tickets.issue({ orderId: randomUUID(), eventId, payerAccountId: payer, seatIds: Array.from({ length: seats }, () => randomUUID()), issueGeneration: 0, eventStartsAtMs: startsAt.getTime() });
  ticketClock.advance(1_000);
  return r.tickets.map((t) => t.ticketId);
}

/** 입장 키 등록이 이미 끝난 상태를 흉내 낸다(device_key 행, 마이그레이션 0003 제약: key_id 8바이트·public_key 33바이트·reason 목록·티켓당 유효 키 하나) */
async function addKey(ticketId: string, revoked: boolean): Promise<void> {
  await ticketDb.pool.query('insert into device_key (id, ticket_id, key_id, public_key, reason, registered_at, revoked_at) values ($1, $2, $3, $4, $5, $6, $7)', [
    randomUUID(),
    ticketId,
    randomBytes(8),
    Buffer.concat([Buffer.from([2]), randomBytes(32)]),
    revoked ? 'ISSUE' : 'REISSUE',
    new Date(ticketClock.now()),
    revoked ? new Date(ticketClock.now()) : null,
  ]);
}

/** 양도 수락·취소 요청 같은 ticket-svc 쓰기가 이미 끝난 상태를 흉내 낸다(관리자 연결의 직접 UPDATE) */
const setTicket = (ticketId: string, o: { status?: string; accountId?: string }) =>
  ticketDb.pool.query('update ticket set status = coalesce($2, status), account_id = coalesce($3::uuid, account_id) where id = $1', [ticketId, o.status ?? null, o.accountId ?? null]);

function fan(accountId: string): string {
  recipients.rows.set(accountId, { accountId, status: 'ACTIVE', verified: true, locale: 'ko', email: `${accountId.slice(0, 8)}@example.com`, phone: '+821012345678' });
  return accountId;
}

const jobKey = (eventId: string, slot: 'D-1' | 'DAY' | '24H', accountId: string, channel: 'EMAIL' | 'SMS'): string => `WALLET_OPEN_REMINDER:${eventId}:${slot}:${accountId}:${channel}`;

interface JobRow {
  dedup_key: string;
  kind: string;
  target_id: string;
  account_id: string;
  channel: string;
  vars: Record<string, unknown>;
  status: string;
  attempts: number;
  next_attempt_at: Date;
  expires_at: Date;
}

const jobs = async (eventIds: readonly string[]): Promise<JobRow[]> =>
  (await admin.pool.query("select * from notification_job where kind = 'WALLET_OPEN_REMINDER' and split_part(target_id, ':', 1) = any($1::text[]) order by dedup_key", [eventIds])).rows as JobRow[];
const jobOf = async (key: string): Promise<JobRow | undefined> => ((await admin.pool.query('select * from notification_job where dedup_key = $1', [key])).rows as JobRow[])[0];
const deliveries = async (keys: readonly string[]): Promise<Record<string, string[]>> => {
  const rows = (await admin.pool.query('select dedup_key, status from notification_delivery where dedup_key = any($1::text[]) order by sent_at', [keys])).rows as { dedup_key: string; status: string }[];
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.dedup_key] ??= []).push(r.status);
  return out;
};

async function suppressedCounts(): Promise<Record<string, number>> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === 'notify_suppressed_total');
  const out: Record<string, number> = {};
  for (const v of metric?.values ?? []) out[String(v.labels.reason)] = v.value;
  return out;
}
const delta = (before: Record<string, number>, after: Record<string, number>, reason: string): number => (after[reason] ?? 0) - (before[reason] ?? 0);

const producer = () => svc.app.get(WalletOpenReminderProducer);
const worker = () => svc.app.get(FanNotificationWorker);
const source = (o: { address?: string; token?: string } = {}) => {
  const s = new GrpcWalletReminderSource(o.address ?? ticketAddress, 'service', { internalToken: o.token ?? INTERNAL_TOKEN });
  opened.push(s);
  return s;
};

type RawCandidate = Record<string, unknown>;
type RawPage = { candidates?: RawCandidate[]; next_cursor?: string };

/** core가 아닌 시험 쪽 생 gRPC 클라이언트로 응답 칸을 그대로 본다(계약 칸뿐인지) */
function rawList(eventId: string, cursor: string, limit: number, caller = 'core-svc'): Promise<RawPage> {
  const client = new (ticketPackage().TicketService)(ticketAddress, grpc.credentials.createInsecure());
  opened.push(client);
  const md = new grpc.Metadata();
  md.set(INTERNAL_GRPC_TOKEN_HEADER, INTERNAL_TOKEN);
  md.set(INTERNAL_GRPC_CALLER_HEADER, caller);
  const method = client.ListWalletReminderCandidates;
  if (!method) throw new Error('ListWalletReminderCandidates가 계약에 없다');
  return new Promise((resolve, reject) => {
    method.call(client, { event_id: eventId, cursor, limit }, md, (e: grpc.ServiceError | null, v?: RawPage) => (e ? reject(e) : resolve(v ?? {})));
  });
}

describe('N-T19 ㉕ ticket 후보 조회 [PostgreSQL ticket DB·실제 ticket-svc gRPC]', () => {
  test('N-T19 ㉕ ticket DB·gRPC 왕복: 현재 보유자·ISSUED/ACTIVE·유효 키만 커서로 빠짐없이 한 번씩 준다', async () => {
    const startsAt = kst('2026-12-05T20:00:00');
    const eventId = randomUUID();
    const otherEvent = randomUUID();
    const [a, b, c, d, payer] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];

    // A: 세 장. 하나는 유효 키, 하나는 ACTIVE(키 없음), 하나는 폐기된 키만 있다
    const [a1, a2, a3] = await issue(eventId, a, startsAt, 3);
    await addKey(a1!, false);
    await setTicket(a2!, { status: 'ACTIVE' });
    await addKey(a3!, true);
    // B: 다시 발급된 표(옛 키 폐기 + 새 유효 키)와 키 없는 표
    const [b1] = await issue(eventId, b, startsAt);
    await addKey(b1!, true);
    await addKey(b1!, false);
    const [b2] = await issue(eventId, b, startsAt);
    // C: 결제자에게 발권된 뒤 양도로 보유자가 C가 된 표. 후보의 계정은 현재 보유자 C다
    const [c1] = await issue(eventId, payer, startsAt);
    await setTicket(c1!, { accountId: c });
    // D: ACTIVE이고 유효 키가 있다
    const [d1] = await issue(eventId, d, startsAt);
    await setTicket(d1!, { status: 'ACTIVE' });
    await addKey(d1!, false);
    // 빼는 상태(ADR-0438 결정 3)마다 한 장씩, 그리고 다른 회차의 표
    const excluded = await issue(eventId, a, startsAt, 5);
    const excludedStatuses = ['TRANSFER_PENDING', 'CANCEL_REQUESTED', 'REFUNDED', 'FLAGGED', 'VOIDED'];
    for (const [i, s] of excludedStatuses.entries()) await setTicket(excluded[i]!, { status: s });
    await issue(otherEvent, a, startsAt);

    const expected = new Map<string, { accountId: string; keyRegistered: boolean; status: 'ISSUED' | 'ACTIVE' }>([
      [a1!, { accountId: a, keyRegistered: true, status: 'ISSUED' }],
      [a2!, { accountId: a, keyRegistered: false, status: 'ACTIVE' }],
      [a3!, { accountId: a, keyRegistered: false, status: 'ISSUED' }],
      [b1!, { accountId: b, keyRegistered: true, status: 'ISSUED' }],
      [b2!, { accountId: b, keyRegistered: false, status: 'ISSUED' }],
      [c1!, { accountId: c, keyRegistered: false, status: 'ISSUED' }],
      [d1!, { accountId: d, keyRegistered: true, status: 'ACTIVE' }],
    ]);
    const sortById = <T extends { ticketId: string }>(xs: T[]): T[] => [...xs].sort((x, y) => (x.ticketId < y.ticketId ? -1 : x.ticketId > y.ticketId ? 1 : 0));
    const expectedRows = sortById([...expected].map(([ticketId, v]) => ({ ticketId, eventId, ...v })));

    // (1) 생 gRPC 응답: 쪽마다 2개 이하, 계약 칸 다섯뿐, 상태는 TICKET_STATUS_* 이름, 마지막 쪽 next_cursor는 비어 있다
    const rawPages: RawPage[] = [];
    let cursor = '';
    for (let i = 0; i < 10; i += 1) {
      const page = await rawList(eventId, cursor, 2);
      rawPages.push(page);
      cursor = page.next_cursor ?? '';
      if (cursor === '') break;
    }
    expect(rawPages.map((p) => (p.candidates ?? []).length)).toEqual([2, 2, 2, 1]);
    const raw = rawPages.flatMap((p) => p.candidates ?? []);
    for (const r of raw) expect(Object.keys(r).sort()).toEqual(['account_id', 'event_id', 'key_registered', 'status', 'ticket_id']);
    expect(sortById(raw.map((r) => ({ ticketId: String(r.ticket_id), eventId: String(r.event_id), accountId: String(r.account_id), keyRegistered: r.key_registered, status: r.status })))).toEqual(
      expectedRows.map((r) => ({ ...r, status: `TICKET_STATUS_${r.status}` })),
    );
    // 결제자·다른 회차·뺀 표는 응답 어디에도 없다
    const rawText = JSON.stringify(rawPages);
    expect(rawText).not.toContain(payer);
    expect(rawText).not.toContain(otherEvent);
    for (const t of excluded) expect(rawText).not.toContain(t);
    // 부르는 쪽은 core-svc만이다(ADR-0438 결정 8)
    await expect(rawList(eventId, '', 2, 'ops-svc')).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });

    // (2) core 클라이언트(GrpcWalletReminderSource): 같은 집합을 겹침·빠짐 없이, 마지막 nextCursor는 null
    const client = source();
    const got: WalletReminderCandidate[] = [];
    const cursors: (string | null)[] = [];
    let next: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const page = await client.list(eventId, next, 2);
      got.push(...page.candidates);
      next = page.nextCursor;
      cursors.push(next);
      if (next === null) break;
    }
    expect(cursors).toHaveLength(4);
    expect(cursors.at(-1)).toBeNull();
    expect(new Set(got.map((g) => g.ticketId)).size).toBe(got.length);
    expect(sortById(got.map((g) => ({ ...g })))).toEqual(expectedRows);
  });
});

describe('N-T19 ㉖ 실제 조립 생산자 [PostgreSQL core·ticket DB·실제 ticket-svc gRPC]', () => {
  test('N-T19 ㉖ 실제 조립: 생산자가 core 회차 창과 ticket 후보로 EMAIL·SMS 작업을 next_attempt_at=슬롯 시각으로 적는다', async () => {
    // now = 12-09 17:55 KST. 28시간 창의 끝은 12-10 21:55다
    const now = at(kst('2026-12-09T17:55:00'));
    const startsAt = kst('2026-12-10T20:00:00');
    const inWindow = await insertEvent({ startsAt, entryOpensAt: kst('2026-12-10T19:00:00') });
    const outside = await insertEvent({ startsAt: kst('2026-12-10T22:00:00'), entryOpensAt: null });
    const cancelled = await insertEvent({ startsAt, entryOpensAt: kst('2026-12-10T19:00:00'), status: 'CANCELLED' });
    const [h1, h2, h3, h4] = [fan(randomUUID()), fan(randomUUID()), fan(randomUUID()), fan(randomUUID())];
    // H1: 두 장 가운데 하나만 유효 키 → 24H 없음. H2: 키 없음. H3: 폐기된 키만 → 키 없음과 같다. H4: 양도 중이라 대상 아님
    const [h1a, h1b] = await issue(inWindow, h1, startsAt, 2);
    await addKey(h1a!, false);
    await setTicket(h1b!, { status: 'ACTIVE' });
    await issue(inWindow, h2, startsAt);
    const [h3a] = await issue(inWindow, h3, startsAt);
    await addKey(h3a!, true);
    const [h4a] = await issue(inWindow, h4, startsAt);
    await setTicket(h4a!, { status: 'TRANSFER_PENDING' });
    await issue(outside, h2, kst('2026-12-10T22:00:00'));
    await issue(cancelled, h2, startsAt);
    const all = [inWindow, outside, cancelled];

    // 내부 토큰이 틀린 조립: 후보 조회가 PERMISSION_DENIED로 실패하고, '후보 없음'으로 조용히 넘어가지 않는다
    const wrong = new WalletOpenReminderProducer({ events: new DrizzleNotificationEventDirectory(appDb), source: source({ token: randomUUID() }), intake: svc.app.get(NotificationIntake), clock });
    await expect(wrong.runOnce(now)).rejects.toThrow(/PERMISSION_DENIED/);
    expect(await jobs(all)).toEqual([]);

    const result = await producer().runOnce(now);
    expect(result.created).toBe(16);

    // 슬롯 시각(정본 규칙으로 계산): D-1 = 12-10의 전날 18:00, DAY = 12-10 09:00(입장 19:00은 10:00 뒤), 24H = 입장 19:00의 24시간 전 12-09 19:00(밤 아님)
    const slots = { 'D-1': kst('2026-12-09T18:00:00'), DAY: kst('2026-12-10T09:00:00'), '24H': kst('2026-12-09T19:00:00') } as const;
    const plan: [string, readonly ('D-1' | 'DAY' | '24H')[]][] = [
      [h1, ['D-1', 'DAY']],
      [h2, ['D-1', 'DAY', '24H']],
      [h3, ['D-1', 'DAY', '24H']],
    ];
    const expected = plan
      .flatMap(([account, ss]) =>
        ss.flatMap((slot) =>
          (['EMAIL', 'SMS'] as const).map((channel) => ({
            dedup_key: jobKey(inWindow, slot, account, channel),
            kind: 'WALLET_OPEN_REMINDER',
            target_id: `${inWindow}:${slot}`,
            account_id: account,
            channel,
            status: 'PENDING',
            attempts: 0,
            next_attempt_at: slots[slot].toISOString(),
            expires_at: startsAt.toISOString(),
            varKeys: ['body', 'title', 'url'],
          })),
        ),
      )
      .sort((x, y) => (x.dedup_key < y.dedup_key ? -1 : 1));
    const rows = await jobs(all);
    expect(
      rows.map((r) => ({
        dedup_key: r.dedup_key,
        kind: r.kind,
        target_id: r.target_id,
        account_id: r.account_id,
        channel: r.channel,
        status: r.status,
        attempts: r.attempts,
        next_attempt_at: new Date(r.next_attempt_at).toISOString(),
        expires_at: new Date(r.expires_at).toISOString(),
        varKeys: Object.keys(r.vars).sort(),
      })),
    ).toEqual(expected);

    // 같은 now로 한 번 더 돌면 중복 키에 걸려 새 행이 없다
    const again = await producer().runOnce(now);
    expect(again).toMatchObject({ created: 0, duplicate: 16 });
    expect((await jobs(all)).length).toBe(16);
  });
});

describe('N-T19 ㉗ 실제 저장소의 워커 [PostgreSQL core·ticket DB·실제 ticket-svc gRPC]', () => {
  test('N-T19 ㉗ 실제 저장소의 워커: 슬롯 전에는 집지 않고, 슬롯에 보내며, 키 등록·보유자 변경·회차 시각 변경은 EXPIRED와 사유를 남긴다', async () => {
    // now = 12-16 17:55 KST. 네 회차 모두 12-17 20:00 시작·19:00 입장이라 D-1 = 12-16 18:00, 24H = 12-16 19:00, DAY = 12-17 09:00이다
    const now = at(kst('2026-12-16T17:55:00'));
    const startsAt = kst('2026-12-17T20:00:00');
    const entry = kst('2026-12-17T19:00:00');
    const d1At = kst('2026-12-16T18:00:00');
    const h24At = kst('2026-12-16T19:00:00');
    const [eSend, eKey, eHolder, eTime] = [await insertEvent({ startsAt, entryOpensAt: entry }), await insertEvent({ startsAt, entryOpensAt: entry }), await insertEvent({ startsAt, entryOpensAt: entry }), await insertEvent({ startsAt, entryOpensAt: entry })];
    const [s, k, t, m] = [fan(randomUUID()), fan(randomUUID()), fan(randomUUID()), fan(randomUUID())];
    await issue(eSend, s, startsAt);
    const [kTicket] = await issue(eKey, k, startsAt);
    const [tTicket] = await issue(eHolder, t, startsAt);
    await issue(eTime, m, startsAt);
    expect(await producer().runOnce(now)).toMatchObject({ created: 24 });
    const all = [eSend, eKey, eHolder, eTime];
    const keys = (eventId: string, slot: 'D-1' | 'DAY' | '24H', account: string) => [jobKey(eventId, slot, account, 'EMAIL'), jobKey(eventId, slot, account, 'SMS')];

    // 슬롯 1ms 전: 아무것도 집지 않는다
    const early = await worker().processDue(at(new Date(d1At.getTime() - 1)));
    expect(early.attempted).toBe(0);
    expect((await jobs(all)).every((r) => r.status === 'PENDING' && r.attempts === 0)).toBe(true);
    expect(mail.sent).toHaveLength(0);
    expect(await deliveries((await jobs(all)).map((r) => r.dedup_key))).toEqual({});

    // 슬롯 전에 원천이 바뀐다: 양도 수락으로 보유자가 바뀌고(ticket DB), 회차 시작이 21:00으로 늦춰진다(core DB)
    await setTicket(tTicket!, { accountId: randomUUID() });
    await admin.pool.query('update event set starts_at = $2, ends_at = $3 where id = $1', [eTime, kst('2026-12-17T21:00:00'), kst('2026-12-17T23:00:00')]);
    const before = await suppressedCounts();

    const atSlot = await worker().processDue(at(d1At));
    expect(atSlot).toMatchObject({ attempted: 8, sent: 4, expired: 4 });
    const d1Keys = [...keys(eSend, 'D-1', s), ...keys(eKey, 'D-1', k), ...keys(eHolder, 'D-1', t), ...keys(eTime, 'D-1', m)];
    expect(await deliveries(d1Keys)).toEqual({
      [jobKey(eSend, 'D-1', s, 'EMAIL')]: ['SENT'],
      [jobKey(eSend, 'D-1', s, 'SMS')]: ['SENT'],
      [jobKey(eKey, 'D-1', k, 'EMAIL')]: ['SENT'],
      [jobKey(eKey, 'D-1', k, 'SMS')]: ['SENT'],
      [jobKey(eHolder, 'D-1', t, 'EMAIL')]: ['EXPIRED'],
      [jobKey(eHolder, 'D-1', t, 'SMS')]: ['EXPIRED'],
      [jobKey(eTime, 'D-1', m, 'EMAIL')]: ['EXPIRED'],
      [jobKey(eTime, 'D-1', m, 'SMS')]: ['EXPIRED'],
    });
    for (const key of d1Keys) expect(await jobOf(key)).toBeUndefined();
    expect(mail.sent.map((x) => x.messageKey).sort()).toEqual([jobKey(eKey, 'D-1', k, 'EMAIL'), jobKey(eSend, 'D-1', s, 'EMAIL')].sort());
    expect(sms.sent!.map((x) => x.messageKey).sort()).toEqual([jobKey(eKey, 'D-1', k, 'SMS'), jobKey(eSend, 'D-1', s, 'SMS')].sort());
    const afterSlot = await suppressedCounts();
    expect(delta(before, afterSlot, 'wallet-ticket-changed')).toBe(2);
    expect(delta(before, afterSlot, 'wallet-event-changed')).toBe(2);
    expect(delta(before, afterSlot, 'wallet-key-registered')).toBe(0);

    // 24H 전에 K가 입장 키를 등록한다
    await addKey(kTicket!, false);
    const h24 = await worker().processDue(at(h24At));
    expect(h24).toMatchObject({ attempted: 8, sent: 2, expired: 6 });
    expect(await deliveries([...keys(eSend, '24H', s), ...keys(eKey, '24H', k), ...keys(eHolder, '24H', t), ...keys(eTime, '24H', m)])).toEqual({
      [jobKey(eSend, '24H', s, 'EMAIL')]: ['SENT'],
      [jobKey(eSend, '24H', s, 'SMS')]: ['SENT'],
      [jobKey(eKey, '24H', k, 'EMAIL')]: ['EXPIRED'],
      [jobKey(eKey, '24H', k, 'SMS')]: ['EXPIRED'],
      [jobKey(eHolder, '24H', t, 'EMAIL')]: ['EXPIRED'],
      [jobKey(eHolder, '24H', t, 'SMS')]: ['EXPIRED'],
      [jobKey(eTime, '24H', m, 'EMAIL')]: ['EXPIRED'],
      [jobKey(eTime, '24H', m, 'SMS')]: ['EXPIRED'],
    });
    const after24 = await suppressedCounts();
    expect(delta(afterSlot, after24, 'wallet-key-registered')).toBe(2);
    expect(delta(afterSlot, after24, 'wallet-ticket-changed')).toBe(2);
    expect(delta(afterSlot, after24, 'wallet-event-changed')).toBe(2);
    // DAY 작업(12-17 09:00)은 아직 그대로다
    expect((await jobs(all)).map((r) => r.target_id.split(':')[1])).toEqual(Array.from({ length: 8 }, () => 'DAY'));
  });
});

describe('N-T19 ㉘ 재시도한 월렛 안내 [PostgreSQL core·ticket DB·실제 ticket-svc gRPC] (D1)', () => {
  test('N-T19 ㉘ ① 재시도: 메일 5xx로 다시 집힌 월렛 안내는 회차·보유자·키가 그대로면 다음 시도에 보낸다(D1)', async () => {
    // now = 12-22 17:55 KST, 회차 12-23 20:00 시작·19:00 입장 → D-1 = 12-22 18:00
    const now = at(kst('2026-12-22T17:55:00'));
    const startsAt = kst('2026-12-23T20:00:00');
    const eventId = await insertEvent({ startsAt, entryOpensAt: kst('2026-12-23T19:00:00') });
    const holder = fan(randomUUID());
    await issue(eventId, holder, startsAt);
    expect(await producer().runOnce(now)).toMatchObject({ created: 6 });
    const slotAt = kst('2026-12-22T18:00:00');
    const emailKey = jobKey(eventId, 'D-1', holder, 'EMAIL');
    const smsKey = jobKey(eventId, 'D-1', holder, 'SMS');
    const before = await suppressedCounts();

    mail.fail.push(new MailTransportError('RETRYABLE', 'mail provider 503', 503));
    expect(await worker().processDue(at(slotAt))).toMatchObject({ attempted: 2, sent: 1, retrying: 1, expired: 0 });
    // 5xx는 간격을 두고 다시 보낸다. 첫 간격은 1분이다(notify §12 N-T19 '1분·5분…'). 저장소가 next_attempt_at을 옮겼다
    const retryAt = new Date(slotAt.getTime() + MINUTE);
    const retried = await jobOf(emailKey);
    expect(retried).toMatchObject({ status: 'RETRYING', attempts: 1 });
    expect(new Date(retried!.next_attempt_at).toISOString()).toBe(retryAt.toISOString());
    expect(await deliveries([emailKey, smsKey])).toEqual({ [smsKey]: ['SENT'] });

    // 다시 집힌 시도: 회차·보유자·티켓·키가 그대로라 보낸다(EXPIRED·wallet-event-changed가 아니다)
    expect(await worker().processDue(at(retryAt))).toMatchObject({ attempted: 1, sent: 1, expired: 0 });
    expect(await deliveries([emailKey])).toEqual({ [emailKey]: ['SENT'] });
    expect(await jobOf(emailKey)).toBeUndefined();
    expect(mail.sent.map((x) => x.messageKey)).toEqual([emailKey]);
    expect(delta(before, await suppressedCounts(), 'wallet-event-changed')).toBe(0);
  });

  test('N-T19 ㉘ ② 재시도: 재확인 조회가 닿지 않아 다시 집힌 월렛 안내는 다음 시도에 실제 ticket 서버로 확인하고 보낸다(D1)', async () => {
    // now = 12-29 17:55 KST, 회차 12-30 20:00 시작·19:00 입장 → D-1 = 12-29 18:00
    const now = at(kst('2026-12-29T17:55:00'));
    const startsAt = kst('2026-12-30T20:00:00');
    const eventId = await insertEvent({ startsAt, entryOpensAt: kst('2026-12-30T19:00:00') });
    const holder = fan(randomUUID());
    await issue(eventId, holder, startsAt);
    expect(await producer().runOnce(now)).toMatchObject({ created: 6 });
    const slotAt = kst('2026-12-29T18:00:00');
    const d1Keys = [jobKey(eventId, 'D-1', holder, 'EMAIL'), jobKey(eventId, 'D-1', holder, 'SMS')];
    const before = await suppressedCounts();

    // 첫 시도의 워커: 같은 DB 저장소(core_notify)·진짜 가드, 다만 가드의 후보 원천이 닫힌 포트를 가리킨다(ticket-svc 장애)
    const down = new FanNotificationWorker({
      store: new DrizzleFanNotifyStore(notifyDb),
      mail,
      push: new FakePushTransport(),
      sms,
      recipients,
      clock,
      optOutKey: OPTOUT_KEY,
      signals,
      walletReminderGuard: new WalletReminderGuard({ source: source({ address: `127.0.0.1:${await closedPort()}` }), events: new DrizzleNotificationEventDirectory(appDb), clock }),
    });
    expect(await down.processDue(at(slotAt))).toMatchObject({ attempted: 2, sent: 0, retrying: 2, expired: 0 });
    const retried = await Promise.all(d1Keys.map((key) => jobOf(key)));
    for (const r of retried) {
      expect(r).toMatchObject({ status: 'RETRYING', attempts: 1 });
      expect(new Date(r!.next_attempt_at).getTime()).toBeGreaterThan(slotAt.getTime());
    }
    expect(mail.sent).toHaveLength(0);
    expect(await deliveries(d1Keys)).toEqual({});

    // 다음 시도: 실제 ticket 서버를 가리키는 조립 워커가 다시 집는다. 아무것도 바뀌지 않았으므로 보낸다
    const retryAt = new Date(Math.max(...retried.map((r) => new Date(r!.next_attempt_at).getTime())));
    expect(await worker().processDue(at(retryAt))).toMatchObject({ attempted: 2, sent: 2, expired: 0 });
    expect(await deliveries(d1Keys)).toEqual({ [d1Keys[0]!]: ['SENT'], [d1Keys[1]!]: ['SENT'] });
    expect(delta(before, await suppressedCounts(), 'wallet-event-changed')).toBe(0);
  });
});
