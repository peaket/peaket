// F-06-3 IR-02: 만료 시도 원장의 실제 PostgreSQL 통합 시험(시험 담당, 2026-12-14). 계획 §4.3 I-01~I-07.
// 정본: docs/features/settlement.md §5.1 '만료 응답 유실'·§13 J-T44 ①③④⑨, docs/data.md payout_expiry_attempt·§5(잡은 시간 2분, 조건부 갱신), ADR-0452 '고침'.
// Docker 엔진이 필요하다(실제 PostgreSQL 18 컨테이너). 진짜는 PayoutApprovals·Drizzle 저장소·DB·AppModule이고, 가짜는 payment 경계와 발송기·시계뿐이다.
// payment까지 진짜인 시험은 payout-expiry-lost-response.int.test.ts(E-01·E-02)다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import { PayoutApprovals, type ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { ledgerCases } from '../test/payout-expiry-ledger-contract.js';
import {
  alertOf,
  approvalRow,
  barrierOf,
  CLAIM,
  COMMANDER,
  DUE,
  FakePayment,
  ledgerOf,
  noticesOf,
  Outbound,
  overlap,
  PAYOUT_DATE,
  plannedStore,
  POSTPONED,
  TICK,
  timedOut,
} from '../test/payout-expiry-unknown-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const INTERNAL = 'ops-internal-ir02';
const reauth: ApprovalReauthVerifier = { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) };

let wall = DUE;
const clock = { now: () => wall, monotonicMs: () => wall };
let container: PostgresContainer | undefined;
let admin: pg.Client;
/** 앱 역할(ops_app)로 붙는 로그인 사용자의 주소. 파드는 모두 이 주소를 쓴다(원장 권한이 모자라면 여기서 실패한다) */
let appUrl: string;
let db: Database;
let payment: FakePayment;
let out: Outbound;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await admin.query("create role ir02_app login password 'ir02-app' in role ops_app");
  appUrl = container.urlFor('ir02_app', 'ir02-app');
  db = createDatabase({ url: appUrl, applicationName: 'ops-ir02-it' });
});

afterAll(async () => {
  await db?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  container?.stop();
});

beforeEach(async () => {
  await admin.query('truncate table payout_expiry_attempt, approval_vote, payout_batch_approval, payout_approval, approval_request restart identity cascade');
  payment = new FakePayment();
  out = new Outbound();
  wall = DUE;
});

const podOn = (database: Database) => new PayoutApprovals({ store: new DrizzlePayoutApprovalStore(database), payments: payment, reauth, clock });
const tick = async (atMs: number, pod = podOn(db), ports = out.ports()) => {
  wall = atMs;
  return pod.expireDue(atMs, ports);
};
const attemptRow = async (batchId: string): Promise<Record<string, unknown> | undefined> =>
  (
    await admin.query(
      `select status, attempts, last_error, notify_required, payout_date::text as payout_date, postponed_payout_date::text as postponed_payout_date,
              promoter_ids, delivered_promoter_ids, requested_at, confirmed_at, alerted_at, notified_at
         from payout_expiry_attempt where batch_id = $1`,
      [batchId],
    )
  ).rows[0] as Record<string, unknown> | undefined;
const attemptCount = async (): Promise<number> => Number((await admin.query('select count(*)::int as n from payout_expiry_attempt')).rows[0]!.n);
const expiredAudits = async (approvalId: string): Promise<number> =>
  Number((await admin.query("select count(*)::int as n from audit_chain where record_id = $1 and record_type = 'PAYOUT_APPROVAL_EXPIRED'", [approvalId])).rows[0]!.n);

describe('F-06-3 IR-02 실제 PostgreSQL 만료 시도 원장', () => {
  test('F-06-3 IR-02 J-T44 ① I-01 커밋 뒤 답을 잃으면 REQUESTED가 DB에 남고, 다시 뜬 프로세스가 이어 묻고 한 번 알린다 [ASVS v5.0.0-2.3.3]', async () => {
    const batch = payment.add({ pg: 'PORTONE', firstDate: '2026-12-03' });
    payment.failAfter.set(batch.batchId, [timedOut()]);
    /** payment를 부르는 순간의 DB 행(부르기 전에 커밋됐는지 다른 연결로 본다) */
    const during: unknown[] = [];
    payment.onExpire = async (batchId) => {
      during.push((await attemptRow(batchId))?.['status']);
    };
    const first = createDatabase({ url: appUrl, applicationName: 'ops-ir02-first', max: 2 });
    try {
      expect(await tick(DUE, podOn(first))).toEqual({ expired: 0, failed: 1 });
    } finally {
      await first.close();
    }
    expect(payment.statusOf(batch.batchId)).toBe('EXPIRED');
    expect(during).toEqual(['REQUESTED']);
    expect(await attemptRow(batch.batchId)).toMatchObject({ status: 'REQUESTED', attempts: 1, last_error: 'NO_RESPONSE', payout_date: PAYOUT_DATE, requested_at: new Date(DUE), notified_at: null });
    expect({ sent: out.sent, opened: out.opened }).toEqual({ sent: [], opened: [] });

    // 새 연결·새 저장소·새 PayoutApprovals(프로세스를 다시 띄운 것과 같다)
    expect(await tick(DUE + TICK)).toEqual({ expired: 1, failed: 0 });
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { payoutDate: '2026-12-03' }));
    expect(out.opened).toEqual([alertOf(batch.batchId, { postponedPayoutDate: '2026-12-03', pg: 'PORTONE' })]);
    expect(await attemptRow(batch.batchId)).toEqual({
      status: 'CONFIRMED',
      attempts: 2,
      last_error: null,
      notify_required: true,
      payout_date: PAYOUT_DATE,
      postponed_payout_date: '2026-12-03',
      promoter_ids: ['promoter-a', 'promoter-b'],
      delivered_promoter_ids: ['promoter-a', 'promoter-b'],
      requested_at: new Date(DUE),
      confirmed_at: new Date(DUE + TICK),
      alerted_at: new Date(DUE + TICK),
      notified_at: new Date(DUE + TICK),
    });

    expect(await tick(DUE + 2 * TICK)).toEqual({ expired: 0, failed: 0 });
    expect(payment.calls).toHaveLength(2);
    expect(out.sent).toHaveLength(2);
    expect(out.opened).toHaveLength(1);
  });

  test.each(ledgerCases)('F-06-3 IR-02 J-T44 ③ I-02 실제 PostgreSQL 원장: $name', async ({ run }) => {
    await run(new DrizzlePayoutApprovalStore(db));
  });

  test('F-06-3 IR-02 J-T44 ③ I-03 연결 풀이 다른 두 파드가 같은 행을 함께 열고 함께 잡아도 행은 하나, 잡는 쪽도 하나다 [ASVS v5.0.0-2.3.4]', async () => {
    const other = createDatabase({ url: appUrl, applicationName: 'ops-ir02-pod-b', max: 4 });
    try {
      const pods = [ledgerOf(new DrizzlePayoutApprovalStore(db)), ledgerOf(new DrizzlePayoutApprovalStore(other))];
      for (let round = 0; round < 10; round += 1) {
        const target = { batchId: randomUUID(), approvalId: null, pg: 'TOSS' as const, payoutDate: PAYOUT_DATE };
        const opened = await Promise.all(pods.map((l) => l.open(target, DUE)));
        // 한 행에 시도 둘. 어느 쪽이 먼저든 하나는 1, 하나는 2를 본다
        expect(opened.map((r) => r.attempts).sort()).toEqual([1, 2]);
        await pods[0]!.confirm(target.batchId, { postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a'], notifyRequired: true }, DUE);
        const claims = await Promise.all([...pods, ...pods].map((l) => l.claimDelivery(target.batchId, DUE)));
        expect(claims.filter((r) => r !== undefined)).toHaveLength(1);
      }
      expect(await attemptCount()).toBe(10);
    } finally {
      await other.close().catch(() => undefined);
    }
  });

  test('F-06-3 IR-02 J-T44 ③ I-03 두 파드가 답을 모르던 묶음을 함께 다시 물어도 알림·경보는 한 번이다 [ASVS v5.0.0-2.3.4]', async () => {
    const batch = payment.add();
    payment.failAfter.set(batch.batchId, [timedOut()]);
    expect(await tick(DUE)).toEqual({ expired: 0, failed: 1 });
    const other = createDatabase({ url: appUrl, applicationName: 'ops-ir02-pod-b', max: 4 });
    try {
      payment.onExpire = barrierOf(2);
      await overlap(
        (hold) => tick(DUE + TICK, podOn(db), out.ports(hold)),
        (hold) => tick(DUE + TICK, podOn(other), out.ports(hold)),
      );
      expect(payment.calls).toHaveLength(3);
      expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
      expect(out.opened).toEqual([alertOf(batch.batchId)]);
      expect(await attemptRow(batch.batchId)).toMatchObject({ status: 'CONFIRMED', notified_at: new Date(DUE + TICK) });
    } finally {
      await other.close().catch(() => undefined);
    }
  });

  test('F-06-3 IR-02 J-T44 ④ I-04 승인 저장 뒤 보내기 전에 멈춘 묶음을 다음 바퀴가 닫고, 공용 승인 표·옛 표·감사는 한 번만 바뀐다', async () => {
    const batch = payment.add({ status: 'PENDING_APPROVAL' });
    const row = approvalRow({ batchId: batch.batchId });
    const stopped = new DrizzlePayoutApprovalStore(db);
    await stopped.insert(row);
    vi.spyOn(ledgerOf(stopped), 'claimDelivery').mockImplementationOnce(async () => {
      throw new Error('보내기를 잡기 전에 멈췄다(시험 주입)');
    });

    expect(await tick(DUE, new PayoutApprovals({ store: stopped, payments: payment, reauth, clock }))).toEqual({ expired: 1, failed: 0 });
    expect({ sent: out.sent, opened: out.opened }).toEqual({ sent: [], opened: [] });
    expect(await attemptRow(batch.batchId)).toMatchObject({ status: 'CONFIRMED', notify_required: true, notified_at: null });

    const tables = async () => ({
      request: (await admin.query('select status, close_reason, version from approval_request where id = $1', [row.approvalId])).rows,
      legacy: (await admin.query('select status, failure, version from payout_approval where id = $1', [row.approvalId])).rows,
      audits: await expiredAudits(row.approvalId),
    });
    const expired = {
      request: [{ status: 'EXPIRED', close_reason: 'DEADLINE_PASSED', version: 2 }],
      legacy: [{ status: 'EXPIRED', failure: 'DEADLINE_PASSED', version: 2 }],
      audits: 1,
    };
    expect(await tables()).toEqual(expired);

    expect(await tick(DUE + TICK)).toEqual({ expired: 0, failed: 0 });
    expect(payment.calls).toHaveLength(1);
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(await tables()).toEqual(expired);
    expect(await attemptRow(batch.batchId)).toMatchObject({ notified_at: new Date(DUE + TICK) });
  });

  test('F-06-3 IR-02 J-T44 ③ I-04 잡은 시간 2분은 DB 시계가 아니라 앱 시계로 잰다(1ms 전 0, 정각 1)', async () => {
    const batch = payment.add();
    const l = ledgerOf(new DrizzlePayoutApprovalStore(db));
    await l.open({ batchId: batch.batchId, approvalId: null, pg: 'TOSS', payoutDate: PAYOUT_DATE }, DUE);
    await l.confirm(batch.batchId, { postponedPayoutDate: POSTPONED, promoterIds: ['promoter-a'], notifyRequired: true }, DUE);
    await l.claimDelivery(batch.batchId, DUE);
    payment.batches.clear();

    expect(await tick(DUE + CLAIM - 1)).toEqual({ expired: 0, failed: 0 });
    expect(out.sent).toEqual([]);
    expect(await tick(DUE + CLAIM)).toEqual({ expired: 0, failed: 0 });
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a']));
  });
});

describe('F-06-3 IR-02 payment만 승인 대기로 남은 묶음과 실제 승인 표', () => {
  const approvalTables = async (approvalId: string) => ({
    request: (await admin.query('select status, close_reason, version, updated_at from approval_request where id = $1', [approvalId])).rows,
    legacy: (await admin.query('select status, failure, version, updated_at from payout_approval where id = $1', [approvalId])).rows,
    audits: await expiredAudits(approvalId),
  });

  test('F-06-3 IR-02 J-T44 ⑨ I-07 listByBatch는 실제 공용 승인 표에서 그 묶음의 지급 승인만 상태·바뀐 시각까지 준다', async () => {
    const store = plannedStore(new DrizzlePayoutApprovalStore(db));
    const batchId = randomUUID();
    // 같은 target_ref를 쓰는 다른 종류의 승인은 지급 승인이 아니다
    await admin.query(
      `insert into approval_request (id, kind, target_ref, amount, reason_text, requested_by, requester_role, status, due_at, created_at, updated_at)
       values ($1, 'SETTLEMENT_ADJUSTMENT', $2, 1000, '다른 종류의 승인', $3, 'cs_lead', 'DONE', $4, $4, $4)`,
      [randomUUID(), batchId, randomUUID(), new Date(DUE)],
    );
    expect(await store.listByBatch(batchId)).toEqual([]);

    const failed = approvalRow({ batchId, status: 'FAILED', failure: '지급을 시작하지 못했다', version: 3, updatedAt: new Date(DUE - 60_000) });
    const executing = approvalRow({ batchId, status: 'EXECUTING', version: 2, updatedAt: new Date(DUE - 1) });
    for (const row of [failed, executing]) await store.insert(row);
    const rows = await store.listByBatch(batchId);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([failed, executing]));
  });

  test('F-06-3 IR-02 J-T44 ⑨ I-07 승인이 FAILED인 승인 대기 묶음을 만료해 한 번 알려도 옛 표·공용 표의 상태와 판은 그대로다', async () => {
    const batch = payment.add({ status: 'PENDING_APPROVAL' });
    const row = approvalRow({ batchId: batch.batchId, status: 'FAILED', failure: '지급을 시작하지 못했다', version: 3 });
    await new DrizzlePayoutApprovalStore(db).insert(row);
    const before = await approvalTables(row.approvalId);
    expect(before).toMatchObject({ request: [{ status: 'FAILED', version: 3 }], legacy: [{ status: 'FAILED', version: 3 }], audits: 0 });

    expect(await tick(DUE)).toEqual({ expired: 1, failed: 0 });
    expect(payment.calls.map((c) => c.input.approvalId)).toEqual([row.approvalId]);
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b'], { approvalId: row.approvalId }));
    expect(out.opened).toEqual([alertOf(batch.batchId, { approvalId: row.approvalId })]);
    expect(await approvalTables(row.approvalId)).toEqual(before);

    expect(await tick(DUE + TICK)).toEqual({ expired: 0, failed: 0 });
    expect(payment.calls).toHaveLength(1);
  });
});

describe('F-06-3 IR-02 원장 표의 권한과 제약', () => {
  /** 값 하나만 틀린 행을 넣는다. 나머지는 CHECK를 모두 지키는 확인 행이다 */
  const insert = (client: pg.Client, over: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      batch_id: randomUUID(),
      pg: 'TOSS',
      payout_date: PAYOUT_DATE,
      status: 'CONFIRMED',
      attempts: 1,
      requested_at: new Date(DUE),
      last_attempt_at: new Date(DUE),
      last_error: null,
      confirmed_at: new Date(DUE),
      postponed_payout_date: POSTPONED,
      promoter_ids: JSON.stringify(['promoter-a']),
      notify_required: true,
      delivered_promoter_ids: JSON.stringify([]),
      alerted_at: new Date(DUE),
      notified_at: null,
      ...over,
    };
    const names = Object.keys(row);
    return client.query(`insert into payout_expiry_attempt (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
  };

  test('F-06-3 IR-02 J-T44 ③ I-05 ops_app은 넣고 고칠 수 있지만 지우거나 비울 수 없고, ops_partner는 읽지도 못한다 [ASVS v5.0.0-2.3.4]', async () => {
    const app = new pg.Client({ connectionString: appUrl });
    await app.connect();
    try {
      await insert(app);
      expect((await app.query('update payout_expiry_attempt set attempts = 2')).rowCount).toBe(1);
      await expect(app.query('delete from payout_expiry_attempt')).rejects.toMatchObject({ code: '42501' });
      await expect(app.query('truncate payout_expiry_attempt')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await app.end();
    }
    expect(await attemptCount()).toBe(1);
    const can = async (privilege: string): Promise<boolean> => (await admin.query("select has_table_privilege('ops_partner', 'payout_expiry_attempt', $1) as ok", [privilege])).rows[0]!.ok as boolean;
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) expect({ privilege, ok: await can(privilege) }).toEqual({ privilege, ok: false });
  });

  test.each([
    { name: '모르는 상태', over: { status: 'FAILED' }, constraint: 'payout_expiry_attempt_status_check' },
    { name: '모르는 실패 이름(오류 원문)', over: { last_error: 'connect ECONNREFUSED 10.0.0.1:8080' }, constraint: 'payout_expiry_attempt_last_error_check' },
    { name: '확인인데 날짜 없음', over: { postponed_payout_date: null }, constraint: 'payout_expiry_attempt_confirmed_check' },
    { name: '알림을 맡지 않았는데 끝남', over: { notify_required: false, notified_at: new Date(DUE) }, constraint: 'payout_expiry_attempt_notified_check' },
    { name: '경보 없이 끝남', over: { alerted_at: null, notified_at: new Date(DUE) }, constraint: 'payout_expiry_attempt_notified_check' },
    { name: '배열 아닌 목록', over: { promoter_ids: JSON.stringify({ a: 1 }) }, constraint: 'payout_expiry_attempt_lists_check' },
    { name: '시도 0', over: { attempts: 0 }, constraint: 'payout_expiry_attempt_attempts_check' },
  ])('F-06-3 IR-02 J-T44 ③ I-05 DB가 $name 행을 거절한다', async ({ over, constraint }) => {
    // 양성 짝: 틀린 값 하나만 빼면 들어간다
    await insert(admin);
    await expect(insert(admin, over)).rejects.toMatchObject({ code: '23514', constraint });
    expect(await attemptCount()).toBe(1);
  });
});

describe('F-06-3 IR-02 서비스 조립', () => {
  test('F-06-3 IR-02 J-T44 ① I-06 AppModule의 내부 tick도 DB 원장을 써서, 다시 뜬 서비스가 답을 모르던 묶음을 이어 닫는다', async () => {
    const batch = payment.add();
    payment.failAfter.set(batch.batchId, [timedOut()]);
    /** 서비스 한 벌을 새로 띄워 만료 작업을 한 번 부르고 닫는다 */
    const tickOnce = async (atMs: number): Promise<Record<string, unknown>> => {
      wall = atMs;
      const svc = await createService({
        name: 'ops-svc-ir02-tick-it',
        module: AppModule.register({ database: db, nowMs: atMs, payouts: { payments: payment, reauth }, approvals: { reauth, lifecycle: out.ports() } }),
        env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL },
        clock,
        logDestination: quiet(),
        adminAuthz: new FakeIdentity(),
      });
      try {
        const res = await svc.http.inject({
          method: 'POST',
          url: '/internal/v1/approval-requests/tick',
          headers: { 'content-type': 'application/json', 'x-peaket-internal-token': INTERNAL },
          payload: '{}',
        });
        expect(res.statusCode, res.payload).toBe(200);
        return JSON.parse(res.payload) as Record<string, unknown>;
      } finally {
        await svc.close().catch(() => undefined);
      }
    };

    expect(await tickOnce(DUE)).toMatchObject({ expired: 0, failed: 1 });
    expect(await attemptRow(batch.batchId)).toMatchObject({ status: 'REQUESTED', attempts: 1 });
    expect(await tickOnce(DUE + TICK)).toMatchObject({ expired: 1, failed: 0 });
    expect(out.sent).toEqual(noticesOf(batch.batchId, ['promoter-a', 'promoter-b']));
    expect(out.opened).toEqual([alertOf(batch.batchId)]);
    expect(await attemptRow(batch.batchId)).toMatchObject({ status: 'CONFIRMED', notified_at: new Date(DUE + TICK) });
  });
});
