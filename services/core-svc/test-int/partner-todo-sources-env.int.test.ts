// F-07-12-todo-addr 통합 시험: 환경 값의 원천 주소 가운데 일부가 없어도 있는 원천은 실제 gRPC로 값을 주고 없는 원천의 칸만 비는지 본다.
// 계획 docs/review/plans/F-07-12-todo-addr.md §2 AD-01·AD-02·AD-03·AD-05. 결정 ADR-0506 결정 3.
// 원천 서비스 셋은 진짜 처리기와 각자의 메모리 저장소·계약 경우다(partner-todo-sources.grpc.int.test.ts와 같은 방식). 처리기 앞에서 불린 횟수만 센다.
// 의존 선언 밖 상대 경로 가져오기(payment-svc·identity-svc·ticket-svc 원본)는 그 시험과 같다.
// 실제 포트(127.0.0.1:0)를 여므로 test-int에 둔다(TA-V08). Docker는 쓰지 않는다. 시험 담당이 구현 전에 썼다(ADR-0372).
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Partnertodo, paymentV1Partnertodo, ticketV1Partnertodo } from '@peaket/contracts/proto';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { MemoryStaffAssignmentStore } from '../../identity-svc/src/modules/session/adapters/memory-staff-assignment-store.js';
import { partnerTodoQueryHandlers as identityHandlers } from '../../identity-svc/src/modules/session/inbound/partner-todo.grpc.js';
import * as staffCases from '../../identity-svc/test/partner-todo-staff-contract.js';
import { partnerTodoQueryHandlers as paymentHandlers } from '../../payment-svc/src/modules/settlement/inbound/partner-todo.grpc.js';
import { MemorySettlementStore } from '../../payment-svc/src/modules/settlement/index.js';
import * as settlementCases from '../../payment-svc/test/partner-todo-settlement-contract.js';
import { MemoryScannerGateStore } from '../../ticket-svc/src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { partnerTodoQueryHandlers as ticketHandlers } from '../../ticket-svc/src/modules/scanner/inbound/partner-todo.grpc.js';
import * as gateCases from '../../ticket-svc/test/partner-todo-gate-contract.js';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, type PartnerTodoSources, partnerTodoSourcesFromEnv, type Production } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet } from '../test/support.js';

/** 계획 §3의 반환 모양. 구현 전 타입(missing이 없을 수 있음)도 담기게 missing을 느슨하게 받고, 늘 배열인지는 단언으로 본다 */
interface Assembled {
  sources?: PartnerTodoSources & { close(): void };
  missing?: readonly string[];
}
type Source = 'payment' | 'identity' | 'ticket';

const TOKEN = 'f0712todo-addr-token';
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const ALL: readonly Source[] = ['payment', 'identity', 'ticket'];
const ENV_OF = { payment: 'PEAKET_PAYMENT_GRPC_ADDR', identity: 'PEAKET_IDENTITY_GRPC_URL', ticket: 'PEAKET_TICKET_GRPC_URL' } as const;
/** 세 계약 파일의 지금 시각은 같다(2026-12-21T03:00Z) */
const NOW_MS = settlementCases.NOW.getTime();
const DAY = 86_400_000;
/** 할 일 카드를 부르는 파트너. 정산서는 계약 경우의 PROMOTER 것(2건), 초대는 아래에서 1건을 더 심는다. 세 칸의 값이 2·1·3으로 서로 다르다 */
const TENANT = settlementCases.PROMOTER;

const servers: grpc.Server[] = [];
const address: Record<Source, string> = { payment: '', identity: '', ticket: '' };
/** 원천 서버가 받은 호출 수 */
const calls: Record<Source, number> = { payment: 0, identity: 0, ticket: 0 };

async function listen(source: Source, json: unknown, impl: grpc.UntypedServiceImplementation): Promise<void> {
  const def = protoLoader.fromJSON(json as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo-addr
  const ns = (grpc.loadPackageDefinition(def) as unknown as { peaket: Record<string, { v1: { PartnerTodoQueryService: grpc.ServiceClientConstructor } }> }).peaket[source]!;
  const counted: grpc.UntypedServiceImplementation = Object.fromEntries(
    Object.entries(impl).map(([method, handler]) => [
      method,
      ((c, cb) => {
        calls[source] += 1;
        (handler as grpc.handleUnaryCall<unknown, unknown>)(c, cb);
      }) satisfies grpc.handleUnaryCall<unknown, unknown>,
    ]),
  );
  const server = new grpc.Server();
  servers.push(server);
  server.addService(ns.v1.PartnerTodoQueryService.service, counted);
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  address[source] = `127.0.0.1:${port}`;
}

beforeAll(async () => {
  const settlement = new MemorySettlementStore();
  await settlementCases.seedDisputeCases(settlement);
  const staff = new MemoryStaffAssignmentStore();
  await staffCases.seedInvitationCases(staff, async (id, status) => {
    staff.assignments.get(id)!.status = status;
  });
  const invited = await staff.createInvitations([
    { assignmentId: randomUUID(), eventId: randomUUID(), promoterId: TENANT, role: 'gate_staff', email: 'f0712todo-addr@example.test', tokenHash: 'a'.repeat(64), expiresAtMs: NOW_MS + 3_600_000, invitedBy: randomUUID(), validFromMs: NOW_MS - DAY, validUntilMs: NOW_MS + 7 * DAY },
  ]);
  if (invited.result !== 'OK') throw new Error('시험 초대를 넣지 못했다');
  const gate = new MemoryScannerGateStore();
  await gateCases.seedFlagCases(async (f) => {
    gate.flags.set(f.flagId, { flagId: f.flagId, eventId: f.eventId, ticketId: f.ticketId, kind: 'DUPLICATE', awareness: 'CONCURRENT', status: f.status, createdAt: new Date(f.createdAtMs).toISOString() });
  });
  const noop = () => {};
  await listen('payment', paymentV1Partnertodo, paymentHandlers({ store: settlement, now: () => NOW_MS }, noop, { internalToken: TOKEN }));
  await listen('identity', identityV1Partnertodo, identityHandlers({ store: staff, now: () => NOW_MS }, noop, { internalToken: TOKEN }));
  await listen('ticket', ticketV1Partnertodo, ticketHandlers({ store: gate }, noop, { internalToken: TOKEN }));
});

afterAll(() => {
  for (const s of servers) s.forceShutdown();
});

const opened: { close(): void }[] = [];
let svc: Awaited<ReturnType<typeof createService>> | undefined;
beforeEach(() => {
  Object.assign(calls, { payment: 0, identity: 0, ticket: 0 });
});
afterEach(async () => {
  await svc?.close();
  svc = undefined;
  for (const s of opened.splice(0)) s.close();
});

/** 주소가 absent만 빠진 환경 값으로 조립한다 */
function assemble(absent: readonly Source[]): Assembled {
  const env: Record<string, string | undefined> = { PEAKET_INTERNAL_GRPC_TOKEN: TOKEN };
  for (const s of ALL) if (!absent.includes(s)) env[ENV_OF[s]] = address[s];
  return partnerTodoSourcesFromEnv(env, 'service');
}
function sourcesOf(r: Assembled): PartnerTodoSources & { close(): void } {
  if (!r.sources) throw new Error(`원천이 조립되지 않았다(missing: ${JSON.stringify(r.missing)})`);
  return r.sources;
}
const ask: Record<Source, (s: PartnerTodoSources) => Promise<unknown>> = {
  payment: (s) => s.settlementDisputeSummary(TENANT),
  identity: (s) => s.pendingStaffInvitationCount(TENANT),
  ticket: (s) => s.openGateFlagCount([gateCases.MINE_A, gateCases.MINE_B]),
};
/** 원천이 주는 값(정산은 계약 경우의 기대값, 초대는 위에서 심은 1건, 이상 표시는 계약 경우의 기대값) */
const ANSWER: Record<Source, unknown> = { payment: settlementCases.EXPECTED.promoter, identity: 1, ticket: gateCases.EXPECTED.mine };

const PARTIAL: { no: string; absent: Source[] }[] = [
  { no: '①', absent: ['payment'] },
  { no: '②', absent: ['identity'] },
  { no: '③', absent: ['ticket'] },
  { no: '④', absent: ['payment', 'identity'] },
  { no: '⑤', absent: ['payment', 'ticket'] },
  { no: '⑥', absent: ['identity', 'ticket'] },
];

describe('F-07-12-todo-addr 환경 값으로 조립한 원천(실제 gRPC)', () => {
  test('F-07-12-todo-addr AD-01 ① 주소 셋이 모두 있으면 missing은 빈 배열이고 세 원천을 실제로 한 번씩 부른다', async () => {
    const r = assemble([]);
    const sources = sourcesOf(r);
    opened.push(sources);
    for (const s of ALL) await expect(ask[s](sources), s).resolves.toEqual(ANSWER[s]);
    expect(calls).toEqual({ payment: 1, identity: 1, ticket: 1 });
    expect(r.missing).toEqual([]);
  });

  test.each(PARTIAL.map((c, i) => ({ ...c, no: '⑨⑩⑪⑫⑬⑭'[i]! })))('F-07-12-todo-addr AD-02 $no 주소 없는 원천($absent)만 UNAVAILABLE로 거부하고 어느 서버도 부르지 않으며, 있는 원천은 값을 준다', async ({ absent }) => {
    const r = assemble(absent);
    const sources = sourcesOf(r);
    opened.push(sources);
    expect([...(r.missing ?? [])].sort()).toEqual(absent.map((s) => ENV_OF[s]).sort());
    for (const s of absent) await expect(ask[s](sources), s).rejects.toMatchObject({ code: grpc.status.UNAVAILABLE });
    expect(calls).toEqual({ payment: 0, identity: 0, ticket: 0 });
    for (const s of ALL.filter((x) => !absent.includes(x))) await expect(ask[s](sources), s).resolves.toEqual(ANSWER[s]);
    expect(calls).toEqual(Object.fromEntries(ALL.map((s) => [s, absent.includes(s) ? 0 : 1])));
  });

  test.each([{ no: '⓪', absent: [] as Source[] }, ...PARTIAL])('F-07-12-todo-addr AD-05 $no close()는 주소 없는 원천($absent)이 있어도 던지지 않고 있는 원천의 연결을 닫는다', async ({ absent }) => {
    const sources = sourcesOf(assemble(absent));
    const present = ALL.filter((s) => !absent.includes(s));
    for (const s of present) await expect(ask[s](sources), s).resolves.toEqual(ANSWER[s]);
    const before = { ...calls };
    expect(() => sources.close()).not.toThrow();
    // 닫힌 뒤에는 있던 원천도 부를 수 없고 서버에 닿지 않는다
    for (const s of present) await expect(ask[s](sources), s).rejects.toBeInstanceOf(Error);
    expect(calls).toEqual(before);
  });
});

/** 이 파트너의 반려 공연 하나와, 이상 표시 계약 경우의 회차 둘(앞으로 있을 회차)을 심는다 */
function catalog(): MemoryCatalogRepository {
  const repo = new MemoryCatalogRepository();
  const id = randomUUID();
  // type-escape: 시험용 행은 선택 칸을 느슨하게 넣는다(partner-todo.http.test.ts seed와 같은 방식) F-07-12-todo-addr
  repo.productions.set(id, { id, promoterId: TENANT, placeId: null, title: '공연', genre: '콘서트', saleReview: 'REJECTED', saleApprovedAt: null, saleSubmittedAt: null, rejectionReason: null, createdAt: new Date('2026-10-01T00:00:00Z'), suspensionReasonCode: null } as unknown as Production);
  for (const eventId of [gateCases.MINE_A, gateCases.MINE_B]) {
    repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(NOW_MS - 20 * DAY), startsAt: new Date(NOW_MS + 10 * DAY), status: 'SCHEDULED' });
    repo.details.set(eventId, { event: { endsAt: new Date(NOW_MS + 10 * DAY + 7_200_000) } });
  }
  return repo;
}

/** partner_todo_source_total의 표본: '<source>.<result>' → 값 */
function sourceMetrics(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/^partner_todo_source_total\{([^}]*)\}\s+(\S+)$/gm)) {
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    out[`${labels.source}.${labels.result}`] = Number(m[2]);
  }
  return out;
}

describe('F-07-12-todo-addr AD-03 일부 주소만 있는 할 일 카드', () => {
  test.each(PARTIAL)('F-07-12-todo-addr AD-03 $no 주소 없는 원천($absent)의 칸만 null이고 200이며 지표는 그 원천만 error다', async ({ absent }) => {
    const sources = sourcesOf(assemble(absent));
    opened.push(sources);
    const identity = new FakeIdentity();
    svc = await createService({
      name: 'core-svc',
      module: AppModule.register({ memory: true, catalog: catalog(), partnerTodoSources: sources }),
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW_MS }),
      logDestination: quiet(),
      adminAuthz: identity,
    });
    const r = await svc.http.inject({ method: 'GET', url: '/v1/partner/todo-summary', headers: identity.partner(TENANT, 'partner_admin') });
    expect(r.statusCode).toBe(200);
    const no = (s: Source) => absent.includes(s);
    expect(JSON.parse(r.payload)).toEqual({
      asOf: new Date(NOW_MS).toISOString(),
      rejectedSaleReviewCount: 1,
      settlementDisputeDueCount: no('payment') ? null : 2,
      settlementDisputeEarliestDueAt: no('payment') ? null : new Date(NOW_MS + 1).toISOString(),
      openGateFlagCount: no('ticket') ? null : 3,
      pendingStaffInvitationCount: no('identity') ? null : 1,
    });
    const metrics = sourceMetrics(String((await svc.management.inject({ method: 'GET', url: '/metrics' })).payload));
    expect(metrics).toEqual(Object.fromEntries(ALL.map((s) => [`${s}.${no(s) ? 'error' : 'ok'}`, 1])));
  });
});
