// 현장 확인 건을 남용 표시로 넘기기 통합 시험(GAT-310, R-T56 ②~⑧, ADR-0532 결정 2~6).
// 진짜: PostgreSQL 18 위 ops-svc AppModule DB 조립(건·승인 업무·감사·제한 행), 실제 Fastify 경로, ops gRPC 클라이언트 → ticket-svc 원본 처리기(실제 gRPC 서버).
// 대역: ticket-svc 저장소(MemoryScannerGateStore, 포트 짝), queue·purchase 제한 사본 받는 곳(포트 구현, 다른 서비스 경계), 관리 세션(FakeIdentity).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, ProblemError, startGrpcServer, type Database, type StartedGrpcServer } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { GrpcGateFlagReviews, parseHolidayCalendar } from '../src/modules/cases/index.js';
import { DrizzleInvestigationStore, type InvestigationsModuleDeps } from '../src/modules/investigations/index.js';
import type { ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { FakeAdminIdentity } from '../test/admin-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
// ticket-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { gateFlagReviewHandlers, MemoryScannerGateStore, ticketGateFlagReviewPackage } from '../../ticket-svc/src/modules/scanner/index.js';

const TOKEN = 'gat310-internal-token';
const DAY = 86_400_000;
/** 수 2026-12-23 10:00 KST. 3영업일 뒤는 화 12-29(금 12-25 공휴일을 뺀다), 1영업일 뒤는 목 12-24 */
const NOW = Date.parse('2026-12-23T10:00:00+09:00');
const DUE_3BD = '2026-12-29T01:00:00.000Z';
const DUE_1BD = '2026-12-24T01:00:00.000Z';
type Role = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead';
type Json = Record<string, any>;

let container: PostgresContainer | undefined;
let db: Database;
let ticketServer: StartedGrpcServer;
let gate: MemoryScannerGateStore;
let reviews: GrpcGateFlagReviews;
let svc: Awaited<ReturnType<typeof createService>>;
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });
const reauthAccounts = new Map<string, string>();

const startTicket = async (port = 0) => {
  ticketServer = await startGrpcServer({
    host: '127.0.0.1',
    port,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: ticketGateFlagReviewPackage().GateFlagReviewService.service, handlers: gateFlagReviewHandlers({ store: { flagReview: (id) => gate.flagReview(id), recordOverrideReview: (i) => gate.recordOverrideReview(i) }, clock }, () => {}, { internalToken: TOKEN }) }],
  });
};

/** AppModule DB 조립 하나. 대조 자료의 주소를 바꿔 끊긴 ticket-svc를 만든다 */
const boot = (gateFlagReviews: GrpcGateFlagReviews) => {
  const reauth: ApprovalReauthVerifier = {
    verify: async (token, o) => {
      if (token !== 'approval-token' || o.act !== 'APPROVAL') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
      return { accountId: reauthAccounts.get(o.sessionId) ?? '', factors: ['password', 'totp'] };
    },
  };
  const copies = { set: async () => undefined };
  const calendar = parseHolidayCalendar(JSON.stringify(['2026-12-25']));
  const investigations = {
    store: new DrizzleInvestigationStore(db),
    schedule: { get: async () => undefined },
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    notifier: { holderNotice: async () => undefined },
    labels: { apply: async () => undefined },
    alerts: { raise: async () => undefined },
    access: { record: async () => undefined },
    events: { emit: () => undefined },
    verifier: { verify: async () => ({ ok: true, mismatchedTables: [] }) },
    now: () => clock.now(),
    fraudRestrictions: { identity: copies, queue: copies, purchase: copies, activeForCase: async () => [] },
    calendar,
  };
  const deps: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = investigations;
  return createService({
    name: 'ops-svc-gat310-it',
    module: AppModule.register({ database: db, nowMs: NOW, background: false, calendar, adminAccounts: { identity: new FakeAdminIdentity() }, approvals: { reauth }, investigations: deps, gateFlagReviews, overrideReviews: gateFlagReviews }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
};

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-gat310-${process.pid}` });
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-gat310-it', max: 12 });
  gate = new MemoryScannerGateStore();
  await startTicket();
  reviews = new GrpcGateFlagReviews({ address: `127.0.0.1:${ticketServer.port}`, internalToken: TOKEN });
  svc = await boot(reviews);
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await ticketServer?.close();
  await db?.close();
  container?.stop();
});

beforeEach(() => clock.advance(NOW - clock.now()));

const as = (role: Role) => {
  const h = identity.ops(role);
  reauthAccounts.set(h['x-session-id']!, h['x-user-id']!);
  return h;
};
const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, headers: Record<string, string>, body?: unknown, on = svc) => {
  const r = await on.http.inject({ method, url, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { status: r.statusCode, etag: r.headers.etag, body: (r.payload ? JSON.parse(r.payload) : {}) as Json };
};
const rows = async (q: string, params: unknown[]): Promise<Json[]> => (await db.pool.query(q, params)).rows as Json[];

/** 현장 책임자가 '부정 의심'으로 적은 표시 하나와 ticket-svc가 연 CS 건 */
async function flaggedCase(o: { accountId?: string; category?: string } = {}): Promise<{ caseId: string; flagId: string; accountId: string }> {
  const accountId = o.accountId ?? randomUUID();
  const [flagId, ticketId, eventId] = [randomUUID(), randomUUID(), randomUUID()];
  gate.seedTicket({ ticketId, eventId, accountId, seatId: 'seat', seatLabel: 'R구역 7번', gateZone: '동문', status: 'ACTIVE' });
  gate.flags.set(flagId, { flagId, eventId, ticketId, kind: 'DUPLICATE', awareness: 'CONCURRENT', status: 'SUSPECT', resolvedAt: new Date(NOW).toISOString(), note: '두 사람', createdAt: new Date(NOW - 60_000).toISOString() });
  const r = await call('POST', '/internal/v1/cs-cases', {}, { eventKey: randomUUID(), kind: 'FLAGGED', sourceId: flagId, category: o.category ?? 'SUSPECT', createdAt: new Date(NOW).toISOString(), dueBaseAt: new Date(NOW).toISOString() });
  expect([r.status, r.body.accepted]).toEqual([202, true]);
  return { caseId: r.body.caseId, flagId, accountId };
}
const handOver = (caseId: string, h: Record<string, string>, o: { ifMatch?: string; reason?: string; on?: typeof svc } = {}) =>
  call('POST', `/v1/ops/cases/${caseId}/abuse-flag-handover`, { ...h, 'if-match': o.ifMatch ?? '"1"' }, { reason: o.reason ?? '같은 QR을 두 사람이 냄' }, o.on);
const abuseCases = (accountId: string) => rows("select id, status, category, result_note, result_due_at from cs_case where kind = 'ABUSE_FLAG' and target_ref = $1 order by created_at, id", [accountId]);
const approvalsOf = (caseId: string) => rows("select id, status, requested_by, requester_role, reason_text from approval_request where kind = 'BOOKING_RESTRICTION' and target_ref = $1", [caseId]);
const restrictions = (accountId: string) => rows('select status, reason_code, confirmed_by from booking_restriction where account_id = $1', [accountId]);
const audits = (caseId: string) => rows("select seq from audit_chain where record_type = 'CS_CASE_UPDATED' and record_id = $1", [caseId]);
const decide = (approvalId: string, h: Record<string, string>, what: 'approvals' | 'rejections') =>
  call('POST', `/v1/ops/approval-requests/${approvalId}/${what}`, { ...h, 'x-reauth-token': 'approval-token' }, { reason: '대조 확인' });

describe('R-T56 현장 확인 건을 남용 표시로 넘기기(실제 PostgreSQL)', () => {
  test('R-T56 ② 상세는 ticket-svc의 대조 자료를 싣고, 끊기면 건은 열리되 UNAVAILABLE이며 넘기기는 503이고 아무것도 바뀌지 않는다', async () => {
    const { caseId, accountId } = await flaggedCase();
    const agent = as('cs_agent');
    const d = await call('GET', `/v1/ops/cases/${caseId}`, agent);
    expect(d.body).toMatchObject({
      status: 'OPEN',
      resultDueAt: DUE_3BD,
      abuseHandover: null,
      entryReview: { state: 'AVAILABLE', flagKind: 'DUPLICATE', flagStatus: 'SUSPECT', note: '두 사람', seatLabel: 'R구역 7번', gateZone: '동문', accountId, scans: [], keys: [], transfers: [] },
    });

    const offline = await boot(new GrpcGateFlagReviews({ address: '127.0.0.1:1', internalToken: TOKEN }));
    try {
      const cut = await call('GET', `/v1/ops/cases/${caseId}`, agent, undefined, offline);
      expect([cut.status, cut.body.entryReview]).toEqual([200, { state: 'UNAVAILABLE' }]);
      const r = await handOver(caseId, agent, { on: offline });
      expect([r.status, r.body.type]).toEqual([503, expect.stringMatching(/dependency-unavailable$/)]);
    } finally {
      await offline.close();
    }
    expect(await abuseCases(accountId)).toEqual([]);
    expect(await rows('select status, version from cs_case where id = $1', [caseId])).toEqual([{ status: 'OPEN', version: '1' }]);
  });

  test('R-T56 ③ cs_agent가 넘기면 건이 해결되고 남용 표시 건·확인 대기 승인 업무·감사가 하나씩 생기며 예매 제한은 없다', async () => {
    const { caseId, accountId } = await flaggedCase();
    const agent = as('cs_agent');
    const r = await handOver(caseId, agent);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.etag).toBe('"2"');
    expect(r.body.case).toMatchObject({ caseId, status: 'RESOLVED', assignee: agent['x-user-id'], resultNote: '남용 표시로 넘김: 같은 QR을 두 사람이 냄' });
    const [abuse, ...others] = await abuseCases(accountId);
    expect(others).toEqual([]);
    expect(abuse).toEqual({ id: r.body.abuseFlag.caseId, status: 'OPEN', category: 'ENTRY_SUSPECT', result_note: null, result_due_at: new Date(DUE_1BD) });
    expect(await approvalsOf(abuse!.id)).toEqual([
      { id: expect.any(String), status: 'PENDING_APPROVAL', requested_by: agent['x-user-id'], requester_role: 'cs_agent', reason_text: '현장 확인 건에서 넘김: 같은 QR을 두 사람이 냄' },
    ]);
    // 감사 체인은 해시만 저장한다. 기록의 내용은 test/abuse-handover.test.ts가 본다
    expect(await audits(caseId)).toHaveLength(1);
    expect(await restrictions(accountId)).toEqual([]);

    // 양쪽 상세가 서로를 가리킨다
    expect((await call('GET', `/v1/ops/cases/${caseId}`, agent)).body.abuseHandover).toEqual({ caseId: abuse!.id, status: 'OPEN' });
    expect((await call('GET', `/v1/ops/cases/${abuse!.id}`, agent)).body.handedOverFrom).toEqual([
      { caseId, category: 'SUSPECT', resultNote: '남용 표시로 넘김: 같은 QR을 두 사람이 냄', resolvedAt: new Date(NOW).toISOString() },
    ]);
  });

  test('R-T56 ④ operator·commander·viewer는 403이고 바뀐 것이 없다', async () => {
    const { caseId, accountId } = await flaggedCase();
    for (const role of ['operator', 'commander', 'viewer'] as const) expect((await handOver(caseId, as(role))).status, role).toBe(403);
    expect(await abuseCases(accountId)).toEqual([]);
    expect(await audits(caseId)).toEqual([]);
  });

  test('R-T56 ③ 사유가 비면 400, 판이 다르면 412, 현장 확인 건이 아니거나 계정을 모르면 409, 넘기지 않고 닫은 건은 409다', async () => {
    const { caseId, accountId } = await flaggedCase();
    const agent = as('cs_agent');
    expect((await handOver(caseId, agent, { reason: '   ' })).status).toBe(400);
    expect((await handOver(caseId, agent, { reason: '가'.repeat(1_001) })).status).toBe(400);
    expect((await handOver(caseId, agent, { ifMatch: '"7"' })).status).toBe(412);
    const other = await flaggedCase({ category: 'ENTRY_AFTER_CANCEL' });
    const wrong = await handOver(other.caseId, agent);
    expect([wrong.status, wrong.body.type]).toEqual([409, expect.stringMatching(/case-action-not-applicable$/)]);
    const unknown = await flaggedCase();
    gate.tickets.delete(gate.flags.get(unknown.flagId)!.ticketId);
    const noAccount = await handOver(unknown.caseId, agent);
    expect([noAccount.status, noAccount.body.type]).toEqual([409, expect.stringMatching(/case-action-not-applicable$/)]);
    const closed = await svc.http.inject({ method: 'PATCH', url: `/v1/ops/cases/${caseId}`, headers: { ...agent, 'content-type': 'application/json', 'if-match': '"1"' }, payload: JSON.stringify({ status: 'RESOLVED', resultNote: '확인 불가' }) });
    expect(closed.statusCode).toBe(200);
    const late = await handOver(caseId, agent, { ifMatch: '"2"' });
    expect([late.status, late.body.type]).toEqual([409, expect.stringMatching(/case-already-resolved$/)]);
    expect(await abuseCases(accountId)).toEqual([]);
  });

  test('R-T56 ⑤ 같은 건을 두 번 넘기면 같은 답이고 남용 표시·승인 업무·감사는 하나다', async () => {
    const { caseId, accountId } = await flaggedCase();
    const first = await handOver(caseId, as('cs_agent'));
    const again = await handOver(caseId, as('cs_lead'), { reason: '다른 사유' });
    expect([again.status, again.etag, again.body]).toEqual([200, first.etag, first.body]);
    expect(await abuseCases(accountId)).toHaveLength(1);
    expect(await approvalsOf(first.body.abuseFlag.caseId)).toHaveLength(1);
    expect(await audits(caseId)).toHaveLength(1);
  });

  test('R-T56 ⑥ 여덟 요청이 함께 넘겨도 모두 같은 남용 표시를 답하고, 같은 계정의 다른 건을 함께 넘겨도 열린 표시는 하나다', async () => {
    const one = await flaggedCase();
    const results = await Promise.all(Array.from({ length: 8 }, () => handOver(one.caseId, as('cs_agent'))));
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(new Set(results.map((r) => r.body.abuseFlag.caseId)).size).toBe(1);
    expect(await abuseCases(one.accountId)).toHaveLength(1);
    expect(await approvalsOf(results[0]!.body.abuseFlag.caseId)).toHaveLength(1);
    expect(await audits(one.caseId)).toHaveLength(1);

    const accountId = randomUUID();
    const many = await Promise.all(Array.from({ length: 5 }, () => flaggedCase({ accountId })));
    const joined = await Promise.all(many.map((c) => handOver(c.caseId, as('cs_agent'))));
    expect(joined.map((r) => r.status)).toEqual(Array(5).fill(200));
    const open = await abuseCases(accountId);
    expect(open).toHaveLength(1);
    expect(await approvalsOf(open[0]!.id)).toHaveLength(1);
    expect((await call('GET', `/v1/ops/cases/${open[0]!.id}`, as('cs_lead'))).body.handedOverFrom.map((f: Json) => f.caseId).sort()).toEqual(many.map((c) => c.caseId).sort());
  });

  test('R-T56 ⑦ 넘긴 cs_lead는 스스로 승인·반려하지 못하고(403), 다른 cs_lead가 승인해야 제한이 걸리고 남용 표시 건이 닫힌다', async () => {
    const { caseId, accountId } = await flaggedCase();
    const requester = as('cs_lead');
    const { body } = await handOver(caseId, requester);
    const [approval] = await approvalsOf(body.abuseFlag.caseId);
    expect((await call('GET', `/v1/ops/approval-requests/${approval!.id}`, requester)).body).toMatchObject({ canApprove: false, requestedBy: { adminAccountId: requester['x-user-id'], role: 'cs_lead' } });
    for (const what of ['approvals', 'rejections'] as const) {
      const r = await decide(approval!.id, requester, what);
      expect([r.status, r.body.type], what).toEqual([403, expect.stringMatching(/approval-self-not-allowed$/)]);
    }
    expect(await restrictions(accountId)).toEqual([]);

    const other = as('cs_lead');
    const done = await decide(approval!.id, other, 'approvals');
    expect([done.status, done.body.status], JSON.stringify(done.body)).toEqual([200, 'DONE']);
    expect(await restrictions(accountId)).toEqual([{ status: 'ACTIVE', reason_code: 'ABUSE', confirmed_by: other['x-user-id'] }]);
    expect((await abuseCases(accountId)).map((c) => c.status)).toEqual(['RESOLVED']);
  });

  test('R-T56 ⑧ 열린 시스템 표시에는 잇고, 확인 기한이 지난 표시는 닫고 새로 열며, 이미 제한 중이면 승인 업무 없이 닫는다', async () => {
    const accountId = randomUUID();
    const system = await call('POST', '/internal/v1/cs-cases', {}, { eventKey: randomUUID(), kind: 'ABUSE_FLAG', sourceId: accountId, category: 'CANCEL_COUNT', createdAt: new Date(NOW).toISOString() });
    const joined = await handOver((await flaggedCase({ accountId })).caseId, as('cs_agent'));
    expect(joined.body.abuseFlag).toEqual({ caseId: system.body.caseId, status: 'OPEN' });
    expect(await approvalsOf(system.body.caseId)).toMatchObject([{ requester_role: 'system' }]);

    // 승인 업무 만료(5영업일) 뒤
    clock.advance(10 * DAY);
    const renewed = await handOver((await flaggedCase({ accountId })).caseId, as('cs_agent'));
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(200);
    expect((await abuseCases(accountId)).map((c) => [c.id, c.status])).toEqual([
      [system.body.caseId, 'RESOLVED'],
      [renewed.body.abuseFlag.caseId, 'OPEN'],
    ]);
    const [approval] = await approvalsOf(renewed.body.abuseFlag.caseId);
    expect((await decide(approval!.id, as('cs_lead'), 'approvals')).body.status).toBe('DONE');

    const restricted = await handOver((await flaggedCase({ accountId })).caseId, as('cs_agent'));
    expect([restricted.status, restricted.body.abuseFlag.status]).toEqual([200, 'RESOLVED']);
    expect(await approvalsOf(restricted.body.abuseFlag.caseId)).toEqual([]);
    expect(await restrictions(accountId)).toHaveLength(1);
  });
});

describe('O-T34 예외 통과의 사후 검토(실제 PostgreSQL과 실제 gRPC)', () => {
  const passed = async () => {
    const [ticketId, eventId, scanId, lead] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    gate.seedTicket({ ticketId, eventId, accountId: randomUUID(), seatId: 'seat', seatLabel: 'R구역 7번', gateZone: '동문', status: 'ACTIVE' });
    const session = randomUUID();
    const r = await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId: session, staffAccountId: lead, scans: [{ id: scanId, eventId, ticketId, scannerSessionId: session, direction: 'IN', method: 'OVERRIDE', result: 'PASS', reason: 'OVERRIDE_CAMERA', overrideNote: '렌즈 깨짐', gateZone: '동문', scannedAtDevice: new Date(NOW - 60_000).toISOString(), knownSeq: 0, deviceSeq: 1 }], nowMs: NOW - 60_000 });
    const flag = r.flags.find((f) => f.kind === 'OVERRIDE_REVIEW')!;
    const at = new Date(NOW).toISOString();
    const opened = await call('POST', '/internal/v1/cs-cases', {}, { eventKey: randomUUID(), kind: 'FLAGGED', sourceId: flag.flagId, category: 'OVERRIDE_REVIEW', createdAt: at, dueBaseAt: at });
    return { caseId: opened.body.caseId as string, flagId: flag.flagId, lead };
  };
  const review = (caseId: string, body: Json, h = as('cs_agent'), on = svc) => call('PATCH', `/v1/ops/cases/${caseId}`, { ...h, 'if-match': '"1"' }, { status: 'RESOLVED', resultNote: '사진으로 확인', ...body }, on);

  test('O-T34 ⑨ 상세에 사유·메모·책임자 차례가 보이고, 부적정으로 끝내면 ticket-svc 표시와 건·감사에 함께 남는다', async () => {
    const { caseId, flagId, lead } = await passed();
    const detail = await call('GET', `/v1/ops/cases/${caseId}`, as('cs_agent'));
    expect(detail.body.resultDueAt).toBe(DUE_3BD);
    expect(detail.body.entryReview).toMatchObject({ state: 'AVAILABLE', flagKind: 'OVERRIDE_REVIEW', flagStatus: 'OPEN', ticketStatus: 'ACTIVE', override: { reason: 'OVERRIDE_CAMERA', note: '렌즈 깨짐', leadNumber: 1, leadPasses: 1, leadSameReasonPasses: 1 } });
    expect(JSON.stringify(detail.body)).not.toContain(lead);
    expect(await review(caseId, { overrideReview: 'SUSPECT' })).toMatchObject({ status: 200, body: { status: 'RESOLVED', resultNote: '부적정: 사진으로 확인' } });
    expect(gate.flags.get(flagId)?.status).toBe('SUSPECT');
    expect(await audits(caseId)).toHaveLength(1);
  });

  test('O-T34 ⑩ ticket-svc에 닿지 못하면 건도 표시도 그대로고, 이어진 뒤 다시 보내면 끝난다', async () => {
    const { caseId, flagId } = await passed();
    const cut = await boot(new GrpcGateFlagReviews({ address: '127.0.0.1:9', internalToken: TOKEN }));
    try {
      expect((await review(caseId, { overrideReview: 'OK' }, as('cs_agent'), cut)).status).toBe(503);
    } finally {
      await cut.close();
    }
    expect((await rows('select status, version from cs_case where id = $1', [caseId]))[0]).toMatchObject({ status: 'OPEN' });
    expect(gate.flags.get(flagId)?.status).toBe('OPEN');
    expect((await review(caseId, { overrideReview: 'OK' })).status).toBe(200);
    expect(gate.flags.get(flagId)?.status).toBe('OK');
  });
});
