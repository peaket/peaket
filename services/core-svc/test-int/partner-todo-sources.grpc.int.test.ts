// F-07-12-todo 끝에서 끝: core-svc의 원천 gRPC 어댑터(GrpcPartnerTodoSources)가 payment·identity·ticket의 진짜 처리기를 실제 gRPC로 부른다.
// 계획 docs/review/plans/F-07-12-todo.md §2 AC-01·AC-03·AC-04·AC-05·AC-07, §5, §6 '끝에서 끝'. 결정 ADR-0506.
// 원천 서비스 셋은 각자의 메모리 저장소(짝 가짜)와 계약 파일의 경우를 쓰고, 처리기·직렬화·Timestamp·내부 토큰·데드라인은 진짜다.
// test/partner-todo.http.test.ts의 원천 대역(SourcesDouble)과 같은 포트를 이 시험이 진짜 어댑터로 본다(행동 짝).
// 의존 선언 밖 상대 경로 가져오기: payment-svc·identity-svc·ticket-svc 원본(CLAUDE.md 해당 문단에 더할 것, 구현 담당 몫).
// 실제 포트를 여므로 test-int에 둔다(TA-V08). Docker는 쓰지 않는다.
// 시험 담당이 구현 전에 썼다(ADR-0372). 어댑터와 처리기 넷은 아직 없다.
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Partnertodo, paymentV1Partnertodo, ticketV1Partnertodo } from '@peaket/contracts/proto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MemoryStaffAssignmentStore } from '../../identity-svc/src/modules/session/adapters/memory-staff-assignment-store.js';
import * as staffCases from '../../identity-svc/test/partner-todo-staff-contract.js';
import { MemorySettlementStore } from '../../payment-svc/src/modules/settlement/index.js';
import * as settlementCases from '../../payment-svc/test/partner-todo-settlement-contract.js';
import { MemoryScannerGateStore } from '../../ticket-svc/src/modules/scanner/adapters/memory-scanner-gate-store.js';
import * as gateCases from '../../ticket-svc/test/partner-todo-gate-contract.js';

const TOKEN = 'f0712todo-e2e-token';
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

/** 계획 §5의 core-svc 포트(test/partner-todo.http.test.ts와 같은 모양) */
interface PartnerTodoSources {
  settlementDisputeSummary(promoterId: string): Promise<{ dueCount: number; earliestDueAt: Date | null }>;
  pendingStaffInvitationCount(promoterId: string): Promise<number>;
  openGateFlagCount(eventIds: readonly string[]): Promise<number>;
}
type AdapterCtor = new (o: { payment: string; identity: string; ticket: string; internalToken: string; deadlineMs: number }) => PartnerTodoSources & { close(): void };
type HandlerFactory = (deps: Record<string, unknown>, onError: (m: string, e: unknown) => void, o: { readonly internalToken?: string }) => grpc.UntypedServiceImplementation;

async function factory(path: string): Promise<HandlerFactory> {
  const mod = (await import(/* @vite-ignore */ new URL(path, import.meta.url).href).catch(() => undefined)) as { partnerTodoQueryHandlers?: HandlerFactory } | undefined;
  if (!mod?.partnerTodoQueryHandlers) throw new Error(`${path}의 partnerTodoQueryHandlers가 없다`);
  return mod.partnerTodoQueryHandlers;
}
async function adapter(): Promise<AdapterCtor> {
  const mod = (await import(/* @vite-ignore */ new URL('../src/modules/catalog/adapters/grpc-partner-todo-sources.ts', import.meta.url).href).catch(() => undefined)) as { GrpcPartnerTodoSources?: AdapterCtor } | undefined;
  if (!mod?.GrpcPartnerTodoSources) throw new Error('catalog/adapters/grpc-partner-todo-sources.ts의 GrpcPartnerTodoSources가 없다');
  return mod.GrpcPartnerTodoSources;
}

function serviceOf(json: unknown, pkg: 'payment' | 'identity' | 'ticket'): grpc.ServiceDefinition {
  const def = protoLoader.fromJSON(json as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
  // type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
  const ns = (grpc.loadPackageDefinition(def) as unknown as { peaket: Record<string, { v1: { PartnerTodoQueryService: grpc.ServiceClientConstructor } }> }).peaket[pkg]!;
  return ns.v1.PartnerTodoQueryService.service;
}

async function listen(service: grpc.ServiceDefinition, impl: grpc.UntypedServiceImplementation): Promise<{ server: grpc.Server; address: string }> {
  const server = new grpc.Server();
  server.addService(service, impl);
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  return { server, address: `127.0.0.1:${port}` };
}

const servers: grpc.Server[] = [];
const addresses = { payment: '', identity: '', ticket: '', silent: '' };
let ready: Error | undefined;

beforeAll(async () => {
  try {
    const settlement = new MemorySettlementStore();
    await settlementCases.seedDisputeCases(settlement);
    const staff = new MemoryStaffAssignmentStore();
    await staffCases.seedInvitationCases(staff, async (id, status) => {
      staff.assignments.get(id)!.status = status;
    });
    const gate = new MemoryScannerGateStore();
    await gateCases.seedFlagCases(async (f) => {
      gate.flags.set(f.flagId, { flagId: f.flagId, eventId: f.eventId, ticketId: f.ticketId, kind: 'DUPLICATE', awareness: 'CONCURRENT', status: f.status, createdAt: new Date(f.createdAtMs).toISOString() });
    });
    const noop = () => {};
    const pay = await factory('../../payment-svc/src/modules/settlement/inbound/partner-todo.grpc.ts');
    const idn = await factory('../../identity-svc/src/modules/session/inbound/partner-todo.grpc.ts');
    const tkt = await factory('../../ticket-svc/src/modules/scanner/inbound/partner-todo.grpc.ts');
    const p = await listen(serviceOf(paymentV1Partnertodo, 'payment'), pay({ store: settlement, now: () => settlementCases.NOW.getTime() }, noop, { internalToken: TOKEN }));
    const i = await listen(serviceOf(identityV1Partnertodo, 'identity'), idn({ store: staff, now: () => staffCases.NOW_MS }, noop, { internalToken: TOKEN }));
    const t = await listen(serviceOf(ticketV1Partnertodo, 'ticket'), tkt({ store: gate }, noop, { internalToken: TOKEN }));
    // 답하지 않는 payment(데드라인 확인용): 콜백을 부르지 않는다
    const s = await listen(serviceOf(paymentV1Partnertodo, 'payment'), { GetSettlementDisputeSummary: () => {} });
    servers.push(p.server, i.server, t.server, s.server);
    Object.assign(addresses, { payment: p.address, identity: i.address, ticket: t.address, silent: s.address });
  } catch (e) {
    // 구현 전에는 처리기 모듈이 없다. 시험마다 같은 까닭으로 실패하게 남긴다
    ready = e as Error;
  }
});

afterAll(() => {
  for (const s of servers) s.forceShutdown();
});

function needReady(): void {
  if (ready) throw ready;
}

describe('F-07-12-todo 끝에서 끝 원천 gRPC', () => {
  test('F-07-12-todo AC-01 ⑨ AC-03 ⑤ AC-04 ⑤ core 어댑터가 세 원천의 진짜 처리기에서 개수와 기한(밀리초까지)을 받는다', async () => {
    needReady();
    const Ctor = await adapter();
    const a = new Ctor({ ...addresses, internalToken: TOKEN, deadlineMs: 1_000 });
    try {
      await expect(a.settlementDisputeSummary(settlementCases.PROMOTER)).resolves.toEqual(settlementCases.EXPECTED.promoter);
      await expect(a.settlementDisputeSummary(settlementCases.EMPTY_PROMOTER)).resolves.toEqual(settlementCases.EXPECTED.empty);
      await expect(a.pendingStaffInvitationCount(staffCases.PROMOTER)).resolves.toBe(staffCases.EXPECTED.promoter);
      await expect(a.openGateFlagCount([gateCases.MINE_A, gateCases.MINE_B])).resolves.toBe(gateCases.EXPECTED.mine);
    } finally {
      a.close();
    }
  });

  test('F-07-12-todo AC-07 ⑤ 어댑터의 토큰이 틀리면 원천이 UNAUTHENTICATED로 막고 어댑터는 거부로 넘긴다', async () => {
    needReady();
    const Ctor = await adapter();
    const a = new Ctor({ ...addresses, internalToken: 'wrong-token', deadlineMs: 1_000 });
    try {
      await expect(a.settlementDisputeSummary(settlementCases.PROMOTER)).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
      await expect(a.pendingStaffInvitationCount(staffCases.PROMOTER)).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
      await expect(a.openGateFlagCount([gateCases.MINE_A])).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
    } finally {
      a.close();
    }
  });

  test('F-07-12-todo AC-06 ② 답하지 않는 원천은 어댑터 데드라인에서 DEADLINE_EXCEEDED로 끊는다', async () => {
    needReady();
    const Ctor = await adapter();
    // real-time: 실제 gRPC 데드라인을 본다(통합 시험, 200ms) F-07-12-todo
    const a = new Ctor({ ...addresses, payment: addresses.silent, internalToken: TOKEN, deadlineMs: 200 });
    try {
      const started = performance.now();
      await expect(a.settlementDisputeSummary(settlementCases.PROMOTER)).rejects.toMatchObject({ code: grpc.status.DEADLINE_EXCEEDED });
      expect(performance.now() - started).toBeLessThan(2_000);
    } finally {
      a.close();
    }
  });
});
