// 파트너 긴급 공지의 전달(UN-07~UN-09·UN-18, ADR-0518 결정 1·8, SCR-068)을 실제 PostgreSQL 18로 본다. 계획 FEAT-partner-urgent-notice-2026-12-22.
// 메모리로 볼 수 없는 것만 둔다: 함께 도는 두 파드, 보내는 동안의 DB 연결, 보내던 중에 죽은 파드, 마이그레이션. 전달 상태를 적는 칸의 이름은 구현이 고르므로 보지 않는다.
// 가짜는 core-svc의 HTTP 답(FakeCore)과 시계뿐이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, type FakeClock, fakeClock } from '@peaket/platform';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { type FakeCore, MIN, noticeCore, type NoticeOps, noticeStage, RECIPIENTS, START } from '../test/partner-notice-delivery-support.js';
import { migrateOnly } from './payout-cutover-stage.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let core: FakeCore;
let clock: FakeClock;
const pods: NoticeOps[] = [];
const pod = async (database: Database = db): Promise<NoticeOps> => {
  const p = await noticeStage({ database, core, clock });
  pods.push(p);
  return p;
};

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-partner-notice-int', max: 12 });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
}, 240_000);
afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});
beforeEach(() => {
  clock = fakeClock({ now: START });
  core = noticeCore(clock);
  vi.stubGlobal('fetch', core.fetch);
});
afterEach(async () => {
  core.release();
  for (const p of pods.splice(0)) await p.close();
  // 다음 시험의 고리가 이 시험의 남은 공지를 보내지 않게 지운다
  await admin.query('delete from partner_notice');
  vi.unstubAllGlobals();
});

describe('UN-08 실제 DB', () => {
  test('UN-08 ⑤ 두 파드의 고리가 겹쳐 돌아도(한쪽이 보내는 중이거나 같은 순간이거나) 밀린 공지를 저마다 한 번씩만 보낸다 [ASVS v5.0.0-2.3.4]', async () => {
    const [a, b] = [await pod(), await pod()];
    /** 한 번 실패해 다시 보낼 때를 기다리는 공지 30건 */
    const backlog = async (): Promise<string[]> => {
      core.modeOf = () => 503;
      const ids: string[] = [];
      for (let i = 0; i < 30; i += 1) ids.push(await (i % 2 === 0 ? a : b).send());
      await a.rounds(2);
      core.modeOf = () => 'ok';
      clock.advance(15_000);
      return ids;
    };
    // 한쪽이 잡아 보내는 중(core가 아직 답하지 않음)에 다른 쪽이 돈다. 이미 잡은 것을 또 보내면 여기서 겹친다
    const first = await backlog();
    core.hold();
    const sending = a.sweepOnly();
    await vi.waitFor(() => expect(core.sent.at(-1)?.atMs).toBe(clock.now()), { timeout: 5_000, interval: 10 });
    await a.idle({ held: true });
    const meanwhile = b.sweepOnly();
    await b.idle({ held: true });
    core.release();
    await Promise.all([sending, meanwhile]);
    core.gate = async () => undefined;
    // 같은 순간에 함께 돈다
    const second = await backlog();
    for (let i = 0; i < 4; i += 1) {
      await Promise.all([a.sweep(), b.sweep()]);
      clock.advance(15_000);
    }
    expect(a.acceptedIds().sort()).toEqual([...first, ...second].sort());
    expect(new Set((await b.history()).map((n) => [n.deliveryStatus, n.recipientCount].join()))).toEqual(new Set([`DELIVERED,${RECIPIENTS}`]));
  }, 120_000);

  test('UN-08 ⑥ core가 답하지 않는 동안에도 DB 연결 하나로 이력을 읽고 새 공지를 접수한다(연결을 붙들지 않는다)', { timeout: 20_000 }, async () => {
    const narrow = createDatabase({ url: container!.url, applicationName: 'ops-partner-notice-one', max: 1 });
    try {
      const s = await pod(narrow);
      core.hold();
      const first = await s.send();
      const sweeping = s.sweepOnly();
      await vi.waitFor(() => expect(core.sent).toHaveLength(1), { timeout: 5_000, interval: 10 });
      const second = await s.send();
      expect((await s.history()).map((n) => [n.noticeId, n.deliveryStatus]).sort()).toEqual([[first, 'PENDING'], [second, 'PENDING']].sort());
      core.release();
      await sweeping;
      await s.idle();
      await s.rounds(4);
      expect(s.acceptedIds().sort()).toEqual([first, second].sort());
    } finally {
      core.release();
      for (const p of pods.splice(0)) await p.close();
      await narrow.close();
    }
  });

  test('UN-07 ⑧ 보내던 중에 파드가 죽어도(답도 표시도 없음) 다른 파드의 고리가 30초 안에 이어 보낸다', async () => {
    // 죽는 파드만 쓰는 core다. 끝까지 답하지 않아, 이 파드가 보내던 것이 다른 파드가 보낸 것에 섞이지 않는다
    const unreached = noticeCore(clock);
    unreached.modeOf = () => 'offline';
    unreached.hold();
    vi.stubGlobal('fetch', unreached.fetch);
    const dying = await noticeStage({ database: db, core: unreached, clock });
    let sweeping: Promise<void> = Promise.resolve();
    try {
      const id = await dying.send();
      sweeping = dying.sweepOnly();
      await vi.waitFor(() => expect(unreached.sent).toHaveLength(1), { timeout: 5_000, interval: 10 });
      await dying.idle({ held: true });
      vi.stubGlobal('fetch', core.fetch);
      const next = await pod();
      await next.rounds(6);
      expect(next.acceptedIds()).toEqual([id]);
      expect(unreached.accepted).toEqual([]);
      expect(await next.state(id)).toEqual(['DELIVERED', RECIPIENTS]);
      // 죽는 줄 알았던 파드가 늦게 실패를 적어도 전달됨이 되돌아가지 않는다
      unreached.release();
      await sweeping;
      await dying.idle();
      await next.rounds(6);
      expect(next.acceptedIds()).toEqual([id]);
      expect(await next.state(id)).toEqual(['DELIVERED', RECIPIENTS]);
    } finally {
      unreached.release();
      await sweeping.catch(() => undefined);
      await dying.close();
    }
  }, 30_000);
});

describe('UN-09·UN-18 마이그레이션(0072 뒤)', () => {
  /** 이 묶음 앞의 마지막 파일. 그 뒤의 파일을 빼고 올리면 옛 ops-svc의 DB다 */
  const BEFORE = '0072';
  /** 옛 ops-svc가 공지를 넣는 칸(drizzle-partner-notice-store.ts insert). 새 칸을 모른다 */
  const OLD_INSERT = `insert into partner_notice (id, target_kind, event_id, phase, title, body, channels, sent_by, sent_by_role, sent_at, recipient_count, version, idempotency_key, request_hash, created_at)
    values ($1, 'ALL', null, 'OCCURRED', $2, '본문', '["CONSOLE_POPUP"]'::jsonb, $3, 'operator', $4, null, 1, $5, 'hash', $4)`;

  test('UN-09 ③ UN-18 ② 마이그레이션 때 있던 공지는 방금 것이라도 전달되지 않음이고 보내지 않으며, 그 뒤 옛 파드가 저장한 공지는 새 파드가 넘긴다', async () => {
    const old = await startPostgres();
    const client = new pg.Client({ connectionString: old.url });
    let database: Database | undefined;
    try {
      await migrateOnly(old.url, (f) => f.slice(0, 4) <= BEFORE);
      await client.connect();
      const put = async (title: string, at: number): Promise<string> => {
        const id = randomUUID();
        await client.query(OLD_INSERT, [id, title, randomUUID(), new Date(at), randomUUID()]);
        return id;
      };
      const [stale, recent] = [await put('사흘 전', START - 72 * 60 * MIN), await put('1분 전', START - MIN)];
      await migrateOps(old.url);
      // 배포가 끝날 때까지 옛 파드가 새 칸 없이 넣는다
      const byOldPod = await put('옛 파드가 저장', START);

      database = createDatabase({ url: old.url, applicationName: 'ops-partner-notice-migrated', max: 4 });
      const s = await pod(database);
      expect((await s.history()).map((n) => [n.noticeId, n.deliveryStatus])).toEqual([[byOldPod, 'PENDING'], [recent, 'NOT_DELIVERED'], [stale, 'NOT_DELIVERED']]);
      await s.rounds(4);
      expect(core.sent.map((x) => x.body['noticeId'])).toEqual([byOldPod]);
      expect([await s.state(byOldPod), await s.state(recent), await s.state(stale)]).toEqual([['DELIVERED', RECIPIENTS], ['NOT_DELIVERED', null], ['NOT_DELIVERED', null]]);
      // 이미 끝난 옛 공지를 새로 알리지 않는다
      expect(s.logs.filter((l) => l['noticeId'] === stale || l['noticeId'] === recent)).toEqual([]);
    } finally {
      for (const p of pods.splice(0)) await p.close();
      await client.end().catch(() => undefined);
      await database?.close();
      old.stop();
    }
  }, 240_000);
});
