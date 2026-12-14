// F-06-3 IR-02: 실제 payment-svc 앞에서 만료 응답만 끊는 두 서비스 시험(시험 담당, 2026-12-14). 계획 §4.4 E-01~E-04.
// 정본: docs/features/settlement.md §5.1 '15시 만료의 구현'·'만료 응답 유실'·§13 J-T44 ①⑥⑨, docs/api/guidelines.md §8.1(시간 한도 10초 [가정]), ADR-0452 '고침'.
// 진짜: ops PayoutApprovals·Drizzle 원장·HttpPayoutPaymentClient, payment SettlementModule(컨트롤러·토큰 가드·Settlements·DrizzleSettlementStore), PostgreSQL 18 둘.
// 가짜: 둘 사이의 대리 서버(payment의 200을 받은 뒤 소켓만 끊는다), 발송기, 시계.
// payment-svc 원본을 상대 경로로 읽는다(authority-extraction.int.test.ts와 같은 방식, 의존 선언을 더하지 않는다). 실행 전에 payment-svc 의존 패키지 dist가 있어야 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDatabase, createService, type Database, ensureOutboxPartitions } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import {
  DrizzleSettlementPaymentSource,
  DrizzleSettlementStore,
  ManualPortonePayoutGateway,
  MemoryReauthVerifier,
  SettlementModule,
  type SettlementStore,
  UnavailableTossPayoutGateway,
} from '../../payment-svc/src/modules/settlement/index.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import { HttpPayoutPaymentClient, PayoutApprovals } from '../src/modules/payouts/index.js';
import { alertOf, approvalRow, COMMANDER, DUE, noticesOf, Outbound, PAYOUT_DATE, POSTPONED, TICK } from '../test/payout-expiry-unknown-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TOKEN = 'ir02-payment-internal';

let wall = DUE;
const clock = { now: () => wall, monotonicMs: () => wall };

/** 첫 만료 트랜잭션을 커밋 앞에서 붙잡을 수 있는 실제 저장소. 풀어 주면 진짜 조건부 갱신을 그대로 돈다 */
class GatedStore extends DrizzleSettlementStore {
  /** 붙잡을 다음 만료 하나. entered는 저장 직전에 닿았음을, done은 그 요청이 저장을 마친 값을 알린다 */
  hold: { entered: () => void; released: Promise<void>; done: (won: boolean) => void } | undefined;
  override async expirePayoutBatchAtomically(...args: Parameters<SettlementStore['expirePayoutBatchAtomically']>): Promise<boolean> {
    const hold = this.hold;
    this.hold = undefined;
    if (!hold) return super.expirePayoutBatchAtomically(...args);
    hold.entered();
    await hold.released;
    const won = await super.expirePayoutBatchAtomically(...args);
    hold.done(won);
    return won;
  }
}

/** payment 앞의 대리 서버. 요청은 그대로 넘기고, cutNext면 만료의 답을 끝까지 받은 뒤 ops 쪽 소켓만 끊는다 */
class CuttingProxy {
  cutNext = 0;
  /** 끊은 응답의 실제 상태와 본문(payment가 정말 커밋하고 답했는지) */
  readonly cut: { status: number; body: unknown }[] = [];
  readonly passed: unknown[] = [];
  /** 받은 만료 요청의 묶음 ID(끊은 것까지) */
  readonly expiries: string[] = [];
  #server: Server | undefined;

  async listen(target: string): Promise<string> {
    this.#server = createServer((req, res) => {
      void (async () => {
        if ((req.url ?? '').endsWith('/expiry')) this.expiries.push(req.url!.split('/').at(-2)!);
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const headers = { 'content-type': 'application/json', 'x-peaket-internal-token': String(req.headers['x-peaket-internal-token'] ?? '') };
        const reply = await fetch(`${target}${req.url}`, { method: req.method ?? 'GET', headers, ...(req.method === 'GET' ? {} : { body: Buffer.concat(chunks) }) });
        const text = await reply.text();
        const isExpiry = (req.url ?? '').endsWith('/expiry');
        if (isExpiry && this.cutNext > 0) {
          this.cutNext -= 1;
          this.cut.push({ status: reply.status, body: JSON.parse(text) as unknown });
          res.destroy();
          return;
        }
        if (isExpiry) this.passed.push(JSON.parse(text) as unknown);
        res.writeHead(reply.status, { 'content-type': reply.headers.get('content-type') ?? 'application/json' }).end(text);
      })().catch(() => res.destroy());
    });
    await new Promise<void>((resolve) => this.#server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.#server ? this.#server.close(() => resolve()) : resolve()));
  }
}

let opsPg: PostgresContainer | undefined;
let payPg: PostgresContainer | undefined;
let opsDb: Database;
let payDb: Database;
let payStore: GatedStore;
let paymentSvc: Awaited<ReturnType<typeof createService>> | undefined;
let paymentUrl: string;
let proxy: CuttingProxy;
let out: Outbound;
let app: PayoutApprovals;
let client: HttpPayoutPaymentClient;

beforeAll(async () => {
  [opsPg, payPg] = await Promise.all([startPostgres(), startPostgres()]);
  await migrateOps(opsPg.url);
  await migratePayment(payPg.url);
  opsDb = createDatabase({ url: opsPg.url, applicationName: 'ops-ir02-e2e' });
  payDb = createDatabase({ url: payPg.url, applicationName: 'payment-ir02-e2e' });
  // Outbox ID는 시험 시계의 UUIDv7이라 파티션도 같은 시계로 만든다
  await ensureOutboxPartitions(payDb, clock);
  payStore = new GatedStore(payDb, clock);
  // SettlementModule은 register 때 이 환경 값을 내부 토큰 가드에 넣는다
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  paymentSvc = await createService({
    name: 'payment-svc',
    module: SettlementModule.register({
      store: payStore,
      payments: new DrizzleSettlementPaymentSource(payDb),
      approvals: { verify: async () => undefined },
      saleSuspensions: { listSuspended: async () => new Set() },
      gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
      reauth: new MemoryReauthVerifier(),
    }),
    env: { PEAKET_ENV: 'ci', PORT: '0', PEAKET_MANAGEMENT_PORT: '0' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  paymentUrl = `http://127.0.0.1:${(await paymentSvc.listen('127.0.0.1')).port}`;
}, 240_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await paymentSvc?.close().catch(() => undefined);
  await opsDb?.close().catch(() => undefined);
  await payDb?.close().catch(() => undefined);
  opsPg?.stop();
  payPg?.stop();
});

beforeEach(async () => {
  await payDb.pool.query('truncate table payout_batch_audit, payout, payout_batch, settlement_statement, outbox cascade');
  await opsDb.pool.query('truncate table payout_expiry_attempt, approval_vote, payout_batch_approval, payout_approval, approval_request restart identity cascade');
  wall = DUE;
  out = new Outbound();
  proxy = new CuttingProxy();
  client = new HttpPayoutPaymentClient(await proxy.listen(paymentUrl), TOKEN);
  app = new PayoutApprovals({
    store: new DrizzlePayoutApprovalStore(opsDb),
    payments: client,
    reauth: { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) },
    clock,
  });
});

afterEach(async () => {
  await proxy?.close();
});

const tick = async (atMs: number) => {
  wall = atMs;
  return app.expireDue(atMs, out.ports());
};

/** 09시 작업이 만든 묶음 하나와 같은 지급일의 확정 정산서 셋(판매자 둘) */
const seed = async (): Promise<{ batchId: string; promoters: string[]; statements: string[] }> => {
  const batchId = randomUUID();
  const at = new Date(DUE - 6 * 3_600_000);
  const promoters = [randomUUID(), randomUUID()].sort();
  await payDb.pool.query(
    `insert into payout_batch (id, pg, pg_store, payout_date, total_amount, statement_count, approval_id, status, created_at, updated_at)
     values ($1, 'TOSS', 'STANDARD', $2, 6000000, 3, null, 'PREPARED', $3, $3)`,
    [batchId, PAYOUT_DATE, at],
  );
  const statements: string[] = [];
  for (const [promoterId, amount] of [[promoters[1], 1_000_000], [promoters[0], 2_000_000], [promoters[1], 3_000_000]] as const) {
    const id = randomUUID();
    await payDb.pool.query(
      `insert into settlement_statement (id, promoter_id, kind, event_id, pg, pg_store, gross_amount, refund_amount, commission_amount, commission_vat, payout_amount, status, payout_date, payout_batch_id, created_at, updated_at)
       values ($1, $2, 'EVENT', $3, 'TOSS', 'STANDARD', $4, 0, 0, 0, $4, 'CONFIRMED', $5, null, $6, $6)`,
      [id, promoterId, randomUUID(), amount, PAYOUT_DATE, at],
    );
    statements.push(id);
  }
  return { batchId, promoters, statements };
};

/** payment에 남은 만료의 자취: 묶음, 정산서 지급일, 감사, PAYOUT_HELD */
const paymentFacts = async (batchId: string) => ({
  batch: (await payDb.pool.query('select status, postponed_payout_date::text as postponed, postponed_promoter_ids as promoters from payout_batch where id = $1', [batchId])).rows,
  payoutDates: (await payDb.pool.query('select payout_date::text as d from settlement_statement order by id')).rows.map((r) => (r as { d: string }).d),
  expiredAudits: Number((await payDb.pool.query("select count(*)::int as n from payout_batch_audit where batch_id = $1 and event = 'EXPIRED'", [batchId])).rows[0]!.n),
  held: (await payDb.pool.query("select convert_from(payload, 'UTF8')::jsonb->>'statementId' as id from outbox where convert_from(payload, 'UTF8')::jsonb->>'type' = 'PAYOUT_HELD'")).rows.map((r) => (r as { id: string }).id).sort(),
});
const expiredOnce = (s: { promoters: string[]; statements: string[] }) => ({
  batch: [{ status: 'EXPIRED', postponed: POSTPONED, promoters: s.promoters }],
  payoutDates: [POSTPONED, POSTPONED, POSTPONED],
  expiredAudits: 1,
  held: [...s.statements].sort(),
});

describe('F-06-3 IR-02 실제 payment-svc와 잃어버린 만료 응답', () => {
  test('F-06-3 IR-02 J-T44 ⑥ E-01 payment가 만료를 커밋한 뒤 응답만 끊겨도 다음 바퀴가 판매자마다 한 번·경보 한 번을 낸다 [ASVS v5.0.0-2.3.3]', async () => {
    const s = await seed();
    proxy.cutNext = 1;

    expect(await tick(DUE)).toEqual({ expired: 0, failed: 1 });
    // 끊은 응답은 진짜 첫 만료의 200이었다
    expect(proxy.cut).toEqual([{ status: 200, body: { batchId: s.batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: s.promoters, firstExpiry: true } }]);
    expect(await paymentFacts(s.batchId)).toEqual(expiredOnce(s));
    expect({ sent: out.sent, opened: out.opened }).toEqual({ sent: [], opened: [] });

    expect(await tick(DUE + TICK)).toEqual({ expired: 1, failed: 0 });
    // payment는 처음 날짜·목록을 그대로 주고 firstExpiry만 거짓이다. 그래도 ops가 알림을 맡는다
    expect(proxy.passed).toEqual([{ batchId: s.batchId, status: 'EXPIRED', postponedPayoutDate: POSTPONED, promoterIds: s.promoters, firstExpiry: false }]);
    expect(out.sent).toEqual(noticesOf(s.batchId, s.promoters));
    expect(out.opened).toEqual([alertOf(s.batchId)]);

    expect(await tick(DUE + 2 * TICK)).toEqual({ expired: 0, failed: 0 });
    expect({ sent: out.sent.length, opened: out.opened.length }).toEqual({ sent: 2, opened: 1 });
    expect(await paymentFacts(s.batchId)).toEqual(expiredOnce(s));
  });

  // real-time: ops 어댑터의 시간 한도 10초(guidelines §8.1 [가정])는 AbortSignal.timeout이라 가짜 시계로 흐르지 않는다. 실제로 한 번 기다린다 F-06-3 IR-02
  test('F-06-3 IR-02 J-T44 ⑥ E-02 첫 요청이 payment 커밋 앞에 멈춘 채 시간 초과되고 둘째가 만료한 뒤 첫 요청이 늦게 돌아도 만료·감사·알림은 한 번이다 [ASVS v5.0.0-2.3.4]', { timeout: 60_000 }, async () => {
    const s = await seed();
    let release!: () => void;
    let entered!: () => void;
    let finished!: (won: boolean) => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (entered = resolve));
    const late = new Promise<boolean>((resolve) => (finished = resolve));
    payStore.hold = { entered, released, done: finished };

    try {
      const first = tick(DUE);
      await reached;
      expect(await first).toEqual({ expired: 0, failed: 1 });
      // 첫 요청은 아직 아무것도 저장하지 않았다
      expect(await paymentFacts(s.batchId)).toMatchObject({ batch: [{ status: 'PREPARED' }], expiredAudits: 0, held: [] });

      expect(await tick(DUE + TICK)).toEqual({ expired: 1, failed: 0 });
      expect(out.sent).toEqual(noticesOf(s.batchId, s.promoters));
      expect(out.opened).toEqual([alertOf(s.batchId)]);
    } finally {
      release();
    }
    // 늦게 돈 첫 요청은 조건부 갱신에서 진다
    expect(await late).toBe(false);
    expect(await paymentFacts(s.batchId)).toEqual(expiredOnce(s));

    expect(await tick(DUE + 2 * TICK)).toEqual({ expired: 0, failed: 0 });
    expect({ sent: out.sent.length, opened: out.opened.length }).toEqual({ sent: 2, opened: 1 });
    expect(await paymentFacts(s.batchId)).toEqual(expiredOnce(s));
  });
});

describe('F-06-3 IR-02 실제 payment-svc의 목록 조건과 어긋난 묶음', () => {
  const at = new Date(DUE - 6 * 3_600_000);
  const insertBatch = async (o: { pg?: string; pgStore?: string; payoutDate?: string; status: string; total?: number; count?: number }): Promise<string> => {
    const id = randomUUID();
    await payDb.pool.query(
      `insert into payout_batch (id, pg, pg_store, payout_date, total_amount, statement_count, approval_id, status, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, null, $7, $8, $8)`,
      [id, o.pg ?? 'TOSS', o.pgStore ?? 'STANDARD', o.payoutDate ?? PAYOUT_DATE, o.total ?? 0, o.count ?? 0, o.status, at],
    );
    return id;
  };
  const insertStatement = async (o: { kind?: 'EVENT' | 'PRODUCT'; status?: string; pg?: string; pgStore?: string; payoutDate?: string; promoterId?: string; batchId?: string; amount?: number }): Promise<string> => {
    const id = randomUUID();
    const kind = o.kind ?? 'EVENT';
    await payDb.pool.query(
      `insert into settlement_statement (id, promoter_id, kind, event_id, period_start, period_end, pg, pg_store, gross_amount, refund_amount, commission_amount, commission_vat, payout_amount, status, payout_date, payout_batch_id, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, 0, $9, $10, $11, $12, $13, $13)`,
      [id, o.promoterId ?? randomUUID(), kind, kind === 'EVENT' ? randomUUID() : null, kind === 'EVENT' ? null : '2026-11-16', kind === 'EVENT' ? null : '2026-11-22', o.pg ?? 'TOSS', o.pgStore ?? 'STANDARD', o.amount ?? 1_000_000, o.status ?? 'CONFIRMED', o.payoutDate ?? PAYOUT_DATE, o.batchId ?? null, at],
    );
    return id;
  };

  test('F-06-3 IR-02 J-T44 ① E-03 실제 payment가 ops의 지급 묶음 조건으로 거르고, 조건을 하나씩 빼면 그만큼 늘어난다', async () => {
    const other = '2026-12-08';
    const prepared = await insertBatch({ status: 'PREPARED' });
    const expired = await insertBatch({ status: 'EXPIRED', pg: 'TOSS', pgStore: 'STANDARD', payoutDate: '2026-12-03' });
    const pendingOtherDate = await insertBatch({ status: 'PENDING_APPROVAL', payoutDate: other });
    const escrow = await insertBatch({ status: 'PENDING_APPROVAL', pgStore: 'ESCROW' });
    const portone = await insertBatch({ status: 'PREPARED', pg: 'PORTONE' });
    const ids = async (filter: Parameters<HttpPayoutPaymentClient['listBatches']>[0]) => (await client.listBatches(filter)).map((b) => b.batchId).sort();
    const status = ['PREPARED', 'PENDING_APPROVAL'];
    const all = { status, payoutDate: PAYOUT_DATE, pg: 'TOSS', pgStore: 'STANDARD', limit: 100 };

    expect(await ids(all)).toEqual([prepared]);
    expect(await ids({ ...all, payoutDate: undefined })).toEqual([prepared, pendingOtherDate].sort());
    expect(await ids({ ...all, pgStore: undefined })).toEqual([prepared, escrow].sort());
    expect(await ids({ ...all, pg: undefined })).toEqual([prepared, portone].sort());
    expect(await ids({ status: undefined, pg: 'TOSS', pgStore: 'STANDARD', limit: 100 })).toEqual([prepared, expired, pendingOtherDate].sort());
    expect(await ids({ status, limit: 100 })).toEqual([prepared, pendingOtherDate, escrow, portone].sort());
    // 상한도 실린다. 지급일이 늦은 것부터다
    expect(await ids({ status, limit: 1 })).toEqual([pendingOtherDate]);
  });

  test('F-06-3 IR-02 J-T44 ① E-03 실제 payment가 ops의 정산서 조건으로 거르고, 조건을 하나씩 빼면 그만큼 늘어난다', async () => {
    const want = await insertStatement({});
    const product = await insertStatement({ kind: 'PRODUCT' });
    const held = await insertStatement({ status: 'HELD' });
    const otherDate = await insertStatement({ payoutDate: '2026-12-08' });
    const escrow = await insertStatement({ pgStore: 'ESCROW' });
    const portone = await insertStatement({ pg: 'PORTONE' });
    const ids = async (filter: Parameters<HttpPayoutPaymentClient['listStatements']>[0]) => ((await client.listStatements(filter)) as { statementId: string }[]).map((s) => s.statementId).sort();
    const all = { kind: 'EVENT', status: 'CONFIRMED', pg: 'TOSS', pgStore: 'STANDARD', payoutDate: PAYOUT_DATE, limit: 100 };

    expect(await ids(all)).toEqual([want]);
    expect(await ids({ ...all, kind: undefined })).toEqual([want, product].sort());
    expect(await ids({ ...all, status: undefined })).toEqual([want, held].sort());
    expect(await ids({ ...all, payoutDate: undefined })).toEqual([want, otherDate].sort());
    expect(await ids({ ...all, pgStore: undefined })).toEqual([want, escrow].sort());
    expect(await ids({ ...all, pg: undefined })).toEqual([want, portone].sort());
    expect(await ids({ limit: 2 })).toHaveLength(2);
  });

  test('F-06-3 IR-02 J-T44 ⑨ E-04 승인 행이 없거나 FAILED인 실제 승인 대기 묶음 둘이 한 바퀴에 풀리고 판매자마다 한 번 알린다 [ASVS v5.0.0-2.3.3]', async () => {
    const promoters = Array.from({ length: 4 }, () => randomUUID());
    const orphan = await insertBatch({ status: 'PENDING_APPROVAL', total: 3_000_000, count: 2 });
    const failed = await insertBatch({ status: 'PENDING_APPROVAL', pgStore: 'ESCROW', total: 7_000_000, count: 2 });
    for (const [i, batchId, pgStore] of [[0, orphan, 'STANDARD'], [1, orphan, 'STANDARD'], [2, failed, 'ESCROW'], [3, failed, 'ESCROW']] as const) await insertStatement({ batchId, pgStore, promoterId: promoters[i]!, amount: (i + 1) * 1_000_000 });
    const row = approvalRow({ batchId: failed, pgStore: 'ESCROW', status: 'FAILED', failure: '지급을 시작하지 못했다', version: 3 });
    await new DrizzlePayoutApprovalStore(opsDb).insert(row);

    expect(await tick(DUE)).toEqual({ expired: 2, failed: 0 });
    const byKey = (rows: readonly { dedupeKey?: string }[]) => [...rows].sort((a, b) => a.dedupeKey!.localeCompare(b.dedupeKey!));
    expect(byKey(out.sent)).toEqual(byKey([...noticesOf(orphan, promoters.slice(0, 2)), ...noticesOf(failed, promoters.slice(2), { approvalId: row.approvalId })]));
    expect(out.opened).toHaveLength(2);
    expect(out.opened).toEqual(expect.arrayContaining([alertOf(orphan), alertOf(failed, { approvalId: row.approvalId })]));
    const facts = async () => ({
      batches: (await payDb.pool.query('select id, status, postponed_payout_date::text as postponed from payout_batch order by id')).rows,
      statements: (await payDb.pool.query('select status, payout_batch_id, payout_date::text as payout_date from settlement_statement')).rows,
      audits: (await payDb.pool.query("select batch_id, count(*)::int as n from payout_batch_audit where event = 'EXPIRED' group by batch_id order by batch_id")).rows,
    });
    const want = {
      batches: [orphan, failed].sort().map((id) => ({ id, status: 'EXPIRED', postponed: POSTPONED })),
      statements: Array.from({ length: 4 }, () => ({ status: 'CONFIRMED', payout_batch_id: null, payout_date: POSTPONED })),
      audits: [orphan, failed].sort().map((id) => ({ batch_id: id, n: 1 })),
    };
    expect(await facts()).toEqual(want);
    expect([...proxy.expiries].sort()).toEqual([orphan, failed].sort());

    expect(await tick(DUE + TICK)).toEqual({ expired: 0, failed: 0 });
    expect(proxy.expiries).toHaveLength(2);
    expect(out.sent).toHaveLength(4);
    expect(await facts()).toEqual(want);
  });
});
