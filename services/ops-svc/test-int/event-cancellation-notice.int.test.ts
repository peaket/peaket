// 회차 취소 판정 알림의 저장(PS-08~PS-10·PS-16, ADR-0517 결정 3·6, SCR-062)을 실제 PostgreSQL 18로 본다. 계획 FEAT-partner-inbox-settle-2026-12-22.
// 메모리로 볼 수 없는 것만 둔다: 함께 도는 두 파드, 되돌려진 판정, 다시 시작한 프로세스, 판정 행의 판(version), 마이그레이션. 표시 칸의 이름은 구현이 고르므로 보지 않는다.
// 가짜는 core-svc의 HTTP 답(FakeCore)과 purchase-svc 포트, 시계뿐이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, type FakeClock, fakeClock } from '@peaket/platform';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { FakeCore, MIN, opsStage, type Ops, START } from '../test/event-cancellation-notice-support.js';
import { migrateOnly } from './payout-cutover-stage.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let core: FakeCore;
let clock: FakeClock;
const pods: Ops[] = [];
const pod = async (database: Database = db): Promise<Ops> => {
  const p = await opsStage({ database, core, clock });
  pods.push(p);
  return p;
};

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-cancellation-notice-int', max: 12 });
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
  core = new FakeCore(() => clock.now());
  vi.stubGlobal('fetch', core.fetch);
});
afterEach(async () => {
  for (const p of pods.splice(0)) await p.close();
  // 다음 시험의 고리가 이 시험의 남은 판정을 보내지 않게 지운다
  await admin.query('delete from event_cancellation_request');
  vi.unstubAllGlobals();
});

const rowOf = async (id: string) => (await admin.query<{ status: string; version: string; updated_at: Date }>('select status, version::text as version, updated_at from event_cancellation_request where request_id = $1', [id])).rows[0]!;

describe('PS-08·PS-09 실제 DB', () => {
  test('PS-09 ⑫ 두 파드의 고리가 같은 순간에 돌아도 밀린 판정 30건을 저마다 한 번씩만 보낸다 [ASVS v5.0.0-2.3.4]', async () => {
    const [a, b] = [await pod(), await pod()];
    core.modeOf = () => 503;
    const ids: string[] = [];
    for (let i = 0; i < 30; i += 1) ids.push(i % 2 === 0 ? await a.rejected() : await a.confirmed());
    core.modeOf = () => 'ok';
    // 두 파드가 모두 보내기 시작했거나 한쪽이 할 일 없이 끝난 뒤에야 core가 답한다. 한쪽이 잡은 것을 다른 쪽이 또 보내면 여기서 겹친다
    let waiting = 0;
    let open!: () => void;
    const both = new Promise<void>((resolve) => (open = resolve));
    core.gate = async () => {
      waiting += 1;
      if (waiting === 2) open();
      await both;
    };
    for (let i = 0; i < 4; i += 1) {
      clock.advance(MIN);
      const sweeps = [a.sweep(), b.sweep()];
      void Promise.race(sweeps).then(open, open);
      await Promise.all(sweeps);
    }
    expect(core.accepted.map((x) => x['requestId']).sort()).toEqual([...ids].sort());
  }, 120_000);

  test('PS-08 ⑨ 반려가 커밋되지 못하면 알리지 않고, 다시 반려하면 한 번 보낸다 [ASVS v5.0.0-2.3.3]', async () => {
    const s = await pod();
    const id = await s.request(s.round());
    await admin.query("create function test_notice_fail() returns trigger language plpgsql as $$ begin raise exception '시험이 일부러 낸 실패'; end $$");
    await admin.query("create trigger test_notice_broken before insert on audit_chain for each row when (new.record_type = 'EVENT_CANCELLATION_REJECTED') execute function test_notice_fail()");
    try {
      expect((await s.reject(id, '사유')).statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      await admin.query('drop trigger test_notice_broken on audit_chain');
    }
    await s.ticks(2);
    expect((await rowOf(id)).status).toBe('REQUESTED');
    expect(core.sent).toEqual([]);
    expect((await s.reject(id, '사유')).statusCode).toBe(200);
    await s.ticks(2);
    expect(core.accepted.map((x) => x['requestId'])).toEqual([id]);
  });

  test('PS-09 ⑬ 보내지 못한 채 프로세스가 끝나도 새 프로세스가 이어 보낸다', async () => {
    const old = await pod();
    core.modeOf = () => 'offline';
    const ids = [await old.rejected(), await old.confirmed()];
    await old.close();
    pods.splice(pods.indexOf(old), 1);
    core.modeOf = () => 'ok';
    const next = await pod();
    await next.ticks(2);
    expect(core.accepted.map((x) => x['requestId']).sort()).toEqual([...ids].sort());
  });

  test('PS-09 ⑳ 바탕에서 보내던 중에 프로세스가 죽어도(답도 표시도 없음) 다른 파드의 고리가 이어 보낸다', async () => {
    // 죽는 파드만 쓰는 core다. 끝까지 답하지 않아, 이 파드가 보내던 것이 다른 파드가 보낸 것에 섞이지 않는다
    const unreached = new FakeCore(() => clock.now());
    unreached.modeOf = () => 'offline';
    unreached.hold();
    vi.stubGlobal('fetch', unreached.fetch);
    const dying = await opsStage({ database: db, core: unreached, clock });
    try {
      const [toConfirm, toReject] = [await dying.request(dying.round()), await dying.request(dying.round())];
      await dying.judge(toConfirm);
      expect((await dying.approveOnly(toConfirm)).statusCode).toBe(200);
      expect((await dying.rejectOnly(toReject, '사유')).statusCode).toBe(200);
      await dying.idle({ held: true });
      vi.stubGlobal('fetch', core.fetch);
      const next = await pod();
      await next.ticks(2);
      expect(core.accepted.map((x) => x['requestId']).sort()).toEqual([toConfirm, toReject].sort());
      expect(unreached.accepted).toEqual([]);
    } finally {
      unreached.release();
      await dying.idle();
      await dying.close();
    }
  }, 30_000);

  test('PS-09 ㉑ 판정 뒤에 보내기 표시를 쓰지 못해도 판정은 성공하고, 처리되지 않은 거절이 새지 않으며, 돌아온 뒤 고리가 보낸다 [ASVS v5.0.0-16.5.2]', async () => {
    const s = await pod();
    const [toConfirm, toReject] = [await s.request(s.round()), await s.request(s.round())];
    await s.judge(toConfirm);
    const leaked: unknown[] = [];
    const onLeak = (reason: unknown) => void leaked.push(reason);
    // 판(version)을 올리지 않는 고치기는 판정이 아니라 보내기의 표시다. 그것만 실패시킨다
    await admin.query("create or replace function test_mark_fail() returns trigger language plpgsql as $$ begin raise exception '시험이 일부러 낸 실패'; end $$");
    await admin.query('create trigger test_mark_broken before update on event_cancellation_request for each row when (old.version = new.version) execute function test_mark_fail()');
    process.on('unhandledRejection', onLeak);
    try {
      expect((await s.approve(toConfirm)).body['status']).toBe('RUNNING');
      expect((await s.reject(toReject, '사유')).body['status']).toBe('REJECTED');
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onLeak);
      await admin.query('drop trigger test_mark_broken on event_cancellation_request');
    }
    expect(leaked).toEqual([]);
    core.sent.length = 0;
    await s.ticks(2);
    expect(core.accepted.map((x) => x['requestId']).sort()).toEqual([toConfirm, toReject].sort());
  });

  test('PS-09 ⑭ 보내기는 판정 행의 상태·판·고친 시각을 바꾸지 않는다(멈춤·재개의 조건부 저장과 겨루지 않는다)', async () => {
    const s = await pod();
    core.modeOf = () => 503;
    const id = await s.confirmed();
    const before = await rowOf(id);
    await s.ticks(2);
    core.modeOf = () => 'ok';
    await s.ticks(2);
    expect(core.accepted).toHaveLength(1);
    expect(await rowOf(id)).toEqual(before);
  });
});

describe('PS-10·PS-16 마이그레이션(0070 뒤)', () => {
  /** 이 묶음 앞의 마지막 파일. 그 뒤의 파일을 빼고 올리면 옛 ops-svc의 DB다 */
  const BEFORE = '0070';
  /** 옛 ops-svc가 요청을 넣는 칸(drizzle-store.ts insertValues). 새 칸을 모른다 */
  const OLD_INSERT = `insert into event_cancellation_request
      (request_id, event_id, kind, status, reason, requested_by, requested_at, fault, judgement_reason, fan_notice_reason, judged_by, judged_at, approved_by, approved_at, refund_job_state, version, updated_at,
       requested_via, promoter_id, fault_opinion, evidence_ref, new_starts_at, dry_run, rejection_reason)
    values ($1, $2, 'CANCEL', $3, '출연진 부상', $4, $5, $6, null, null, $7, null, $8, $9, $10, 1, $5, 'PARTNER', $11, null, null, null, null, $12)`;

  test('PS-10 ② PS-16 ② 마이그레이션 때 이미 끝난 판정은 보내지 않고, 그 뒤 옛 파드가 끝낸 판정은 이어 보내며, 그때 진행 중이던 요청은 끝날 때 보내며, 옛 코드의 넣기도 된다', async () => {
    const old = await startPostgres();
    const client = new pg.Client({ connectionString: old.url });
    let database: Database | undefined;
    try {
      await migrateOnly(old.url, (f) => f.slice(0, 4) <= BEFORE);
      await client.connect();
      const put = async (status: string, jobState: string | null = status): Promise<{ id: string; eventId: string; promoterId: string }> => {
        const [id, eventId, promoterId] = [randomUUID(), randomUUID(), randomUUID()];
        const approved = ['RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED'].includes(status);
        const at = new Date(START - 60 * MIN);
        await client.query(OLD_INSERT, [id, eventId, status, randomUUID(), at, approved ? 'ORGANIZER' : null, approved ? randomUUID() : null, approved ? randomUUID() : null, approved ? at : null, approved ? jobState : null, promoterId, status === 'REJECTED' ? '옛 반려' : null]);
        return { id, eventId, promoterId };
      };
      for (const status of ['REJECTED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED']) await put(status);
      const [toReject, toConfirm, startedBefore] = [await put('REQUESTED'), await put('REQUESTED'), await put('REQUESTED')];
      // 일괄 환불 시작의 답을 기다리던 확정. 옛 파드가 마이그레이션 뒤에 끝낸다
      const confirming = await put('RUNNING', null);
      await migrateOps(old.url);
      // 배포가 끝날 때까지 옛 파드가 새 칸 없이 넣는다
      const byOldPod = await put('REQUESTED');
      // 그때 옛 파드가 끝낸 요청. 옛 코드는 상태만 고치고 새 칸을 모른다(drizzle-store.ts save)
      const endedByOldPod = async (r: { id: string }, status: string, jobState: string | null): Promise<string> => {
        const approved = status !== 'REJECTED';
        const changed = await client.query(
          `update event_cancellation_request set status = $2, fault = $3, judged_by = $4, approved_by = $5, approved_at = $6::timestamptz, refund_job_state = $7, rejection_reason = $8, version = 2, updated_at = $9::timestamptz
            where request_id = $1 and version = 1`,
          [r.id, status, approved ? 'ORGANIZER' : null, approved ? randomUUID() : null, approved ? randomUUID() : null, approved ? new Date(START) : null, jobState, approved ? null : '옛 파드의 반려', new Date(START)],
        );
        expect(changed.rowCount).toBe(1);
        return r.id;
      };
      const ended = [
        [await endedByOldPod(await put('REQUESTED'), 'REJECTED', null), 'REJECTED'],
        [await endedByOldPod(await put('REQUESTED'), 'RUNNING', 'RUNNING'), 'CONFIRMED'],
        [await endedByOldPod(await put('REQUESTED'), 'COMPLETED', 'COMPLETED'), 'CONFIRMED'],
        [await endedByOldPod(startedBefore, 'REJECTED', null), 'REJECTED'],
        [await endedByOldPod(confirming, 'RUNNING', 'RUNNING'), 'CONFIRMED'],
      ];
      // 환불 시작의 답을 받기 전에 멈춘 확정은 끝난 것이 아니다
      await endedByOldPod(await put('REQUESTED'), 'RUNNING', null);

      database = createDatabase({ url: old.url, applicationName: 'ops-cancellation-notice-migrated', max: 4 });
      const s = await pod(database);
      await s.ticks(12);
      expect(core.sent.map((x) => [x.body['requestId'], x.body['result']]).sort()).toEqual([...ended].sort());
      core.sent.length = 0;
      for (const r of [toReject, byOldPod]) expect((await s.reject(r.id, '사유')).statusCode).toBe(200);
      await s.judge(toConfirm.id);
      expect((await s.approve(toConfirm.id)).statusCode).toBe(200);
      await s.ticks(2);
      expect(core.accepted.map((x) => [x['requestId'], x['promoterId'], x['result']]).sort()).toEqual(
        [
          [toReject.id, toReject.promoterId, 'REJECTED'],
          [byOldPod.id, byOldPod.promoterId, 'REJECTED'],
          [toConfirm.id, toConfirm.promoterId, 'CONFIRMED'],
        ].sort(),
      );
    } finally {
      for (const p of pods.splice(0)) await p.close();
      await client.end().catch(() => undefined);
      await database?.close();
      old.stop();
    }
  }, 240_000);
});
