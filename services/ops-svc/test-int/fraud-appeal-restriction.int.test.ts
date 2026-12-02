// F-06-4 사유 FRAUD 예매 제한 소명의 실제 PostgreSQL 통합 시험(R-T32 ⑥, GAT-310).
// ops 0037 booking_restriction 행을 읽어 제한 ID → 사건·계정(caseOfRestriction)을 확인하고,
// 사건 소명(APPEAL_RECEIVED)을 실제 트랜잭션으로 남기며, core support가 받을 사건 ID·조사관(assigneeId)을 응답에 싣는지 본다.
// 정본: docs/features/transfer-refund.md §7.1, docs/api/openapi.yaml POST /v1/appeals, ADR-0171·0173.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import {
  DrizzleFraudRestrictions,
  DrizzleInvestigationStore,
  FraudActions,
  MemoryFraudApprovalStore,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
} from '../src/modules/investigations/index.js';
import { WeekendHolidayCalendar } from '../src/modules/cases/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-02T00:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 86_400_000;
const CASE = '0194b230-0000-7000-8000-000000000001';
const EVENT = '0194b230-0000-7000-8000-000000000002';
const A1 = '0194b230-0000-7000-8000-000000000011';
const B1 = '0194b230-0000-7000-8000-000000000012';
const INVESTIGATOR = '0194b230-0000-7000-8000-000000000021';
const iso = (ms: number) => new Date(ms).toISOString();

const memberOf = (accountId: string, o: Record<string, unknown> = {}): FraudClusterMemberRecord =>
  ({
    accountId,
    ticketCount: 1,
    signals: ['LINK_GRAPH'],
    addedBy: 'SYSTEM',
    removedAtMs: null,
    appealResult: 'NOT_REQUESTED',
    appealDueAtMs: null,
    lockExpiresAtMs: null,
    objectionResult: 'NONE',
    ...o,
  }) as FraudClusterMemberRecord;

const caseOf = (o: Partial<FraudCaseRecord> = {}): FraudCaseRecord =>
  ({
    caseId: CASE,
    eventId: EVENT,
    clusterId: randomUUID(),
    status: 'APPEAL_PENDING',
    reasonCategory: 'MACRO_BOT',
    assigneeId: INVESTIGATOR,
    cancelDeadlineAtMs: NOW + 10 * DAY,
    appealDueAtMs: NOW + DAY,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: NOW - DAY,
    closedAtMs: null,
    members: [memberOf(A1)],
    events: [{ seq: 1, kind: 'CREATED', actorId: INVESTIGATOR, note: null, detail: null, occurredAtMs: NOW - DAY }],
    ...o,
  }) as FraudCaseRecord;

let container: PostgresContainer | undefined;
let database: Database;
let raw: pg.Client;
let store: DrizzleInvestigationStore;
let rows: DrizzleFraudRestrictions;
let actions: FraudActions;

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-appeal-${process.pid}` });
  await migrateOps(container.url);
  database = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-appeal-int', max: 4 });
  raw = new pg.Client({ connectionString: container.url });
  await raw.connect();
  store = new DrizzleInvestigationStore(database);
  rows = new DrizzleFraudRestrictions(database);
  actions = new FraudActions({
    store,
    approvals: new MemoryFraudApprovalStore(store),
    schedule: { get: async () => undefined },
    restrictionRows: rows,
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    labels: { apply: async () => undefined },
    notifier: {
      holderNotice: async () => undefined,
      actionNotice: async () => undefined,
      holderResult: async () => undefined,
      objectionDecided: async () => undefined,
      restrictionLifted: async () => undefined,
      transferLockReleased: async () => undefined,
      deadlineNotice: async () => undefined,
    },
    calendar: new WeekendHolidayCalendar(),
    now: () => NOW,
  });
});

afterAll(async () => {
  await raw?.end().catch(() => undefined);
  await database?.close();
  container?.stop();
});

describe('R-T32 ⑥ 예매 제한 소명 PostgreSQL', () => {
  test('R-T32 ⑥ 제한 ID로 낸 소명은 그 제한의 사건·계정에 이어지고 사건 ID·조사관을 돌려준다', async () => {
    await store.putCase(caseOf());
    const restrictionId = randomUUID();
    await rows.restrict({ accountId: A1, caseId: CASE, restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: INVESTIGATOR });

    const out = await actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: A1, submittedAt: iso(NOW) });
    expect(out).toEqual({ result: 'SUBMITTED', caseId: CASE, assigneeId: INVESTIGATOR });

    const events = await raw.query("select kind, detail->>'accountId' as account_id from fraud_case_event where case_id = $1 order by seq", [CASE]);
    expect(events.rows.at(-1)).toEqual({ kind: 'APPEAL_RECEIVED', account_id: A1 });
    const c = await store.getCase(CASE);
    expect(c!.members[0]).toMatchObject({ appealResult: 'SUBMITTED' });
    expect(c!.version).toBe(2);
  });

  test('R-T32 ⑥ 다른 계정의 제한 ID는 없는 것과 같은 404이고 사건 기록이 늘지 않는다', async () => {
    const caseId = randomUUID();
    await store.putCase(caseOf({ caseId }));
    const restrictionId = randomUUID();
    await rows.restrict({ accountId: A1, caseId, restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: INVESTIGATOR });

    await expect(actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: B1, submittedAt: iso(NOW) })).rejects.toMatchObject({ status: 404, type: 'not-found' });
    await expect(actions.receiveRestrictionAppeal(randomUUID(), { appealId: randomUUID(), accountId: A1, submittedAt: iso(NOW) })).rejects.toMatchObject({ status: 404, type: 'not-found' });
    expect((await raw.query('select count(*)::text as n from fraud_case_event where case_id = $1', [caseId])).rows[0]!.n).toBe('1');
  });

  test('R-T32 ① 같은 계정의 두 번째 소명은 409이고 사건 기록은 한 줄만 늘어난다', async () => {
    const caseId = randomUUID();
    await store.putCase(caseOf({ caseId }));
    const restrictionId = randomUUID();
    await rows.restrict({ accountId: A1, caseId, restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: INVESTIGATOR });

    expect(await actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: A1, submittedAt: iso(NOW) })).toMatchObject({ result: 'SUBMITTED', caseId });
    await expect(actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: A1, submittedAt: iso(NOW) })).rejects.toMatchObject({ status: 409, type: 'fraud-case-state' });
    expect((await raw.query('select count(*)::text as n from fraud_case_event where case_id = $1', [caseId])).rows[0]!.n).toBe('2');
  });

  test('R-T32 ③ 기한이 지난 소명은 EXPIRED로 닫고 사건 ID·조사관을 돌려준다', async () => {
    const late = randomUUID();
    await store.putCase(caseOf({ caseId: late, status: 'APPEAL_PENDING', appealDueAtMs: NOW - HOUR, members: [memberOf(A1, { appealDueAtMs: NOW - HOUR })] }));
    const restrictionId = randomUUID();
    await rows.restrict({ accountId: A1, caseId: late, restrictionId, version: 1, untilMs: NOW + 30 * DAY, actedBy: INVESTIGATOR });

    expect(await actions.receiveRestrictionAppeal(restrictionId, { appealId: randomUUID(), accountId: A1, submittedAt: iso(NOW) })).toEqual({ result: 'EXPIRED', caseId: late, assigneeId: INVESTIGATOR });
    expect((await store.getCase(late))!.members[0]).toMatchObject({ appealResult: 'EXPIRED' });
  });
});
