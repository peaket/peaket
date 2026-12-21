// F-07-12-todo identity 몫 시험: 수락 안 한 스태프 초대 개수(메모리 저장소)와 gRPC PartnerTodoQueryService.CountPendingStaffInvitations.
// 계획 docs/review/plans/F-07-12-todo.md §1 P-05, §2 AC-04·AC-07·AC-08, §5, §6. 결정 ADR-0506.
// 정본: docs/features/identity.md §6.1(현장 스태프 초대), docs/api/proto/peaket/identity/v1/partner_todo.proto, docs/api/proto/README.md §2.
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 countPendingInvitations와 처리기 모듈 inbound/partner-todo.grpc.ts는 아직 없다.
// - 진짜: MemoryStaffAssignmentStore(포트를 implements한 짝 가짜, Drizzle 짝은 test-int/partner-todo-staff.int.test.ts), gRPC 처리기, proto 직렬화.
// - 바꿔 끼운 것: 없다. 처리기는 포트를 열지 않고 함수로 부른다(TA-V08).
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Partnertodo } from '@peaket/contracts/proto';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryStaffAssignmentStore } from '../src/modules/session/adapters/memory-staff-assignment-store.js';
import { EMPTY_PROMOTER, EXPECTED, NOW_MS, OTHER_PROMOTER, type PendingInvitationCounter, PROMOTER, seedInvitationCases } from './partner-todo-staff-contract.js';

const TOKEN = 'f0712todo-identity-token';

type Req = Record<string, unknown>;
type Cb = (e: grpc.ServiceError | null, v?: Req) => void;
type Unary = (call: { request: Req; metadata: grpc.Metadata }, cb: Cb) => void;
type HandlerFactory = (
  deps: { store: PendingInvitationCounter; now: () => number },
  onError: (method: string, err: unknown) => void,
  o: { readonly internalToken?: string },
) => Record<string, unknown>;

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const def = protoLoader.fromJSON(identityV1Partnertodo as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
// type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
const service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: { PartnerTodoQueryService: grpc.ServiceClientConstructor } } } }).peaket.identity.v1.PartnerTodoQueryService.service;
const method = service.CountPendingStaffInvitations!;
const wire = (body: Req): Req => method.responseDeserialize(method.responseSerialize(body)) as Req;

const md = (token?: string, caller?: string): grpc.Metadata => {
  const m = new grpc.Metadata();
  if (token !== undefined) m.set('x-peaket-internal-grpc-token', token);
  if (caller !== undefined) m.set('x-peaket-internal-grpc-caller', caller);
  return m;
};
const core = () => md(TOKEN, 'core-svc');

async function loadFactory(): Promise<HandlerFactory> {
  const mod = (await import(/* @vite-ignore */ new URL('../src/modules/session/inbound/partner-todo.grpc.ts', import.meta.url).href).catch(() => undefined)) as
    | { partnerTodoQueryHandlers?: HandlerFactory }
    | undefined;
  if (!mod?.partnerTodoQueryHandlers) throw new Error('session/inbound/partner-todo.grpc.ts의 partnerTodoQueryHandlers가 없다');
  return mod.partnerTodoQueryHandlers;
}

function invoke(h: unknown, request: Req, metadata: grpc.Metadata): Promise<{ err: grpc.ServiceError | null; body: Req | undefined }> {
  if (typeof h !== 'function') return Promise.reject(new Error('CountPendingStaffInvitations 처리기가 없다'));
  return new Promise((resolve) => (h as Unary)({ request, metadata }, (err, body) => resolve({ err, body })));
}

let store: MemoryStaffAssignmentStore & Partial<PendingInvitationCounter>;

beforeEach(async () => {
  store = new MemoryStaffAssignmentStore();
  await seedInvitationCases(store, async (id, status) => {
    const row = store.assignments.get(id);
    if (!row) throw new Error(`배정 ${id}가 없다`);
    row.status = status;
  });
});

const counter = (): PendingInvitationCounter => {
  if (typeof store.countPendingInvitations !== 'function') throw new Error('MemoryStaffAssignmentStore.countPendingInvitations가 없다');
  return { countPendingInvitations: (i) => store.countPendingInvitations!.call(store, i) };
};

describe('F-07-12-todo AC-04 수락 안 한 스태프 초대 개수(메모리 저장소)', () => {
  test('F-07-12-todo AC-04 ① 자기 테넌트의 INVITED·만료 전 초대 2건만 센다(만료 = now·지난 만료·유효 끝 지남·ASSIGNED·REVOKED·EXPIRED 제외)', async () => {
    await expect(counter().countPendingInvitations({ promoterId: PROMOTER, nowMs: NOW_MS })).resolves.toBe(EXPECTED.promoter);
  });

  test('F-07-12-todo AC-04 ② 만료 경계: 만료 = now + 1ms는 세고, 1ms 뒤에는 그 초대가 빠진다', async () => {
    await expect(counter().countPendingInvitations({ promoterId: PROMOTER, nowMs: NOW_MS + 1 })).resolves.toBe(1);
  });

  test('F-07-12-todo AC-04 ③ AC-07 ① 다른 테넌트 초대는 섞이지 않고, 초대가 없는 테넌트는 0이다', async () => {
    await expect(counter().countPendingInvitations({ promoterId: OTHER_PROMOTER, nowMs: NOW_MS })).resolves.toBe(EXPECTED.other);
    await expect(counter().countPendingInvitations({ promoterId: EMPTY_PROMOTER, nowMs: NOW_MS })).resolves.toBe(EXPECTED.empty);
  });
});

describe('F-07-12-todo identity gRPC CountPendingStaffInvitations', () => {
  test('F-07-12-todo AC-04 ④ AC-08 ② core-svc가 부르면 count 하나만 싣는다', async () => {
    const make = await loadFactory();
    const h = make({ store: counter(), now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    const r = await invoke(h.CountPendingStaffInvitations, { promoter_id: PROMOTER }, core());
    expect(r.err).toBeNull();
    expect(Object.keys(r.body ?? {})).toEqual(['count']);
    expect(wire(r.body!)).toEqual({ count: 2 });
    const empty = await invoke(h.CountPendingStaffInvitations, { promoter_id: EMPTY_PROMOTER }, core());
    expect(wire(empty.body!)).toEqual({ count: 0 });
    const fields = Object.keys((identityV1Partnertodo as { nested: { peaket: { nested: { identity: { nested: { v1: { nested: Record<string, { fields?: Record<string, unknown> }> } } } } } } }).nested.peaket.nested.identity.nested.v1.nested.CountPendingStaffInvitationsResponse!.fields ?? {});
    expect(fields).toEqual(['count']);
  });

  test('F-07-12-todo AC-07 ② 내부 토큰이 없거나 틀리면 UNAUTHENTICATED, core-svc 밖 호출자는 PERMISSION_DENIED이고 저장소를 읽지 않는다', async () => {
    const make = await loadFactory();
    const calls: string[] = [];
    const real = counter();
    const h = make({ store: { countPendingInvitations: (i) => (calls.push(i.promoterId), real.countPendingInvitations(i)) }, now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    expect((await invoke(h.CountPendingStaffInvitations, { promoter_id: PROMOTER }, md())).err?.code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await invoke(h.CountPendingStaffInvitations, { promoter_id: PROMOTER }, md('not-the-token', 'core-svc'))).err?.code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await invoke(h.CountPendingStaffInvitations, { promoter_id: PROMOTER }, md(TOKEN, 'ticket-svc'))).err?.code).toBe(grpc.status.PERMISSION_DENIED);
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-07 ⑦ 내부 토큰은 맞지만 호출자 머리(x-peaket-internal-grpc-caller)가 없으면 PERMISSION_DENIED이고 저장소를 읽지 않는다(시험 리뷰 RV-02)', async () => {
    const make = await loadFactory();
    const calls: string[] = [];
    const real = counter();
    const h = make({ store: { countPendingInvitations: (i) => (calls.push(i.promoterId), real.countPendingInvitations(i)) }, now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    const noCaller = await invoke(h.CountPendingStaffInvitations, { promoter_id: PROMOTER }, md(TOKEN));
    expect(noCaller.err?.code).toBe(grpc.status.PERMISSION_DENIED);
    expect(noCaller.body ?? null).toBeNull();
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-07 ③ promoter_id가 비었거나 UUID가 아니면 INVALID_ARGUMENT이고 저장소를 읽지 않는다', async () => {
    const make = await loadFactory();
    const calls: string[] = [];
    const h = make({ store: { countPendingInvitations: async (i) => (calls.push(i.promoterId), 0) }, now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    for (const bad of [{}, { promoter_id: '' }, { promoter_id: 'promoter-1' }]) {
      expect((await invoke(h.CountPendingStaffInvitations, bad, core())).err?.code, JSON.stringify(bad)).toBe(grpc.status.INVALID_ARGUMENT);
    }
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-05 ② 저장소가 던지면 INTERNAL 또는 UNAVAILABLE이고 오류 글에 파트너 ID를 싣지 않는다', async () => {
    const make = await loadFactory();
    const errors: string[] = [];
    const h = make({ store: { countPendingInvitations: async () => Promise.reject(new Error('DB 연결 실패')) }, now: () => NOW_MS }, (m) => errors.push(m), { internalToken: TOKEN });
    const r = await invoke(h.CountPendingStaffInvitations, { promoter_id: PROMOTER }, core());
    expect([grpc.status.INTERNAL, grpc.status.UNAVAILABLE]).toContain(r.err?.code);
    expect(JSON.stringify(r.err)).not.toContain(PROMOTER);
    expect(errors).toEqual(['CountPendingStaffInvitations']);
  });
});
