// 관제의 [보내기]에서 파트너의 알림함·팝업·메일 원장까지(UN-01·UN-02·UN-04·UN-07·UN-11, ADR-0518, SCR-062·SCR-068). 계획 docs/review/plans/FEAT-partner-urgent-notice-2026-12-22.md §2.
// 진짜: ops-svc AppModule과 core-svc AppModule(내부 입구·알림함 API), PostgreSQL 18 둘(core는 운영과 같은 DB 역할), 둘 사이의 HTTP. 두 서비스의 본문·칸 이름이 어긋나면 여기서 드러난다.
// 가짜: 회차 실재 확인, 시계, 둘 사이의 대리 서버(core의 답을 받은 뒤 소켓만 끊는다).
// core-svc 원본을 상대 경로로 읽는다(event-cancellation-notice-flow.int.test.ts와 같은 방식). 실행 전에 core-svc 의존 패키지 dist가 있어야 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, type FakeClock, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { AppModule as CoreModule } from '../../core-svc/src/app.module.js';
import { loginFor } from '../../core-svc/test-int/roles.js';
import { OPTOUT_KEY } from '../../core-svc/test/fan-notify-support.js';
import { FakeIdentity as CoreIdentity, testMedia } from '../../core-svc/test/support.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { NOTICES_PATH, type NoticeOps, noticeStage, START, TOKEN } from '../test/partner-notice-delivery-support.js';
import { quiet } from '../test/support.js';
import { CoreProxy } from './core-proxy.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let opsPg: PostgresContainer | undefined;
let corePg: PostgresContainer | undefined;
let opsDb: Database;
let coreAdmin: Database;
const coreDbs: Database[] = [];
let coreSvc: Awaited<ReturnType<typeof createService>> | undefined;
const coreIdentity = new CoreIdentity();
const proxy = new CoreProxy(NOTICES_PATH);
let clock: FakeClock;
let ops: NoticeOps;
const q = <T extends Record<string, unknown>>(text: string, params: unknown[] = []) => coreAdmin.pool.query<T>(text, params).then((r) => r.rows);

beforeAll(async () => {
  [opsPg, corePg] = await Promise.all([startPostgres(), startPostgres()]);
  await migrateOps(opsPg.url);
  await migrateCore(corePg.url);
  opsDb = createDatabase({ url: opsPg.url, applicationName: 'ops-urgent-flow', max: 6 });
  coreAdmin = createDatabase({ url: corePg.url, applicationName: 'core-urgent-flow-admin', max: 2 });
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
  ops = await noticeStage({ database: opsDb, clock, realCoreUrl: await proxy.listen(coreUrl) });
}, 300_000);
afterAll(async () => {
  await ops?.close().catch(() => undefined);
  await coreSvc?.close().catch(() => undefined);
  await proxy.close();
  await Promise.allSettled([...coreDbs.map((d) => d.close()), coreAdmin?.close(), opsDb?.close()]);
  opsPg?.stop();
  corePg?.stop();
});
beforeEach(async () => {
  proxy.down = false;
  proxy.cutNext = 0;
  proxy.replies.length = 0;
  for (const table of ['partner_inbox', 'partner_notification', 'event', 'production', 'promoter']) await q(`delete from ${table}`);
});

/** core DB에 판매자·공연·회차 하나를 심고 ops가 아는 회차로 둔다 */
async function seller(): Promise<{ promoterId: string; eventId: string }> {
  const [promoterId, placeId, productionId, eventId] = [randomUUID(), randomUUID(), randomUUID(), ops.round()];
  await q("insert into promoter (id, legal_name, email) values ($1, '해오름컴퍼니', 'owner@haeoreum.example')", [promoterId]);
  await q("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
  await q("insert into production (id, promoter_id, place_id, title, genre) values ($1, $2, $3, '겨울 콘서트', '콘서트')", [productionId, promoterId, placeId]);
  await q("insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, '2026-12-01T11:00:00Z', '2027-02-24T10:00:00Z', '2027-02-24T12:00:00Z')", [eventId, productionId, promoterId]);
  return { promoterId, eventId };
}
const partnerGet = async <T>(promoterId: string, path: string): Promise<T> => {
  const r = await coreSvc!.http.inject({ method: 'GET', url: `/v1/partner/${path}`, headers: coreIdentity.partner(promoterId) });
  expect(r.statusCode, r.payload).toBe(200);
  return JSON.parse(r.payload) as T;
};
interface Seen {
  kind: string;
  vars: Record<string, unknown>;
  createdAt: string;
}
const inbox = async (promoterId: string): Promise<Seen[]> => (await partnerGet<{ items: Seen[] }>(promoterId, 'notifications')).items;
const urgent = async (promoterId: string): Promise<Seen | null> => (await partnerGet<{ urgent: Seen | null }>(promoterId, 'notification-unread-count')).urgent;
const mails = async (promoterId: string): Promise<number> => (await q('select 1 from partner_notification where promoter_id = $1', [promoterId])).length;

describe('관제의 공지에서 파트너까지(실제 PostgreSQL 둘)', () => {
  test('UN-01 ④ UN-07 ⑨ 전체 공지는 두 판매자의 알림함·팝업·메일 원장에 저마다 하나씩 가고, 이력에 2곳이 적히며, 보낸 사람은 어디에도 없다 [ASVS v5.0.0-14.2.6]', async () => {
    const both = [await seller(), await seller()];
    const draft = ops.draft();
    const posted = await ops.post(draft);
    await ops.rounds(2);
    expect(await ops.state(posted.noticeId)).toEqual(['DELIVERED', 2]);
    const want = { kind: 'URGENT_NOTICE', createdAt: posted.sentAt, vars: { phase: draft['phase'], title: draft['title'], body: draft['body'], popup: true, email: true } };
    for (const { promoterId } of both) {
      const items = await inbox(promoterId);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject(want);
      expect(await urgent(promoterId)).toEqual(items[0]);
      expect(await mails(promoterId)).toBe(1);
    }
    const whole = [...(await q<{ t: string }>('select partner_inbox::text as t from partner_inbox')), ...(await q<{ t: string }>('select partner_notification::text as t from partner_notification'))].map((r) => r.t).join();
    for (const leaked of [ops.operator['x-user-id']!, 'operator', 'owner@']) expect(whole).not.toContain(leaked);
  });

  test('UN-01 ⑤ 회차 공지는 그 회차의 판매자에게만 간다 [ASVS v5.0.0-8.2.2]', async () => {
    const [mine, other] = [await seller(), await seller()];
    const id = await ops.send({ targetKind: 'EVENT', eventId: mine.eventId });
    await ops.rounds(2);
    expect(await ops.state(id)).toEqual(['DELIVERED', 1]);
    expect([(await inbox(mine.promoterId)).length, (await inbox(other.promoterId)).length, await mails(other.promoterId)]).toEqual([1, 0, 0]);
  });

  test('UN-02 ⑦ UN-07 ⑩ core가 적은 뒤 202를 잃어도 다시 보내고, 알림 한 줄·메일 한 통이며, 이력의 판매자 수가 맞다 [ASVS v5.0.0-2.3.4]', async () => {
    const both = [await seller(), await seller()];
    proxy.cutNext = 2;
    const id = await ops.send();
    await ops.rounds(12);
    expect(proxy.replies).toEqual([{ status: 202, delivered: false }, { status: 202, delivered: false }, { status: 202, delivered: true }]);
    expect(await ops.state(id)).toEqual(['DELIVERED', 2]);
    for (const { promoterId } of both) expect([(await inbox(promoterId)).length, await mails(promoterId)]).toEqual([1, 1]);
  });

  test('UN-07 ⑪ core에 닿지 못하는 동안의 공지도 살아난 뒤 전달되고, 만든 시각은 관제가 보낸 시각이다', async () => {
    const s = await seller();
    proxy.down = true;
    const posted = await ops.post(ops.draft());
    await ops.rounds(4);
    expect(await inbox(s.promoterId)).toEqual([]);
    proxy.down = false;
    await ops.rounds(4);
    expect((await inbox(s.promoterId)).map((i) => i.createdAt)).toEqual([posted.sentAt]);
  });

  test('UN-07 ⑫ UN-05 관제가 받는 가장 긴 글과 제목 속 줄바꿈도 거절되지 않고 전달된다', async () => {
    const s = await seller();
    const drafts = [{ title: '🎫'.repeat(40), body: '🎫'.repeat(500) }, { title: '결제\n지연', body: '한 줄' }];
    for (const over of drafts) {
      const id = await ops.send(over);
      await ops.rounds(2);
      expect(await ops.state(id)).toEqual(['DELIVERED', 1]);
    }
    expect((await inbox(s.promoterId)).map((i) => i.vars['body'])).toEqual(['한 줄', '🎫'.repeat(500)]);
  });
});
