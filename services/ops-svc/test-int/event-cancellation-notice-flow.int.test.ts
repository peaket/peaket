// 관제의 판정에서 파트너 알림함까지(PS-08·PS-09·PS-12, ADR-0517, SCR-062). 계획 docs/review/plans/FEAT-partner-inbox-settle-2026-12-22.md §2.
// 진짜: ops-svc AppModule과 core-svc AppModule(내부 입구·알림함 API), PostgreSQL 18 둘(core는 운영과 같은 DB 역할), 둘 사이의 HTTP. 두 서비스의 본문·칸 이름이 어긋나면 여기서 드러난다.
// 가짜: purchase-svc 포트, 회차 소속 답, 시계, 둘 사이의 대리 서버(core의 답을 받은 뒤 소켓만 끊는다).
// core-svc 원본을 상대 경로로 읽는다(payout-notice-flow.int.test.ts와 같은 방식). 실행 전에 core-svc 의존 패키지 dist가 있어야 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDatabase, createService, type Database, type FakeClock, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { AppModule as CoreModule } from '../../core-svc/src/app.module.js';
import { loginFor } from '../../core-svc/test-int/roles.js';
import { OPTOUT_KEY } from '../../core-svc/test/fan-notify-support.js';
import { FakeIdentity as CoreIdentity, testMedia } from '../../core-svc/test/support.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DECISIONS_PATH, opsStage, type Ops, START, TOKEN } from '../test/event-cancellation-notice-support.js';
import { quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

/** core 앞의 대리 서버. 판정 알림만 막거나(down) 받은 뒤 답을 잃는다(cutNext) */
class Proxy {
  down = false;
  cutNext = 0;
  readonly replies: { status: number; delivered: boolean }[] = [];
  #server!: Server;

  async listen(target: string): Promise<string> {
    this.#server = createServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const decision = req.url === DECISIONS_PATH;
        if (decision && this.down) return void res.destroy();
        const reply = await fetch(`${target}${req.url}`, { method: req.method ?? 'POST', headers: { 'content-type': 'application/json', 'x-peaket-internal-token': String(req.headers['x-peaket-internal-token'] ?? '') }, body: Buffer.concat(chunks) });
        const text = await reply.text();
        const cut = decision && this.cutNext > 0;
        if (decision) this.replies.push({ status: reply.status, delivered: !cut });
        if (cut) {
          this.cutNext -= 1;
          return void res.destroy();
        }
        res.writeHead(reply.status, { 'content-type': reply.headers.get('content-type') ?? 'application/json' }).end(text);
      })().catch(() => res.destroy());
    });
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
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
let coreSvc: Awaited<ReturnType<typeof createService>> | undefined;
const coreIdentity = new CoreIdentity();
const proxy = new Proxy();
let clock: FakeClock;
let ops: Ops;

beforeAll(async () => {
  [opsPg, corePg] = await Promise.all([startPostgres(), startPostgres()]);
  await migrateOps(opsPg.url);
  await migrateCore(corePg.url);
  opsDb = createDatabase({ url: opsPg.url, applicationName: 'ops-decision-flow', max: 6 });
  coreAdmin = createDatabase({ url: corePg.url, applicationName: 'core-decision-flow-admin', max: 2 });
  for (const role of ['core_app', 'core_notify', 'core_partner', 'core_ops'] as const) coreDbs.push(await loginFor(coreAdmin, corePg, `${role}_flow`, role, 2));
  clock = fakeClock({ now: START });
  const env = { PEAKET_ENV: 'ci', PORT: '0', PEAKET_MANAGEMENT_PORT: '0', PEAKET_INTERNAL_TOKEN: TOKEN };
  coreSvc = await createService({
    name: 'core-svc',
    module: CoreModule.register({ database: coreDbs[0]!, notifyDatabase: coreDbs[1]!, partnerDatabase: coreDbs[2]!, opsDatabase: coreDbs[3]!, media: testMedia(), notify: { env, fanNotify: { optOutKey: OPTOUT_KEY } } }),
    env,
    clock,
    logDestination: quiet(),
    adminAuthz: coreIdentity,
  });
  const coreUrl = `http://127.0.0.1:${(await coreSvc.listen('127.0.0.1')).port}`;
  ops = await opsStage({ database: opsDb, clock, realCoreUrl: await proxy.listen(coreUrl) });
}, 300_000);
afterAll(async () => {
  await ops?.close().catch(() => undefined);
  await coreSvc?.close().catch(() => undefined);
  await proxy.close();
  await Promise.allSettled([...coreDbs.map((d) => d.close()), coreAdmin?.close(), opsDb?.close()]);
  opsPg?.stop();
  corePg?.stop();
});
beforeEach(() => {
  proxy.down = false;
  proxy.cutNext = 0;
  proxy.replies.length = 0;
});

const STARTS_AT = '2027-02-24T10:00:00.000Z';
/** core DB에 판매자·공연·회차 하나를 심고 ops가 아는 회차로 둔다 */
async function round(): Promise<{ eventId: string; promoterId: string; productionId: string }> {
  const [promoterId, placeId, productionId] = [randomUUID(), randomUUID(), randomUUID()];
  const r = ops.round(promoterId);
  const q = (text: string, params: unknown[]) => coreAdmin.pool.query(text, params);
  await q("insert into promoter (id, legal_name) values ($1, '해오름컴퍼니')", [promoterId]);
  await q("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
  await q("insert into production (id, promoter_id, place_id, title, genre) values ($1, $2, $3, '겨울 콘서트', '콘서트')", [productionId, promoterId, placeId]);
  await q("insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, '2026-12-01T11:00:00Z', $4, '2027-02-24T12:00:00Z')", [r.eventId, productionId, promoterId, STARTS_AT]);
  return { ...r, productionId };
}
/** 파트너 콘솔이 읽는 알림함(새것부터) */
async function inbox(promoterId: string): Promise<{ kind: string; targetId: string | null; vars: Record<string, unknown> }[]> {
  const r = await coreSvc!.http.inject({ method: 'GET', url: '/v1/partner/notifications', headers: coreIdentity.partner(promoterId) });
  expect(r.statusCode, r.payload).toBe(200);
  return (JSON.parse(r.payload) as { items: { kind: string; targetId: string | null; vars: Record<string, unknown> }[] }).items.map(({ kind, targetId, vars }) => ({ kind, targetId, vars }));
}

describe('관제의 판정에서 파트너 알림함까지(실제 PostgreSQL 둘)', () => {
  test('PS-08 ⑩ PS-12 ⑦ 취소 반려와 취소 확정이 그 판매자의 알림함에 사유·결과와 함께 뜨고, 내부 글은 없다 [ASVS v5.0.0-14.2.6]', async () => {
    const r = await round();
    await ops.rejected(r, '가'.repeat(3_000));
    await ops.ticks(1);
    await ops.confirmed(r);
    await ops.ticks(2);
    const common = { requestKind: 'CANCEL', productionTitle: '겨울 콘서트', eventId: r.eventId, startsAt: STARTS_AT };
    const items = await inbox(r.promoterId);
    expect(items).toStrictEqual([
      { kind: 'EVENT_CANCELLATION_DECIDED', targetId: r.productionId, vars: { ...common, result: 'CONFIRMED' } },
      { kind: 'EVENT_CANCELLATION_DECIDED', targetId: r.productionId, vars: { ...common, result: 'REJECTED', reason: '가'.repeat(200) } },
    ]);
    expect(JSON.stringify(items)).not.toContain('내부메모');
  });

  test('PS-08 ⑪ PS-12 ⑧ 연기 확정은 회차의 시각을 옮기고, 알림에 새 시작 시각을 싣는다', async () => {
    const r = await round();
    await ops.confirmed(r, { kind: 'POSTPONE', newStartsAt: '2027-03-20T19:00:00+09:00' });
    await ops.ticks(2);
    expect((await inbox(r.promoterId)).map((i) => [i.vars['requestKind'], i.vars['result'], i.vars['newStartsAt']])).toEqual([['POSTPONE', 'CONFIRMED', '2027-03-20T10:00:00.000Z']]);
    expect((await coreAdmin.pool.query<{ starts_at: Date }>('select starts_at from event where id = $1', [r.eventId])).rows[0]!.starts_at.toISOString()).toBe('2027-03-20T10:00:00.000Z');
  });

  test('PS-09 ⑮ core가 적은 뒤 202를 잃어도 다시 보내고 알림은 한 줄이다 [ASVS v5.0.0-2.3.4]', async () => {
    const r = await round();
    proxy.cutNext = 1;
    await ops.confirmed(r);
    await ops.ticks(3);
    expect(proxy.replies).toEqual([{ status: 202, delivered: false }, { status: 202, delivered: true }]);
    expect(await inbox(r.promoterId)).toHaveLength(1);
  });

  test('PS-09 ⑯ core에 닿지 못하는 동안의 판정도 살아난 뒤 알림함에 뜬다', async () => {
    const r = await round();
    proxy.down = true;
    await ops.rejected(r);
    await ops.ticks(3);
    expect(await inbox(r.promoterId)).toEqual([]);
    proxy.down = false;
    await ops.ticks(2);
    expect((await inbox(r.promoterId)).map((i) => i.vars['result'])).toEqual(['REJECTED']);
  });
});
