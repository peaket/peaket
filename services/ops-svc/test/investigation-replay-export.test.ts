// F-04-16 조사 원천 리플레이 파일 HTTP 시험(SCR-069, LCH-320).
// 정본: docs/features/forensic-replay.md §2.2·§4.3·§6.7.1·§6.7.8(FX-T21 ④·⑦⑧), docs/security/authz-matrix.md §4.3,
// docs/api/openapi.yaml getOpsFraudCaseReplayExport.
// AppModule 메모리 조립에 조사 모듈을 붙여 사건·원천·시간창·fetch 가드·접속기록을 바깥 경계에서 본다.
// [ASVS v5.0.0-2.1.2] 시간창 한도, [ASVS v5.0.0-3.2.1] 응답 머리, [ASVS v5.0.0-8.2.1] 조사 경로 지정,
// [ASVS v5.0.0-8.2.3] 권한 확인 뒤 원천 읽기, [ASVS v5.0.0-14.2.2] 내려받기 캐시 금지.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  MemoryInvestigationStore,
  REPLAY_WINDOW_MS,
  UnavailableInvestigationReplaySource,
  type FraudAlerts,
  type FraudCaseRecord,
  type FraudClusterMemberRecord,
  type FraudLabels,
  type FraudNotifier,
  type FraudOpsEventSink,
  type InvestigationAccessLog,
  type InvestigationReplayQuery,
  type InvestigationReplayRead,
  type InvestigationReplaySource,
  type SnapshotVerifier,
  type TransferLocks,
} from '../src/modules/investigations/index.js';
import type { SaleScheduleSource } from '../src/modules/readiness/index.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity, quiet } from './support.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-25T00:00:00.000Z');
const SHOW = NOW + 7 * DAY;
const OPENS = NOW + 2 * HOUR;
const SALE_ENDS = SHOW - 24 * HOUR;
const OLD_SHOW = NOW - 40 * DAY;
const OLD_SALE_ENDS = OLD_SHOW - 24 * HOUR;
const EVENT = '0194b240-0000-7000-8000-000000000201';
const EVENT_OLD = '0194b240-0000-7000-8000-000000000202';
const CASE = '0194b240-0000-7000-8000-000000000301';
const CASE_OLD = '0194b240-0000-7000-8000-000000000302';
const ACCOUNT_A = '0194b240-0000-7000-8000-000000000401';
const ACCOUNT_B = '0194b240-0000-7000-8000-000000000402';
const ARROW = new TextEncoder().encode(`ARROW1${'0'.repeat(16)}ARROW1`);

type Req = { statusCode: number; payload: string; rawPayload?: Buffer; headers: Record<string, string | string[] | undefined> };
const json = (r: Req): Record<string, any> => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));
const problemType = (r: Req) => String(json(r).type ?? '').replace(/^.*\//, '');
const header = (r: Req, name: string) => {
  const found = Object.entries(r.headers).find(([k]) => k.toLowerCase() === name);
  return found ? String(found[1]) : undefined;
};
const expectNoStore = (r: Req): void => {
  expect(String(header(r, 'cache-control')).toLowerCase()).toContain('no-store');
};

const scheduleMap = new Map<string, { opensAtMs: number; saleEndsAtMs: number; entryOpensAtMs: number | null; entryClosedAtMs: number | null }>([
  [EVENT, { opensAtMs: OPENS, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: SHOW, entryClosedAtMs: SHOW + 3 * HOUR }],
  // 40일 전 공연: 조사 원천 보존(공연일 + 30일)이 이미 지났다
  [EVENT_OLD, { opensAtMs: OLD_SHOW - 7 * DAY, saleEndsAtMs: OLD_SALE_ENDS, entryOpensAtMs: OLD_SHOW, entryClosedAtMs: OLD_SHOW + 3 * HOUR }],
]);
const schedule: SaleScheduleSource = { get: async (eventId: string) => scheduleMap.get(eventId) };

class FakeLocks implements TransferLocks {
  async set() {
    return { lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] };
  }
  async release() {}
}

class FakeNotifier implements FraudNotifier {
  async holderNotice() {}
}

class FakeLabels implements FraudLabels {
  async apply() {}
}

class FakeAlerts implements FraudAlerts {
  async raise() {}
}

class FakeAccess implements InvestigationAccessLog {
  readonly records: Array<Record<string, unknown>> = [];
  async record(i: Record<string, unknown>) {
    this.records.push(i);
  }
}

class FakeEvents implements FraudOpsEventSink {
  emit() {}
}

class FakeVerifier implements SnapshotVerifier {
  async verify() {
    return { ok: true, mismatchedTables: [] };
  }
}

/** 조사 원천 대역. 실제 ClickHouse `inv`·inv_reader 질의·ArrowStream→IPC는 뒤 묶음 몫이다. */
class FakeReplay implements InvestigationReplaySource {
  readonly calls: InvestigationReplayQuery[] = [];
  expired = false;
  failNext = false;
  rowCount = 12;
  bytes: Uint8Array = ARROW;
  async read(i: InvestigationReplayQuery): Promise<InvestigationReplayRead> {
    this.calls.push(i);
    if (this.failNext) {
      this.failNext = false;
      throw new Error('inv_reader down');
    }
    return this.expired ? { expired: true } : { bytes: this.bytes, rowCount: this.rowCount };
  }
}

const access = new FakeAccess();
const replay = new FakeReplay();
const store = new MemoryInvestigationStore();
const admin = new FakeAdminIdentity();
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });
let svc: Awaited<ReturnType<typeof createService>>;

const memberOf = (accountId: string): FraudClusterMemberRecord => ({
  accountId,
  ticketCount: 1,
  signals: ['LINK_GRAPH'],
  addedBy: 'SYSTEM',
  removedAtMs: null,
  appealResult: 'NOT_REQUESTED',
  appealDueAtMs: null,
  lockExpiresAtMs: null,
});

const caseOf = (o: Partial<FraudCaseRecord> = {}): FraudCaseRecord => ({
  caseId: CASE,
  eventId: EVENT,
  clusterId: randomUUID(),
  status: 'INVESTIGATING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: randomUUID(),
  cancelDeadlineAtMs: SHOW - 26 * HOUR,
  appealDueAtMs: null,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: NOW - HOUR,
  closedAtMs: null,
  members: [memberOf(ACCOUNT_A), memberOf(ACCOUNT_B)],
  events: [{ seq: 1, kind: 'CREATED', actorId: randomUUID(), note: null, detail: null, occurredAtMs: NOW - HOUR }],
  ...o,
});

/** 조사관 지정을 붙인 계정 하나. 매번 새 계정이라 시험끼리 섞이지 않는다 */
const investigator = (
  designations: Array<'FRAUD_INVESTIGATOR' | 'PSEUDONYM_HANDLER'> = ['FRAUD_INVESTIGATOR'],
  role: 'commander' | 'cs_lead' = 'cs_lead',
) => {
  const who = identity.ops(role);
  admin.seed({ adminAccountId: who['x-user-id']!, role, designations });
  return who;
};

const CONSOLE = 'https://console.peaket.example';
const fetchHeaders = { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' };
const get = (who: Record<string, string>, caseId: string, o: { q?: string; fetch?: Record<string, string> } = {}): Promise<Req> =>
  svc.http.inject({
    method: 'GET',
    url: `/v1/ops/fraud-cases/${caseId}/replay-export${o.q ? `?${o.q}` : ''}`,
    headers: { ...who, ...(o.fetch ?? fetchHeaders) },
  }) as unknown as Promise<Req>;

beforeAll(async () => {
  await store.putCase(caseOf());
  await store.putCase(caseOf({ caseId: CASE_OLD, eventId: EVENT_OLD }));
  svc = await createService({
    name: 'ops-svc-investigation-replay',
    module: AppModule.register({
      memory: true,
      adminAccounts: { identity: admin },
      investigations: {
        store,
        schedule,
        locks: new FakeLocks(),
        notifier: new FakeNotifier(),
        labels: new FakeLabels(),
        alerts: new FakeAlerts(),
        access,
        events: new FakeEvents(),
        verifier: new FakeVerifier(),
        replay,
        now: () => clock.now(),
        consoleOrigin: CONSOLE,
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
});

beforeEach(() => {
  clock.advance(NOW - clock.now());
  access.records.length = 0;
  replay.calls.length = 0;
  replay.expired = false;
  replay.failNext = false;
  replay.rowCount = 12;
  replay.bytes = ARROW;
});

describe('F-04-16 조사 원천 리플레이 파일 HTTP', () => {
  test('FX-T21 ⑦ [ASVS v5.0.0-3.2.1] [ASVS v5.0.0-14.2.2] 성공은 Arrow 미디어 형식·no-store·Content-Disposition 없음이고 내려받기가 접속기록에 남는다', async () => {
    const who = investigator();
    const r = await get(who, CASE);
    expect(r.statusCode, r.payload).toBe(200);
    expect(String(header(r, 'content-type')).toLowerCase()).toContain('application/vnd.apache.arrow.file');
    expectNoStore(r);
    expect(header(r, 'content-disposition')).toBeUndefined();
    expect(Buffer.from(r.rawPayload ?? [])).toEqual(Buffer.from(ARROW));

    const row = access.records.at(-1)!;
    expect(row).toMatchObject({
      accountId: who['x-user-id'],
      role: 'cs_lead',
      action: 'REPLAY_EXPORT',
      eventId: EVENT,
      caseId: CASE,
      rows: 12,
      outcome: 'ALLOWED',
    });
    expect(access.records.filter((x) => x.action === 'REPLAY_EXPORT' && x.outcome === 'ALLOWED')).toHaveLength(1);
  });

  test('FX-T21 ⑧ C-T63 ⑥ [ASVS v5.0.0-3.2.1] 주소창(navigate)·교차 출처·머리 없는 요청은 403이고 원천을 읽지 않는다', async () => {
    const who = investigator();
    const denied: Array<Record<string, string>> = [
      { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-origin' },
      // 콘솔 출처를 정해 두어도 다른 하위 도메인·Origin 없음·글자가 다른 출처·주소창은 막는다(ADR-0544)
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site', origin: 'https://www.peaket.example' },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site', origin: `${CONSOLE}.evil.test` },
      { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'cross-site', origin: CONSOLE },
      { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-site', origin: CONSOLE },
      { 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-site', origin: CONSOLE },
      {},
    ];
    for (const fetch of denied) {
      const r = await get(who, CASE, { fetch });
      expect(r.statusCode, `${JSON.stringify(fetch)} ${r.payload}`).toBe(403);
      expect(problemType(r), r.payload).toBe('investigator-required');
      expectNoStore(r);
    }
    expect(replay.calls).toHaveLength(0);
    expect(access.records.filter((x) => x.action === 'REPLAY_EXPORT' && x.outcome === 'DENIED')).toHaveLength(denied.length);
  });

  test('FX-T21 ⑧ [ASVS v5.0.0-3.5.3] 운영처럼 화면과 API의 호스트가 달라도 정해 둔 콘솔 출처의 fetch는 200이다(ADR-0544)', async () => {
    const r = await get(investigator(), CASE, { fetch: { 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-site', origin: CONSOLE } });
    expect(r.statusCode, r.payload).toBe(200);
    expectNoStore(r);
    expect(replay.calls).toHaveLength(1);
  });

  test('FX-T21 ⑨ 없는 사건은 404이고 보존이 지난 회차·만료를 알린 원천은 410 investigation-source-expired다', async () => {
    const who = investigator();
    const missing = await get(who, randomUUID());
    expect(missing.statusCode, missing.payload).toBe(404);
    expect(problemType(missing), missing.payload).toBe('not-found');
    expect(replay.calls).toHaveLength(0);

    const old = await get(who, CASE_OLD);
    expect(old.statusCode, old.payload).toBe(410);
    expect(problemType(old), old.payload).toBe('investigation-source-expired');
    expect(replay.calls, '보존이 지난 회차는 원천을 읽지 않는다').toHaveLength(0);

    replay.expired = true;
    const expired = await get(who, CASE);
    expect(expired.statusCode, expired.payload).toBe(410);
    expect(problemType(expired), expired.payload).toBe('investigation-source-expired');
    expect(replay.calls).toHaveLength(1);

    // 원천이 조립되지 않은 기본 대역도 같은 410을 낸다(계약의 investigation-source-expired).
    await expect(
      new UnavailableInvestigationReplaySource().read({
        caseId: CASE,
        eventId: EVENT,
        opensAtMs: OPENS,
        fromMs: -600_000,
        toMs: 1_200_000,
        memberAccountIds: [ACCOUNT_A],
      }),
    ).resolves.toEqual({ expired: true });
  });

  test('FX-T21 ⑩ [ASVS v5.0.0-2.1.2] 시간창이 30분을 넘거나 하나만 있거나 끝이 시작보다 이르면 422이고 원천을 읽지 않는다', async () => {
    const who = investigator();
    const badWindows = [
      `fromMs=0&toMs=${REPLAY_WINDOW_MS + 1}`,
      'fromMs=0',
      'toMs=1000',
      'fromMs=5000&toMs=5000',
      'fromMs=5000&toMs=4000',
    ];
    for (const q of badWindows) {
      const r = await get(who, CASE, { q });
      expect(r.statusCode, `${q} ${r.payload}`).toBe(422);
      expect(problemType(r), r.payload).toBe('about:blank');
    }
    expect(replay.calls).toHaveLength(0);
  });

  test('FX-T21 ⑪ [ASVS v5.0.0-2.1.3] 시간창을 안 보내면 판매 시작 10분 전부터 20분 뒤까지이고, 보낸 창은 그대로 넘긴다', async () => {
    const who = investigator();
    expect((await get(who, CASE)).statusCode).toBe(200);
    expect(replay.calls).toHaveLength(1);
    expect(replay.calls[0]).toEqual({
      caseId: CASE,
      eventId: EVENT,
      opensAtMs: OPENS,
      fromMs: -10 * 60_000,
      toMs: 20 * 60_000,
      memberAccountIds: [ACCOUNT_A, ACCOUNT_B],
    });

    const explicit = await get(who, CASE, { q: 'fromMs=-90000&toMs=60000' });
    expect(explicit.statusCode, explicit.payload).toBe(200);
    expect(replay.calls[1]).toMatchObject({ opensAtMs: OPENS, fromMs: -90_000, toMs: 60_000 });

    // 30분 [가정] 정확히는 받는다.
    const edge = await get(who, CASE, { q: `fromMs=0&toMs=${REPLAY_WINDOW_MS}` });
    expect(edge.statusCode, edge.payload).toBe(200);
    expect(replay.calls[2]).toMatchObject({ fromMs: 0, toMs: REPLAY_WINDOW_MS });
  });

  test('FX-T16 ⑩ [ASVS v5.0.0-8.2.1] operator·지정 없는 commander·가명정보 취급자 겸 지정은 403이고 지정된 commander·cs_lead는 200이다', async () => {
    const operator = identity.ops('operator');
    const byRole = await get(operator, CASE);
    expect(byRole.statusCode, byRole.payload).toBe(403);

    for (const role of ['commander', 'cs_lead'] as const) {
      const who = identity.ops(role);
      admin.seed({ adminAccountId: who['x-user-id']!, role, designations: [] });
      const r = await get(who, CASE);
      expect(r.statusCode, r.payload).toBe(403);
      expect(problemType(r), r.payload).toBe('investigator-required');
    }

    const both = investigator(['FRAUD_INVESTIGATOR', 'PSEUDONYM_HANDLER'], 'commander');
    const mixed = await get(both, CASE);
    expect(mixed.statusCode, mixed.payload).toBe(403);
    expect(problemType(mixed)).toBe('investigator-required');

    expect((await get(investigator(['FRAUD_INVESTIGATOR'], 'commander'), CASE)).statusCode).toBe(200);
    expect((await get(investigator(['FRAUD_INVESTIGATOR'], 'cs_lead'), CASE)).statusCode).toBe(200);
    const denied = access.records.filter((x) => x.outcome === 'DENIED');
    expect(denied.length).toBeGreaterThanOrEqual(3);
  });

  test('FX-T21 ⑫ [ASVS v5.0.0-8.2.3] 원천이 실패하거나 Arrow 봉투가 아니면 503이고 성공 접속기록을 남기지 않는다', async () => {
    const who = investigator();
    replay.failNext = true;
    const down = await get(who, CASE);
    expect(down.statusCode, down.payload).toBe(503);
    expect(problemType(down), down.payload).toBe('dependency-unavailable');

    replay.bytes = new TextEncoder().encode('NOPE');
    const invalid = await get(who, CASE);
    expect(invalid.statusCode, invalid.payload).toBe(503);
    expect(problemType(invalid), invalid.payload).toBe('dependency-unavailable');
    expect(access.records.filter((x) => x.action === 'REPLAY_EXPORT' && x.outcome === 'ALLOWED')).toHaveLength(0);
  });
});
