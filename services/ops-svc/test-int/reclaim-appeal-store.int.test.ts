// 양도 회수의 예고와 소명을 실제 PostgreSQL 18 저장소로 본다(FR-059, POL-038 ③, ADR-0623, transfer-refund §7.1).
// 단위 시험(test/reclaim-appeals.test.ts)의 규칙은 메모리 저장소다. 여기서는 소명 기한이 앞당겨지지 않는 식, 겹친 소명과 승인이 한 행을 두고 겨루는 차례,
// 5분 작업의 목록이 부분 인덱스를 쓰는지를 본다. 대역은 core-svc로 보내는 알림과 회수를 실행하는 ticket-svc다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock } from '@peaket/platform';
import type pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { ApprovalLifecycle } from '../src/modules/approvals/index.js';
import { DrizzleApprovalLifecycleStore } from '../src/modules/approvals/adapters/db/drizzle-lifecycle-store.js';
import { DrizzleAuditChain } from '../src/modules/audit/index.js';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import { csCaseKit, DrizzleCsCaseStore } from '../src/modules/cases/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-31T01:00:00.000Z');
const HOLDER = randomUUID();
const lead = { accountId: randomUUID(), sessionId: 's1', role: 'cs_lead' };
const commander = { accountId: randomUUID(), sessionId: 's2', role: 'commander' };
const clock = fakeClock({ now: T0 });

let container: PostgresContainer;
let database: Database;
let store: DrizzleApprovalLifecycleStore;
let approvals: ApprovalLifecycle;
/** core-svc 연결이 끊겨 예고가 닿지 않는다 */
let isCoreDown = false;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  database = createDatabase({ url: container.url, applicationName: 'ops-svc-reclaim-appeal-int', max: 10 });
  store = new DrizzleApprovalLifecycleStore(database);
  approvals = new ApprovalLifecycle({
    store,
    audit: new DrizzleAuditChain(database),
    clock,
    reauth: { verify: async (token) => ({ accountId: token!, factors: ['password', 'totp', 'passkey'] }) },
    targets: {
      basis: async () => ({ targetAccountId: randomUUID(), expectedHolderAccountId: HOLDER, entryStartsAtMs: T0 + 30 * DAY, eventId: randomUUID(), seatLabel: 'R구역 12열 7번' }),
      changed: async () => 'OK',
    },
    executors: {
      refund: async () => {
        throw new Error('부르지 않는다');
      },
      reclaim: async () => ({ result: 'RECLAIMED' }),
    },
    reclaimNotices: {
      set: async () => {
        if (isCoreDown) throw new Error('core 연결 실패');
      },
      appeal: async () => null,
    },
    reclaimCases: csCaseKit({ store: new DrizzleCsCaseStore(database), alerts: new MemoryOpsAlertStore() }).reclaimAppeals,
  });
}, 300_000);

afterAll(async () => {
  await database?.close();
  container?.stop();
});

const requested = async () => (await approvals.request({ kind: 'TRANSFER_RECLAIM', targetRef: randomUUID(), amount: 0, reasonCode: 'ACCOUNT_TAKEOVER', reasonText: '계정 탈취 신고' }, lead)).approvalId;
const appeal = (approvalId: string, appealId = randomUUID()) => approvals.receiveReclaimAppeal(approvalId, { appealId, accountId: HOLDER, submittedAt: new Date(T0).toISOString() });
const approve = async (approvalId: string) => approvals.approve(approvalId, commander, commander.accountId, undefined, String((await store.find(approvalId))!.version));
const rowOf = async (approvalId: string) =>
  (await database.pool.query<{ status: string; state: string; not_before: Date; appeal_id: string | null; submitted_at: Date | null }>(
    'select status, reclaim_notice_state as state, appeal_not_before as not_before, reclaim_appeal_id as appeal_id, reclaim_appeal_submitted_at as submitted_at from approval_request where id = $1',
    [approvalId],
  )).rows[0]!;

test('FR-059 ADR-0623 예고가 닿지 않으면 SENDING에 머물고, 다시 보낼 때 소명 기한은 늦춰질 뿐 앞당겨지지 않는다', async () => {
  isCoreDown = true;
  const id = await requested();
  expect(await rowOf(id)).toMatchObject({ state: 'SENDING', not_before: new Date(T0 + DAY) });

  expect(await store.startReclaimNotice(id, new Date(T0 + DAY / 2))).toBe(true);
  expect((await rowOf(id)).not_before).toEqual(new Date(T0 + DAY));

  isCoreDown = false;
  clock.advance(3_600_000);
  await approvals.tick();
  expect(await rowOf(id)).toMatchObject({ state: 'OPEN', not_before: new Date(T0 + DAY + 3_600_000) });
  // 알린 뒤에는 기한을 다시 잡지 않는다. 다른 종류의 승인에는 예고가 없다
  expect(await store.startReclaimNotice(id, new Date(T0 + 9 * DAY))).toBe(false);
  const refund = randomUUID();
  await database.pool.query("insert into approval_request (id, kind, target_ref, requested_by, requester_role, required_approvals, status, created_at, updated_at, version) values ($1::uuid, 'SYSTEM_FAULT_REFUND', $1::text, $2, 'cs_lead', 1, 'PENDING_APPROVAL', $3, $3, 1)", [refund, lead.accountId, new Date(T0)]);
  expect(await store.startReclaimNotice(refund, new Date(T0 + DAY))).toBe(false);
});

test('FR-059 ADR-0623 겹쳐 온 소명 여덟 가운데 하나만 이어지고 CS 건도 하나다. 같은 소명을 다시 보내면 낸 때가 바뀌지 않는다', async () => {
  const id = await requested();
  const appealIds = Array.from({ length: 8 }, () => randomUUID());
  const results = await Promise.allSettled(appealIds.map((appealId) => appeal(id, appealId)));
  const linked = appealIds.filter((_, n) => results[n]!.status === 'fulfilled' && (results[n] as PromiseFulfilledResult<{ result: string }>).value.result === 'SUBMITTED');
  expect(linked).toHaveLength(1);
  const row = await rowOf(id);
  expect(row.appeal_id).toBe(linked[0]);
  expect((await database.pool.query("select 1 from cs_case where target_ref = any($1::text[])", [appealIds])).rowCount).toBe(1);

  expect(await store.attachReclaimAppeal({ approvalId: id, appealId: linked[0]!, submittedAt: new Date(T0 + 5_000) })).toBe(true);
  expect((await rowOf(id)).submitted_at).toEqual(row.submitted_at);
});

/** 다른 연결이 그 행을 바꾸고 아직 끝내지 않은 동안 contender를 부르고, 잠금을 기다리는 것을 본 뒤 끝낸다 */
async function whileRowIsHeld<T>(change: (holder: pg.PoolClient) => Promise<unknown>, contender: () => Promise<T>): Promise<T> {
  const holder = await database.pool.connect();
  try {
    await holder.query('begin');
    await change(holder);
    const contending = contender();
    await expect.poll(async () => (await database.pool.query("select 1 from pg_stat_activity where application_name = 'ops-svc-reclaim-appeal-int' and wait_event_type = 'Lock'")).rowCount, { timeout: 30_000, interval: 50 }).toBe(1);
    await holder.query('commit');
    return await contending;
  } finally {
    // 중간에 실패해도 잠금을 놓아 다른 시험과 연결 닫기가 멈추지 않게 한다(끝낸 트랜잭션이면 아무 일도 하지 않는다)
    await holder.query('rollback');
    holder.release();
  }
}

test('FR-059 ADR-0623 승인이 먼저 행을 잡았으면 늦은 소명은 이어지지 않고, 소명이 먼저면 이어진 채로 승인이 뒤따른다', async () => {
  const taken = await requested();
  const late = await whileRowIsHeld(
    (holder) => holder.query("update approval_request set status = 'EXECUTING', version = version + 1 where id = $1", [taken]),
    () => appeal(taken),
  );
  expect(late).toEqual({ result: 'INVALID' });
  expect(await rowOf(taken)).toMatchObject({ status: 'EXECUTING', appeal_id: null, submitted_at: null });

  const appealed = await requested();
  const appealId = randomUUID();
  clock.advance(2 * DAY);
  const approved = await whileRowIsHeld(
    (holder) => holder.query('update approval_request set reclaim_appeal_id = $2, reclaim_appeal_submitted_at = $3 where id = $1', [appealed, appealId, new Date(T0)]),
    () => approve(appealed),
  );
  expect(approved.status).toBe('DONE');
  expect(await rowOf(appealed)).toMatchObject({ status: 'DONE', state: 'CLOSED', appeal_id: appealId });
});

test('FR-059 ADR-0623 5분 작업의 목록은 끝나지 않은 예고만 만든 차례로 주고, 승인 업무가 많아도 부분 인덱스로 읽는다', async () => {
  await database.pool.query("update approval_request set reclaim_notice_state = 'CLOSED' where reclaim_notice_state is not null");
  const ids: string[] = [];
  for (let n = 0; n < 3; n += 1) {
    clock.advance(1_000);
    ids.push(await requested());
  }
  await database.pool.query("update approval_request set reclaim_notice_state = 'CLOSED' where id = $1", [ids[1]]);
  await database.pool.query(
    `insert into approval_request (id, kind, target_ref, requested_by, requester_role, required_approvals, status, created_at, updated_at, version)
     select gen_random_uuid(), 'SYSTEM_FAULT_REFUND', gen_random_uuid()::text, gen_random_uuid(), 'cs_lead', 1, 'DONE', $1::timestamptz - n * interval '1 minute', $1, 1 from generate_series(1, 20000) n`,
    [new Date(T0)],
  );
  await database.pool.query('analyze approval_request');
  const scans = async () => Number((await database.pool.query<{ n: string }>("select idx_scan as n from pg_stat_user_indexes where indexrelname = 'approval_request_reclaim_notice_idx'")).rows[0]!.n);
  const before = await scans();

  expect((await store.openReclaimNotices(500)).map((r) => r.approvalId)).toEqual([ids[0], ids[2]]);
  expect((await store.openReclaimNotices(1)).map((r) => r.approvalId)).toEqual([ids[0]]);
  // 통계는 연결이 쉴 때 늦게 반영된다
  await expect.poll(scans, { timeout: 60_000, interval: 500 }).toBeGreaterThan(before);
});
