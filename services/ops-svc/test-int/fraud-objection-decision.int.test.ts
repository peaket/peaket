// 이의 판단의 저장(R-T35, SCR-071, ADR-0619)을 실제 PostgreSQL 18과 관제 경로로 본다: 메모·의견·이의 판단·감사가 한 트랜잭션에 남는지,
// 자리가 없는 표의 보상 건이 표마다 하나인지, 보상 건을 열지 못해도 이의 인정이 저장되는지, 한 건씩 판단할 때의 사건 상태.
// 대역은 바깥 경계뿐이다: 우선 구매를 만드는 purchase-svc, 표 잠금, 팬 알림. 규칙의 갈래는 test/fraud-evidence-http.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { ReceiveCaseRequested, weekendOnlyCalendar } from '../src/modules/cases/index.js';
import { CsFraudCompensationCases, DrizzleInvestigationStore, type FraudCaseNotifier, type FraudCaseRecord, type InvestigationsModuleDeps } from '../src/modules/investigations/index.js';
import { FakeAdminIdentity } from '../test/admin-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const DAY = 86_400_000;
const EVENT = randomUUID();
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();
const admin = new FakeAdminIdentity();

let pg: PostgresContainer;
let database: Database;
let store: DrizzleInvestigationStore;
let svc: Awaited<ReturnType<typeof createService>>;
/** purchase-svc가 취소된 표마다 답하는 우선 구매 결과 */
let priority: 'NO_SEAT' | 'ENTRY_STARTED' | 'SAME_SEAT' = 'NO_SEAT';

const nothing = async () => undefined;
const notifier: FraudCaseNotifier = { holderNotice: nothing, actionNotice: nothing, holderResult: nothing, objectionDecided: nothing, restrictionLifted: nothing, transferLockReleased: nothing, deadlineNotice: nothing };

beforeAll(async () => {
  pg = await startPostgres();
  await migrateOps(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ops-svc-objection-decision-int', max: 8 });
  store = new DrizzleInvestigationStore(database);
  const base: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = {
    store,
    schedule: { get: nothing },
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: nothing },
    notifier,
    labels: { apply: nothing },
    alerts: { raise: nothing },
    access: { record: nothing },
    events: { emit: () => undefined },
    verifier: { verify: async () => ({ ok: true, mismatchedTables: [] }) },
    now: () => clock.now(),
  };
  // AppModule이 읽는 추가 조립(main.ts와 같은 이름)
  const investigations = {
    ...base,
    calendar: weekendOnlyCalendar,
    fraudPriority: { run: async (i: { cancelledTicketIds: readonly string[] }) => ({ decision: 'ACCEPTED' as const, grants: i.cancelledTicketIds.map((ticketId) => ({ ticketId, result: priority })) }) },
    fraudCompensation: new CsFraudCompensationCases(() => svc.app.get(ReceiveCaseRequested), () => clock.now()),
  };
  svc = await createService({
    name: 'ops-svc-objection-decision',
    module: AppModule.register({ database, background: false, calendar: weekendOnlyCalendar, adminAccounts: { identity: admin }, investigations }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 300_000);

afterAll(async () => {
  await svc?.close();
  await database?.close();
  pg?.stop();
});

beforeEach(async () => {
  priority = 'NO_SEAT';
  await database.pool.query('drop trigger if exists objection_audit_down on audit_chain');
  await database.pool.query('drop trigger if exists objection_cs_down on cs_case');
});

const investigator = () => {
  const who = identity.ops('cs_lead');
  admin.seed({ adminAccountId: who['x-user-id']!, role: 'cs_lead', designations: ['FRAUD_INVESTIGATOR'] });
  return who;
};

/** 표를 취소당한 계정마다 이의를 낸 사건. tickets는 계정마다 취소된 표의 수다 */
async function objected(tickets: readonly number[]) {
  const accounts = tickets.map((n) => ({ accountId: randomUUID(), ticketIds: Array.from({ length: n }, () => randomUUID()) }));
  const sold = accounts.flatMap((a) => a.ticketIds.map((ticketId) => ({ ticketId, payerAccountId: a.accountId })));
  const record: FraudCaseRecord = {
    caseId: randomUUID(),
    eventId: EVENT,
    clusterId: randomUUID(),
    status: 'OBJECTED',
    reasonCategory: 'MACRO_BOT',
    assigneeId: randomUUID(),
    cancelDeadlineAtMs: NOW + 7 * DAY,
    appealDueAtMs: NOW - 5 * DAY,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: 'BOT',
    version: 1,
    createdAtMs: NOW - 10 * DAY,
    closedAtMs: null,
    members: accounts.map(({ accountId, ticketIds }) => ({
      accountId,
      ticketCount: ticketIds.length,
      signals: [],
      addedBy: 'SYSTEM',
      removedAtMs: null,
      appealResult: 'REJECTED',
      appealDueAtMs: NOW - 5 * DAY,
      lockExpiresAtMs: null,
      objectionResult: 'SUBMITTED',
      objectionReceivedAtMs: NOW - DAY,
      actionNotifiedAtMs: NOW - 2 * DAY,
    })),
    events: [{ seq: 1, kind: 'ACTION_EXECUTED', actorId: null, note: null, detail: { targets: sold, results: sold.map(({ ticketId }) => ({ ticketId, outcome: 'ACCEPTED' })) }, occurredAtMs: NOW - 2 * DAY }],
  };
  await store.putCase(record);
  return { caseId: record.caseId, accounts };
}

const decide = (who: Record<string, string>, caseId: string, version: number, body: object) =>
  svc.http.inject({ method: 'PATCH', url: `/v1/ops/fraud-cases/${caseId}`, headers: { ...who, 'content-type': 'application/json', 'if-match': `"${version}"` }, payload: JSON.stringify(body) });
const accepted = (accountId: string) => ({ accountId, decision: 'ACCEPTED', reason: '가족이 함께 샀다' });
const q = async <R extends object>(sql: string, params: unknown[]): Promise<R[]> => (await database.pool.query(sql, params)).rows as R[];
const eventsOf = (caseId: string) => q<{ kind: string; note: string | null }>('select kind, note from fraud_case_event where case_id = $1 and seq > 1 order by seq', [caseId]);
const compensationsOf = (ticketIds: readonly string[]) => q<{ target_ref: string; category: string; status: string }>("select target_ref, category, status from cs_case where kind = 'FRAUD_OBJECTION_COMPENSATION' and target_ref = any($1::text[])", [ticketIds]);
const auditsOf = async (caseId: string) => (await q<{ n: number }>('select count(*)::int n from audit_chain where record_id = $1', [caseId]))[0]!.n;

test('R-T35 이의 인정과 메모·의견·감사가 함께 남고, 자리가 없는 표마다 보상 건이 하나씩 열린다', async () => {
  const c = await objected([2]);
  const { accountId, ticketIds } = c.accounts[0]!;
  const r = await decide(investigator(), c.caseId, 1, { note: '가족관계증명서를 확인했다', investigatorOpinion: '오인으로 본다', objectionDecisions: [accepted(accountId)] });

  expect(r.statusCode, r.payload).toBe(200);
  expect((await eventsOf(c.caseId)).map((e) => e.kind)).toEqual(['NOTE', 'NOTE', 'OBJECTION_DECIDED', 'PRIORITY_GRANTED', 'REVERSED']);
  expect(await store.getCase(c.caseId)).toMatchObject({ status: 'REVERSED', outcomeLabel: 'HUMAN', investigatorOpinion: '오인으로 본다', version: 2, members: [{ accountId, objectionResult: 'ACCEPTED', objectionDecisionReason: '가족이 함께 샀다' }] });
  expect(await auditsOf(c.caseId)).toBe(1);
  const compensations = await compensationsOf(ticketIds);
  expect(compensations.map((x) => x.target_ref).sort()).toEqual([...ticketIds].sort());
  expect(new Set(compensations.map((x) => `${x.category}/${x.status}`))).toEqual(new Set(['NO_SEAT/OPEN']));
});

test('R-T35 같은 표의 보상 건을 한꺼번에 여러 번 열어도 하나이고, 해결된 뒤 다시 열어도 처음 건이다', async () => {
  const cases = new CsFraudCompensationCases(() => svc.app.get(ReceiveCaseRequested), () => clock.now());
  const ticketId = randomUUID();
  const input = { caseId: randomUUID(), eventId: EVENT, accountId: randomUUID(), ticketId, reason: 'NO_SEAT' as const, actorId: randomUUID() };
  // 겹친 받기는 '처리 중'으로 물러날 수 있다. 그때도 건은 하나다
  const settled = await Promise.allSettled(Array.from({ length: 8 }, () => cases.open(input)));
  const opened = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value.caseId] : []));
  expect(new Set(opened).size).toBe(1);
  expect(await compensationsOf([ticketId])).toHaveLength(1);

  await database.pool.query("update cs_case set status = 'RESOLVED', resolved_at = $2 where id = $1", [opened[0], new Date(NOW)]);
  expect((await cases.open(input)).caseId).toBe(opened[0]);
  expect(await compensationsOf([ticketId])).toHaveLength(1);
});

test('R-T35 감사를 쓰지 못하면 메모·의견·이의 판단이 모두 남지 않고, 다시 보내면 보상 건은 늘지 않은 채 저장된다', async () => {
  const c = await objected([1]);
  const { accountId, ticketIds } = c.accounts[0]!;
  await database.pool.query("create or replace function objection_audit_down() returns trigger language plpgsql as $$ begin raise exception '감사 저장 실패(시험 주입)'; end $$");
  await database.pool.query(`create trigger objection_audit_down before insert on audit_chain for each row when (new.record_id = '${c.caseId}'::uuid) execute function objection_audit_down()`);
  const who = investigator();
  const body = { note: '증빙 확인', investigatorOpinion: '오인', objectionDecisions: [accepted(accountId)] };

  expect((await decide(who, c.caseId, 1, body)).statusCode).toBeGreaterThanOrEqual(500);
  expect(await eventsOf(c.caseId)).toEqual([]);
  expect(await store.getCase(c.caseId)).toMatchObject({ status: 'OBJECTED', investigatorOpinion: null, version: 1, members: [{ objectionResult: 'SUBMITTED' }] });

  await database.pool.query('drop trigger objection_audit_down on audit_chain');
  expect((await decide(who, c.caseId, 1, body)).statusCode).toBe(200);
  expect((await store.getCase(c.caseId))!.status).toBe('REVERSED');
  expect(await compensationsOf(ticketIds)).toHaveLength(1);
});

test('R-T35 보상 건을 열지 못해도 이의 인정은 저장되고, 직접 열어야 한다는 메모가 사건에 남는다', async () => {
  const c = await objected([1]);
  const { accountId, ticketIds } = c.accounts[0]!;
  await database.pool.query("create or replace function objection_cs_down() returns trigger language plpgsql as $$ begin raise exception 'CS 처리함 저장 실패(시험 주입)'; end $$");
  await database.pool.query("create trigger objection_cs_down before insert on cs_case for each row when (new.kind = 'FRAUD_OBJECTION_COMPENSATION') execute function objection_cs_down()");

  const r = await decide(investigator(), c.caseId, 1, { objectionDecisions: [accepted(accountId)] });
  expect(r.statusCode, r.payload).toBe(200);
  expect(await store.getCase(c.caseId)).toMatchObject({ status: 'REVERSED', members: [{ objectionResult: 'ACCEPTED' }] });
  expect((await eventsOf(c.caseId)).filter((e) => e.note === 'COMPENSATION_CREATE_FAILED')).toHaveLength(1);
  expect(await compensationsOf(ticketIds)).toEqual([]);
});

test('R-T35 FX-T19 이의를 한 건씩 판단하면 남은 이의가 있는 동안 OBJECTED이고, 하나라도 기각했으면 ACTIONED로 끝난다. 겹친 판단은 하나만 저장된다', async () => {
  priority = 'SAME_SEAT';
  const c = await objected([1, 1]);
  const [first, second] = [c.accounts[0]!.accountId, c.accounts[1]!.accountId];
  const [a, b] = await Promise.all([decide(investigator(), c.caseId, 1, { objectionDecisions: [accepted(first)] }), decide(investigator(), c.caseId, 1, { objectionDecisions: [accepted(first)] })]);
  expect([a.statusCode, b.statusCode].sort()).toEqual([200, 412]);
  expect(await store.getCase(c.caseId)).toMatchObject({ status: 'OBJECTED', version: 2 });

  const rest = await decide(investigator(), c.caseId, 2, { objectionDecisions: [{ accountId: second, decision: 'REJECTED', reason: '근거가 그대로다' }] });
  expect(rest.statusCode, rest.payload).toBe(200);
  expect(await store.getCase(c.caseId)).toMatchObject({ status: 'ACTIONED', closedAtMs: null });
  expect((await eventsOf(c.caseId)).filter((e) => e.kind === 'OBJECTION_DECIDED')).toHaveLength(2);
  expect(await compensationsOf(c.accounts.flatMap((x) => x.ticketIds))).toEqual([]);
});
