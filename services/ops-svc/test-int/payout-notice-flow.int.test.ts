// F-06-3-notice J-T47 ⑥ O-20: 만료 한 바퀴에서 판매자 메일과 관제 경보까지 실제로 이어진다(시험 담당, 2026-12-14). 계획 docs/review/plans/F-06-3-notice.md §3.5·§4.2.
// 정본: docs/features/settlement.md §5.1 '알림과 경보를 보내는 길'·§13 J-T47 ⑥, docs/features/notify.md §4.16, ADR-0468.
// 진짜: ops PayoutApprovals·Drizzle 원장·HttpPartnerNoticeNotifier·OpsAlertEscalations, core AppModule(입구·워커·메일 파일 대역), PostgreSQL 18 둘(운영과 같은 core DB 역할).
// 가짜: payment(만료 규칙을 지키는 FakePayment), 시계, 둘 사이의 대리 서버(core의 202를 받은 뒤 소켓만 끊는다).
// core-svc 원본을 상대 경로로 읽는다(payout-expiry-lost-response.int.test.ts와 같은 방식). 실행 전에 core-svc 의존 패키지 dist가 있어야 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, createExternalHttpClient, createPlatformLogger, createService, type Database } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { AppModule as CoreModule } from '../../core-svc/src/app.module.js';
import { PartnerNotificationWorker } from '../../core-svc/src/modules/notify/index.js';
import { loginFor } from '../../core-svc/test-int/roles.js';
import { OPTOUT_KEY } from '../../core-svc/test/fan-notify-support.js';
import { testMedia } from '../../core-svc/test/support.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleOpsAlertStore } from '../src/modules/alerts/index.js';
import { HttpPartnerNoticeNotifier, OpsAlertEscalations } from '../src/modules/approvals/index.js';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import { PayoutApprovals } from '../src/modules/payouts/index.js';
import { COMMANDER, DUE, FakePayment, KST, TICK } from '../test/payout-expiry-unknown-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TOKEN = 'notice-flow-internal';
let wall = DUE;
const clock = { now: () => wall, monotonicMs: () => wall };

/** core 앞의 대리 서버. cutNext면 core의 답을 끝까지 받은 뒤(원장에 적힌 뒤) ops 쪽 소켓만 끊는다 */
class CuttingProxy {
  cutNext = 0;
  readonly cut: number[] = [];
  readonly passed: number[] = [];
  #server: Server | undefined;

  async listen(target: string): Promise<string> {
    this.#server = createServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const reply = await fetch(`${target}${req.url}`, {
          method: req.method ?? 'POST',
          headers: { 'content-type': 'application/json', 'x-peaket-internal-token': String(req.headers['x-peaket-internal-token'] ?? '') },
          body: Buffer.concat(chunks),
        });
        const text = await reply.text();
        if (this.cutNext > 0) {
          this.cutNext -= 1;
          this.cut.push(reply.status);
          res.destroy();
          return;
        }
        this.passed.push(reply.status);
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
let corePg: PostgresContainer | undefined;
let opsDb: Database;
let coreAdmin: Database;
const coreDbs: Database[] = [];
let core: Awaited<ReturnType<typeof createService>> | undefined;
let coreUrl: string;
let mailDir: string;
let proxy: CuttingProxy;
let payment: FakePayment;
let tick: (atMs: number) => Promise<{ expired: number; failed: number }>;

beforeAll(async () => {
  [opsPg, corePg] = await Promise.all([startPostgres(), startPostgres()]);
  await migrateOps(opsPg.url);
  await migrateCore(corePg.url);
  opsDb = createDatabase({ url: opsPg.url, applicationName: 'ops-notice-flow' });
  coreAdmin = createDatabase({ url: corePg.url, applicationName: 'core-notice-flow-admin', max: 2 });
  for (const role of ['core_app', 'core_notify', 'core_partner'] as const) coreDbs.push(await loginFor(coreAdmin, corePg, `${role}_flow`, role, 2));
  mailDir = mkdtempSync(join(tmpdir(), 'notice-flow-mail-'));
  const env = {
    PEAKET_ENV: 'ci',
    PORT: '0',
    PEAKET_MANAGEMENT_PORT: '0',
    PEAKET_INTERNAL_TOKEN: TOKEN,
    PEAKET_NOTIFY_MAIL_PROVIDER: 'file',
    PEAKET_NOTIFY_MAIL_DIR: mailDir,
  };
  core = await createService({
    name: 'core-svc',
    module: CoreModule.register({ database: coreDbs[0]!, notifyDatabase: coreDbs[1]!, partnerDatabase: coreDbs[2]!, media: testMedia(), notify: { env, fanNotify: { optOutKey: OPTOUT_KEY } } }),
    env,
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  coreUrl = `http://127.0.0.1:${(await core.listen('127.0.0.1')).port}`;
}, 300_000);

afterAll(async () => {
  await core?.close().catch(() => undefined);
  await Promise.allSettled([...coreDbs.map((d) => d.close()), coreAdmin?.close(), opsDb?.close()]);
  opsPg?.stop();
  corePg?.stop();
  if (mailDir) rmSync(mailDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await coreAdmin.pool.query('delete from partner_notification');
  await opsDb.pool.query('truncate table payout_expiry_attempt, approval_vote, payout_batch_approval, payout_approval, approval_request, ops_alert, ops_push_event restart identity cascade');
  rmSync(join(mailDir, 'notification-mail.jsonl'), { force: true });
  wall = DUE;
  proxy = new CuttingProxy();
  payment = new FakePayment();
  const http = createExternalHttpClient({ provider: 'core-svc', baseUrl: await proxy.listen(coreUrl), timeoutCapMs: 3_000 });
  const logger = createPlatformLogger({ service: 'ops-svc', version: 'test', env: 'ci', level: 'info', clock, destination: quiet() });
  // 진짜 로그 대역처럼 던지지 않고 삼킨다(물러나면 원장에 '보냄'이 적혀 메일 수가 어긋난다)
  const log = { send: async () => undefined };
  const ports = { notifier: new HttpPartnerNoticeNotifier(http, TOKEN, log, logger), alerts: new OpsAlertEscalations(new DrizzleOpsAlertStore(opsDb)) };
  const app = new PayoutApprovals({ store: new DrizzlePayoutApprovalStore(opsDb), payments: payment, reauth: { verify: async () => ({ accountId: COMMANDER.accountId, factors: ['passkey'] }) }, clock });
  tick = async (atMs) => {
    wall = atMs;
    return app.expireDue(atMs, ports);
  };
});
afterEach(async () => {
  await proxy?.close();
});

const seller = async (email: string): Promise<string> => {
  const id = randomUUID();
  await coreAdmin.pool.query("insert into promoter (id, legal_name, email) values ($1, '(주)피켓공연', $2)", [id, email]);
  return id;
};
const coreRound = (atMs: number) => core!.app.get(PartnerNotificationWorker).processRound(new Date(atMs));
const mails = (): { to: string; messageKey: string }[] => {
  const file = join(mailDir, 'notification-mail.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { to: string; messageKey: string }).map(({ to, messageKey }) => ({ to, messageKey })).sort((a, b) => a.to.localeCompare(b.to));
};
const alertRows = async () => (await opsDb.pool.query<{ event_key: string; kind: string; severity: string; open: boolean }>('select event_key, kind, severity, resolved_at is null as open from ops_alert')).rows;
const pushed = async () => (await opsDb.pool.query<{ status: string; title: string }>("select body->>'status' as status, body->>'title' as title from ops_push_event where kind = 'alert' order by seq")).rows;

describe('F-06-3 NOTICE J-T47 ops에서 판매자 메일까지(실제 PostgreSQL 둘)', () => {
  test('F-06-3 NOTICE J-T47 ⑥ O-20 만료 한 바퀴와 발송 한 바퀴로 판매자마다 메일 한 통, 관제 경보 한 건과 콘솔 밀기가 나가고 지급일이 지나면 풀린다', async () => {
    const [a, b] = [await seller('owner-a@seller.example'), await seller('owner-b@seller.example')];
    const { batchId } = payment.add({ promoterIds: [a, b] });
    expect(await tick(DUE)).toEqual({ expired: 1, failed: 0 });
    await coreRound(DUE);

    const want = [
      { to: 'owner-a@seller.example', messageKey: `payout-postponed:${batchId}:${a}` },
      { to: 'owner-b@seller.example', messageKey: `payout-postponed:${batchId}:${b}` },
    ];
    expect(mails()).toEqual(want);
    const key = `payout-batch-unapproved:${batchId}`;
    expect(await alertRows()).toEqual([{ event_key: key, kind: 'settlement_batch_unapproved', severity: 'SEV3', open: true }]);
    expect(await pushed()).toEqual([{ status: 'firing', title: expect.stringContaining(batchId) }]);

    // 다음 바퀴들은 아무것도 더하지 않는다
    await tick(DUE + TICK);
    await coreRound(DUE + TICK);
    expect(mails()).toEqual(want);
    expect(await alertRows()).toHaveLength(1);

    await tick(KST('2026-12-03T00:00:00'));
    expect(await alertRows()).toEqual([{ event_key: key, kind: 'settlement_batch_unapproved', severity: 'SEV3', open: false }]);
    expect((await pushed()).map((p) => p.status)).toEqual(['firing', 'resolved']);
  });

  test('F-06-3 NOTICE J-T47 ⑥ O-20 core가 적은 뒤 202를 잃어도 다음 바퀴가 다시 넘기고 메일은 한 통이다 [ASVS v5.0.0-2.3.3]', async () => {
    const a = await seller('owner-a@seller.example');
    const { batchId } = payment.add({ promoterIds: [a] });
    proxy.cutNext = 1;
    await tick(DUE);
    // 잃은 자리가 core가 적은 뒤였다
    expect(proxy.cut).toEqual([202]);
    await coreRound(DUE);
    const row = async () => (await opsDb.pool.query<{ delivered: string[]; last_error: string | null; done: boolean }>('select delivered_promoter_ids as delivered, last_error, notified_at is not null as done from payout_expiry_attempt where batch_id = $1', [batchId])).rows[0];
    expect(await row()).toMatchObject({ delivered: [], last_error: 'NOTIFY_FAILED', done: false });

    await tick(DUE + TICK);
    await coreRound(DUE + TICK);
    expect(proxy.passed).toEqual([202]);
    expect(await row()).toMatchObject({ delivered: [a], done: true });
    expect(mails()).toEqual([{ to: 'owner-a@seller.example', messageKey: `payout-postponed:${batchId}:${a}` }]);
    expect(await alertRows()).toHaveLength(1);
  });
});
