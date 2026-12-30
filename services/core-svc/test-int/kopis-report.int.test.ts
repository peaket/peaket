// 공연예술통합전산망 1일 전송 통합 시험(실제 PostgreSQL 18, R-T16 ⑩⑪, AC-10·AC-11, docs/features/transfer-refund.md §11 R-T16·§13,
// docs/data.md kopis_report, ADR-0433 결정 3·4·5·6, 계획 docs/review/plans/F-07-16.md §3.2·§5).
// - ⑩ 본 시나리오: 마이그레이션 0076 + 전송 기록 DB 어댑터(core_maintenance 로그인) + 대역 서버(test/kopis-simulator.ts) + HTTP 어댑터 + 정비 일(MaintenanceRunner).
//   D 대사 완료 → D+1 하루 동안 대역 서버 멈춤(깨어남 여러 번, D+2 00:00 KST 하루 넘김 경보 행마다 한 번) → D+2 복구 → D·D+1 모두 SENT.
//   대역 서버가 받은 본문의 원장 숫자로 다시 센 해시 = kopis_report.payload_hash = 원장에서 센 해시(시험이 따로 센 independentLedgerHash).
//   원장은 메모리 대역(실제 원장 어댑터는 남긴 몫 G-1), 공연 쪽 항목·CS 처리함·온세일 일정은 경계 대역이다.
// - ⑫ 공연 쪽 항목 DB 어댑터(공연·회차·공연장·아티스트·기획사·가격 등급 표 → KopisEventFacts, 칸 대응은 계획 §3.5, 시험 리뷰 RV-02). ⑩도 이 어댑터로 읽는다.
// - ⑪ 0076: 기본 키 (report_date, event_id) 중복 거부, status CHECK 세 값, payload_hash 64자 소문자 16진 CHECK, attempts >= 0, 정비 역할만 쓰기(core_app 거부).
// 인터페이스 빈칸(계획 §3.1에 어댑터 이름이 없어 이 시험이 고름): new DrizzleKopisReportStore(database: Database), new DrizzleKopisCatalogFacts(database: Database). 계획 '실패 확인' 절에 적었다.
import { createDatabase, fakeClock, MaintenanceRunner, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleKopisCatalogFacts, DrizzleKopisReportRecords, DrizzleKopisReportStore, HttpKopisGateway, type KopisEventFacts, KopisSignals, kopisReportTasks, MemoryReconciledLedger } from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, EVENT_C, kst, RecordingCases, RecordingLog, type ReporterDeps, ScriptedOnsale, totals } from '../test/kopis-doubles.js';
import { independentLedgerHash, type KopisSimulator, startKopisSimulator } from '../test/kopis-simulator.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const PROMOTER = '0193a5f0-0000-7000-8000-0000000000a1';
const PLACE = '0193a5f0-0000-7000-8000-0000000000a2';
const PRODUCTION = '0193a5f0-0000-7000-8000-0000000000a3';
const PRODUCTION_2 = '0193a5f0-0000-7000-8000-0000000000a4';
const VENUE = '0193a5f0-0000-7000-8000-0000000000a5';
const CANCELLED_EVENT = '0193a5f0-0000-7000-8000-0000000000a6';
const ARTIST_1 = '0193a5f0-0000-7000-8000-0000000000b1';
const ARTIST_2 = '0193a5f0-0000-7000-8000-0000000000b2';
const D = '2026-12-01';
const D1 = '2026-12-02';
const HASH = 'a'.repeat(64);

let pg: PostgresContainer;
let admin: Database;
let maintenance: Database;
let app: Database;
let sim: KopisSimulator;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-kopis-report-test-admin', max: 4 });
  maintenance = await loginFor(admin, pg, 'rt16_core_maintenance', 'core_maintenance', 4);
  app = await loginFor(admin, pg, 'rt16_core_app', 'core_app', 2);
  // 전송 기록이 회차를 가리킬 수 있게 회차 행을 심는다(관리자 연결 SQL)
  const q = (text: string, params: unknown[]) => admin.pool.query(text, params);
  await q('insert into promoter (id, legal_name, commission_rate_bp) values ($1, $2, $3)', [PROMOTER, '(주)스텔라엔터테인먼트', 1000]);
  await q('insert into place (id, name, address, region, created_by) values ($1, $2, $3, $4, $5)', [PLACE, '피켓홀', '서울 어딘가 1', '서울', PROMOTER]);
  // 공연 P: 관람 연령·전산망 칸(제작사·안내 사항)·아티스트 둘(보이는 순서를 넣은 차례와 거꾸로)·배치본의 가격 등급 둘(보이는 순서와 거꾸로)
  await q(
    `insert into production (id, promoter_id, place_id, title, genre, age_rating, kopis_fields, sale_review)
     values ($1, $2, $3, '피켓 겨울 콘서트', '콘서트', '만 7세 이상', $4::jsonb, 'DRAFT')`,
    [PRODUCTION, PROMOTER, PLACE, JSON.stringify({ producer: '(주)피켓프로덕션', notice: '공연 시작 뒤 입장이 제한됩니다.' })],
  );
  await q('insert into artist (id, name, created_by) values ($1, $2, $3), ($4, $5, $3)', [ARTIST_1, '이연주', PROMOTER, ARTIST_2, '김가수']);
  await q('insert into production_artist (production_id, artist_id, sort_order) values ($1, $2, 1), ($1, $3, 0)', [PRODUCTION, ARTIST_1, ARTIST_2]);
  await q("insert into venue (id, kind, promoter_id) values ($1, 'LAYOUT', $2)", [VENUE, PROMOTER]);
  await q("insert into price_tier (venue_id, tier_id, promoter_id, name, price, display_order) values ($1, 'R', $2, 'R석', 132000, 1), ($1, 'VIP', $2, 'VIP석', 154000, 0)", [VENUE, PROMOTER]);
  // 공연 P2: 선택 칸이 모두 비었다(관람 연령·전산망 칸·아티스트·배치본 없음)
  await q("insert into production (id, promoter_id, place_id, title, genre, sale_review) values ($1, $2, $3, '피켓 소극장', '연극', 'DRAFT')", [PRODUCTION_2, PROMOTER, PLACE]);
  const event = (id: string, production: string, venue: string | null, startsLocal: string, status = 'SCHEDULED') =>
    q('insert into event (id, production_id, promoter_id, venue_id, open_at, starts_at, ends_at, status, version) values ($1, $2, $3, $4, $5, $6, $7, $8, 1)', [
      id,
      production,
      PROMOTER,
      venue,
      new Date('2026-11-01T11:00:00+09:00'),
      new Date(`${startsLocal}+09:00`),
      new Date(new Date(`${startsLocal}+09:00`).getTime() + 2 * 3_600_000),
      status,
    ]);
  await event(EVENT_A, PRODUCTION, VENUE, '2026-12-01T19:00');
  await event(EVENT_B, PRODUCTION, VENUE, '2026-12-02T19:00');
  // 취소한 회차는 공연 기간에 들지 않는다
  await event(CANCELLED_EVENT, PRODUCTION, VENUE, '2026-12-20T19:00', 'CANCELLED');
  await event(EVENT_C, PRODUCTION_2, null, '2026-12-05T15:00');
  sim = await startKopisSimulator();
}, 180_000);

afterAll(async () => {
  await sim?.close();
  await app?.close();
  await maintenance?.close();
  await admin?.close();
  pg?.stop();
});

interface Row {
  report_date: string;
  event_id: string;
  payload_hash: string;
  status: string;
  attempts: number;
  sent_at: Date | null;
  overdue_raised_at: Date | null;
}

const rows = async (): Promise<Row[]> =>
  (
    await admin.pool.query<Row>(
      "select to_char(report_date, 'YYYY-MM-DD') as report_date, event_id::text, payload_hash, status, attempts, sent_at, overdue_raised_at from kopis_report order by report_date, event_id",
    )
  ).rows;

/** 실패한 질의의 SQLSTATE(성공하면 'OK') */
async function sqlState(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'OK',
    (err: unknown) => String((err as { code?: unknown }).code),
  );
}

describe('R-T16 ⑩ 대역 서버 하루 장애 뒤 다음 날 누락분을 함께 보내고 원장 해시가 세 곳에서 같다', () => {
  test('R-T16 ⑩ D 대사 완료 → D+1 하루 멈춤(경보 행마다 한 번) → D+2 복구 → D·D+1 SENT, 받은 본문으로 다시 센 해시 = payload_hash = 원장 해시', async () => {
    const clock = fakeClock({ now: kst('2026-12-02T00:30') });
    const ledger = new MemoryReconciledLedger();
    const ledgerD = [totals(EVENT_A, { approvedCount: 6, ticketCount: 11, approvedAmount: 1_452_000, refundedCount: 1, refundedTicketCount: 2, refundedAmount: 264_000 }), totals(EVENT_B)];
    const ledgerD1 = [totals(EVENT_A, { approvedCount: 2, ticketCount: 2, approvedAmount: 264_000, refundedCount: 0, refundedTicketCount: 0, refundedAmount: 0 }), totals(EVENT_B, { approvedAmount: 308_000 })];
    await ledger.reconcile(D, ledgerD);
    const cases = new RecordingCases();
    const log = new RecordingLog();
    const signals = new KopisSignals();
    const onsale = new ScriptedOnsale();
    const deps: ReporterDeps = {
      ledger,
      catalog: new DrizzleKopisCatalogFacts(maintenance),
      gateway: new HttpKopisGateway({ baseUrl: sim.url, timeoutMs: 2_000 }),
      store: new DrizzleKopisReportStore(maintenance),
      cases,
      onsale: onsale satisfies ReporterDeps['onsale'],
      clock,
      signals,
      log: log satisfies ReporterDeps['log'],
    };
    const runner = new MaintenanceRunner({ service: 'core-svc', clock, leader: { isLeader: () => true }, tasks: kopisReportTasks(deps), leaderPollMs: 3_600_000 });
    const at = async (local: string) => {
      clock.advance(kst(local) - clock.now());
      return runner.tick();
    };

    // D+1(12-02) 하루 동안 대역 서버가 멈춰 있다. 여러 번 깨어나도 모두 실패한다
    sim.stop();
    for (const t of ['2026-12-02T00:30', '2026-12-02T06:00', '2026-12-02T12:00', '2026-12-02T23:50']) {
      expect(await at(t), t).toEqual({ ran: [], failed: [] });
    }
    expect((await rows()).map((r) => ({ d: r.report_date, e: r.event_id, s: r.status, a: r.attempts }))).toEqual([
      { d: D, e: EVENT_A, s: 'RETRYING', a: 4 },
      { d: D, e: EVENT_B, s: 'RETRYING', a: 4 },
    ]);
    expect(sim.accepted).toEqual([]);
    expect(log.of('kopis-report-overdue')).toEqual([]);

    // D+2 00:00 KST: 아직 멈춤 → D의 두 행이 하루 넘김. 경보·CS 건은 행마다 한 번
    await at('2026-12-03T00:00');
    await at('2026-12-03T00:10');
    expect((await rows()).map((r) => ({ s: r.status, o: r.overdue_raised_at?.toISOString() ?? null }))).toEqual([
      { s: 'FAILED', o: '2026-12-02T15:00:00.000Z' },
      { s: 'FAILED', o: '2026-12-02T15:00:00.000Z' },
    ]);
    expect(log.of('kopis-report-overdue').map((l) => l.obj.eventId).sort()).toEqual([EVENT_A, EVENT_B]);
    expect(cases.raised.map((c) => `${c.reportDate}/${c.eventId}`).sort()).toEqual([`${D}/${EVENT_A}`, `${D}/${EVENT_B}`]);
    // 같은 날 두 회차가 넘겼으니 연속 실패 일수는 1(시험 리뷰 RV-03)
    expect((await signals.failedDays.get()).values[0]?.value ?? 0).toBe(1);

    // D+2 아침: D+1 대사가 끝나고 대역 서버가 살아난다 → D·D+1을 함께, 오래된 날부터 보낸다
    await ledger.reconcile(D1, ledgerD1);
    sim.resume();
    expect(await at('2026-12-03T09:00')).toEqual({ ran: ['kopis-report'], failed: [] });

    const stored = await rows();
    expect(stored.map((r) => ({ d: r.report_date, e: r.event_id, s: r.status }))).toEqual([
      { d: D, e: EVENT_A, s: 'SENT' },
      { d: D, e: EVENT_B, s: 'SENT' },
      { d: D1, e: EVENT_A, s: 'SENT' },
      { d: D1, e: EVENT_B, s: 'SENT' },
    ]);
    expect(stored.map((r) => r.sent_at?.toISOString())).toEqual(Array(4).fill('2026-12-03T00:00:00.000Z'));
    expect(stored.slice(2).map((r) => r.overdue_raised_at)).toEqual([null, null]);
    expect(sim.accepted.map((a) => a.reportDate)).toEqual([D, D, D1, D1]);
    // 본문의 공연 쪽 항목은 DB에서 읽었다
    expect(sim.accepted[0]!.body.items).toMatchObject({ title: '피켓 겨울 콘서트', cast: ['김가수', '이연주'], producer: '(주)피켓프로덕션', ticketSeller: 'PEAKET' });

    // 해시 세 곳: 대역 서버가 받은 본문의 원장 숫자로 다시 센 값 = kopis_report.payload_hash = 원장 합으로 따로 센 값
    const fromLedger = new Map<string, string>([...ledgerD.map((t) => [`${D}/${t.eventId}`, independentLedgerHash(D, t.eventId, t)] as const), ...ledgerD1.map((t) => [`${D1}/${t.eventId}`, independentLedgerHash(D1, t.eventId, t)] as const)]);
    for (const r of stored) {
      const key = `${r.report_date}/${r.event_id}`;
      const received = sim.accepted.find((a) => `${a.reportDate}/${a.eventId}` === key);
      expect(received?.recountedHash, key).toBe(r.payload_hash);
      expect(r.payload_hash, key).toBe(fromLedger.get(key));
      expect(received?.ledgerHash, key).toBe(r.payload_hash);
    }
    expect(log.of('kopis-report-overdue')).toHaveLength(2);
    expect((await signals.failedDays.get()).values[0]?.value ?? 0).toBe(0);
  });
});

describe('R-T16 ⑫ 공연 쪽 항목 DB 어댑터(정비 역할로 읽기)', () => {
  test('R-T16 ⑫ 공연·회차·공연장·아티스트·기획사·가격 등급 표에서 10개 항목의 공연 쪽 칸을 읽는다', async () => {
    const got = await new DrizzleKopisCatalogFacts(maintenance).facts([EVENT_A, EVENT_B]);
    const common = {
      // 1 명칭·종류 ← production.title·genre
      title: '피켓 겨울 콘서트',
      genre: '콘서트',
      // 2 기간 ← 취소하지 않은 회차 시작의 KST 날짜 최소~최대, 장소 ← place.name
      periodStart: '2026-12-01',
      periodEnd: '2026-12-02',
      placeName: '피켓홀',
      // 6 관람 가능 연령 ← production.age_rating
      ageRating: '만 7세 이상',
      // 7 출연진 ← artist.name(production_artist.sort_order 차례), 제작사 ← kopis_fields.producer, 기획사 ← promoter.legal_name
      cast: ['김가수', '이연주'],
      producer: '(주)피켓프로덕션',
      promoterName: '(주)스텔라엔터테인먼트',
      // 8 좌석 등급·요금 ← 회차 배치본의 price_tier(display_order 차례)
      tiers: [
        { name: 'VIP석', price: 154_000 },
        { name: 'R석', price: 132_000 },
      ],
      // 10 안내 사항 ← kopis_fields.notice
      notice: '공연 시작 뒤 입장이 제한됩니다.',
    };
    // 3 시간 ← event.starts_at(ISO, UTC)
    expect(got.get(EVENT_A)).toEqual({ eventId: EVENT_A, ...common, startsAt: '2026-12-01T10:00:00.000Z' } satisfies KopisEventFacts);
    expect(got.get(EVENT_B)).toEqual({ eventId: EVENT_B, ...common, startsAt: '2026-12-02T10:00:00.000Z' } satisfies KopisEventFacts);
    expect([...got.keys()].sort()).toEqual([EVENT_A, EVENT_B]);
  });

  test('R-T16 ⑫ 선택 칸이 빈 공연은 null·빈 목록이고, 모르는 회차는 돌려주지 않는다', async () => {
    const unknown = '0193a5f0-0000-7000-8000-0000000000ff';
    const got = await new DrizzleKopisCatalogFacts(maintenance).facts([EVENT_C, unknown]);
    expect(got.get(EVENT_C)).toEqual({
      eventId: EVENT_C,
      title: '피켓 소극장',
      genre: '연극',
      periodStart: '2026-12-05',
      periodEnd: '2026-12-05',
      placeName: '피켓홀',
      startsAt: '2026-12-05T06:00:00.000Z',
      ageRating: null,
      cast: [],
      producer: null,
      promoterName: '(주)스텔라엔터테인먼트',
      tiers: [],
      notice: null,
    } satisfies KopisEventFacts);
    expect(got.has(unknown)).toBe(false);
    expect(got.size).toBe(1);
    expect((await new DrizzleKopisCatalogFacts(maintenance).facts([])).size).toBe(0);
  });
});

describe('R-T16 ⑪ 마이그레이션 0076 kopis_report', () => {
  const insert = (db: Database, o: { date: string; event: string; hash?: string; status?: string; attempts?: number }) =>
    db.pool.query('insert into kopis_report (report_date, event_id, payload_hash, status, attempts, created_at, updated_at) values ($1, $2, $3, $4, $5, now(), now())', [
      o.date,
      o.event,
      o.hash ?? HASH,
      o.status ?? 'RETRYING',
      o.attempts ?? 1,
    ]);

  test('R-T16 ⑪ 기본 키 (report_date, event_id) 중복을 거부한다(날짜나 회차가 다르면 받는다)', async () => {
    expect(await sqlState(insert(maintenance, { date: '2026-11-20', event: EVENT_A }))).toBe('OK');
    expect(await sqlState(insert(maintenance, { date: '2026-11-20', event: EVENT_A, status: 'SENT' }))).toBe('23505');
    expect(await sqlState(insert(maintenance, { date: '2026-11-21', event: EVENT_A }))).toBe('OK');
    expect(await sqlState(insert(maintenance, { date: '2026-11-20', event: EVENT_B }))).toBe('OK');
  });

  test('R-T16 ⑪ status는 SENT·FAILED·RETRYING만, payload_hash는 64자 소문자 16진만, attempts는 0 이상만 받는다', async () => {
    for (const [i, status] of ['SENT', 'FAILED', 'RETRYING'].entries()) {
      expect(await sqlState(insert(maintenance, { date: `2026-11-1${i}`, event: EVENT_B, status })), status).toBe('OK');
    }
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, status: 'DONE' }))).toBe('23514');
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, status: 'sent' }))).toBe('23514');
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, hash: 'A'.repeat(64) }))).toBe('23514');
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, hash: 'a'.repeat(63) }))).toBe('23514');
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, hash: 'g'.repeat(64) }))).toBe('23514');
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, attempts: -1 }))).toBe('23514');
    expect(await sqlState(insert(maintenance, { date: '2026-11-05', event: EVENT_B, attempts: 0 }))).toBe('OK');
  });

  test('R-T16 ⑪ 정비 역할(core_maintenance)은 읽고 쓰고 고치며, 서비스 역할(core_app)은 쓰지도 읽지도 못한다', async () => {
    expect(await sqlState(insert(maintenance, { date: '2026-11-25', event: EVENT_A }))).toBe('OK');
    expect(await sqlState(maintenance.pool.query("update kopis_report set status = 'SENT', sent_at = now() where report_date = '2026-11-25' and event_id = $1", [EVENT_A]))).toBe('OK');
    expect((await maintenance.pool.query("select status from kopis_report where report_date = '2026-11-25' and event_id = $1", [EVENT_A])).rows).toEqual([{ status: 'SENT' }]);

    expect(await sqlState(insert(app, { date: '2026-11-26', event: EVENT_A }))).toBe('42501');
    expect(await sqlState(app.pool.query("update kopis_report set status = 'FAILED' where report_date = '2026-11-25'"))).toBe('42501');
    expect(await sqlState(app.pool.query('select 1 from kopis_report'))).toBe('42501');
  });

  test('SCR-065_FR-054 관제 역할(core_ops)은 이 파트너사의 기록만 최근 날부터 이어 읽고, 쓰지는 못한다', async () => {
    const ops = await loginFor(admin, pg, 'rt16_core_ops', 'core_ops', 2);
    const records = new DrizzleKopisReportRecords(ops);
    const all = await records.ofPromoter({ promoterId: PROMOTER, limit: 1000 });
    const { rows } = await maintenance.pool.query('select report_date::text as d, event_id as e from kopis_report order by report_date desc, event_id desc');
    expect(all.length).toBeGreaterThan(3);
    expect(all.map((r) => [r.reportDate, r.eventId])).toEqual(rows.map((r: { d: string; e: string }) => [r.d, r.e]));
    expect(all.find((r) => r.eventId === EVENT_A)).toMatchObject({ title: '피켓 겨울 콘서트', startsAt: expect.any(Date), attempts: expect.any(Number) });
    const [first, second] = all;
    expect(await records.ofPromoter({ promoterId: PROMOTER, after: first!, limit: 1 })).toEqual([second]);
    expect(await records.ofPromoter({ promoterId: PLACE, limit: 10 })).toEqual([]);
    expect(await sqlState(insert(ops, { date: '2026-11-27', event: EVENT_A }))).toBe('42501');
  });
});
