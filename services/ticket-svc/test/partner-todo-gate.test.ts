// F-07-12-todo ticket 몫 시험: 받은 회차들의 미처리 이상 표시 개수(메모리 저장소)와 gRPC PartnerTodoQueryService.CountOpenGateFlags.
// 계획 docs/review/plans/F-07-12-todo.md §1 P-03, §2 AC-03·AC-07·AC-08, §5, §6. 결정 ADR-0506(결정 2 회차 목록 넘기기).
// 정본: docs/api/proto/peaket/ticket/v1/partner_todo.proto(회차 1~500개 [가정]), docs/api/proto/README.md §2, openapi getPartnerEventGateStatus의 openFlags.
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 countOpenFlags와 처리기 모듈 inbound/partner-todo.grpc.ts는 아직 없다.
// - 진짜: MemoryScannerGateStore(포트를 implements한 짝 가짜, Drizzle 짝은 test-int/partner-todo-gate.int.test.ts), gRPC 처리기, proto 직렬화.
// - 바꿔 끼운 것: 없다. 처리기는 포트를 열지 않고 함수로 부른다(TA-V08).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Partnertodo } from '@peaket/contracts/proto';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { EXPECTED, MINE_A, MINE_B, type OpenFlagCounter, OTHERS, QUIET, seedFlagCases } from './partner-todo-gate-contract.js';

const TOKEN = 'f0712todo-ticket-token';

type Req = Record<string, unknown>;
type Cb = (e: grpc.ServiceError | null, v?: Req) => void;
type Unary = (call: { request: Req; metadata: grpc.Metadata }, cb: Cb) => void;
type HandlerFactory = (deps: { store: OpenFlagCounter }, onError: (method: string, err: unknown) => void, o: { readonly internalToken?: string }) => Record<string, unknown>;

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const def = protoLoader.fromJSON(ticketV1Partnertodo as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
// type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
const service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { PartnerTodoQueryService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1.PartnerTodoQueryService.service;
const method = service.CountOpenGateFlags!;
const wire = (body: Req): Req => method.responseDeserialize(method.responseSerialize(body)) as Req;

const md = (token?: string, caller?: string): grpc.Metadata => {
  const m = new grpc.Metadata();
  if (token !== undefined) m.set('x-peaket-internal-grpc-token', token);
  if (caller !== undefined) m.set('x-peaket-internal-grpc-caller', caller);
  return m;
};
const core = () => md(TOKEN, 'core-svc');

async function loadFactory(): Promise<HandlerFactory> {
  const mod = (await import(/* @vite-ignore */ new URL('../src/modules/scanner/inbound/partner-todo.grpc.ts', import.meta.url).href).catch(() => undefined)) as
    | { partnerTodoQueryHandlers?: HandlerFactory }
    | undefined;
  if (!mod?.partnerTodoQueryHandlers) throw new Error('scanner/inbound/partner-todo.grpc.ts의 partnerTodoQueryHandlers가 없다');
  return mod.partnerTodoQueryHandlers;
}

function invoke(h: unknown, request: Req, metadata: grpc.Metadata): Promise<{ err: grpc.ServiceError | null; body: Req | undefined }> {
  if (typeof h !== 'function') return Promise.reject(new Error('CountOpenGateFlags 처리기가 없다'));
  return new Promise((resolve) => (h as Unary)({ request, metadata }, (err, body) => resolve({ err, body })));
}

const uuidN = (n: number): string => `0194f0c1-0000-7000-8000-${String(n).padStart(12, '0')}`;

let store: MemoryScannerGateStore & Partial<OpenFlagCounter>;

beforeEach(async () => {
  store = new MemoryScannerGateStore();
  await seedFlagCases(async (f) => {
    store.flags.set(f.flagId, { flagId: f.flagId, eventId: f.eventId, ticketId: f.ticketId, kind: 'DUPLICATE', awareness: 'CONCURRENT', status: f.status, createdAt: new Date(f.createdAtMs).toISOString() });
  });
});

const counter = (): OpenFlagCounter => {
  if (typeof store.countOpenFlags !== 'function') throw new Error('MemoryScannerGateStore.countOpenFlags가 없다');
  return { countOpenFlags: (ids) => store.countOpenFlags!.call(store, ids) };
};

describe('F-07-12-todo AC-03 받은 회차의 미처리 이상 표시 개수(메모리 저장소)', () => {
  test('F-07-12-todo AC-03 ① 받은 회차 둘의 OPEN 3건만 센다(OK·SUSPECT·UNDETERMINED와 목록 밖 다른 파트너 회차 제외)', async () => {
    await expect(counter().countOpenFlags([MINE_A, MINE_B])).resolves.toBe(EXPECTED.mine);
  });

  test('F-07-12-todo AC-03 ② 목록에 든 회차만 센다: 하나만 넘기면 그 회차 몫, 표시 없는 회차는 0', async () => {
    await expect(counter().countOpenFlags([MINE_A])).resolves.toBe(EXPECTED.mineA);
    await expect(counter().countOpenFlags([QUIET])).resolves.toBe(EXPECTED.quiet);
    await expect(counter().countOpenFlags([OTHERS])).resolves.toBe(EXPECTED.others);
  });
});

describe('F-07-12-todo ticket gRPC CountOpenGateFlags', () => {
  test('F-07-12-todo AC-03 ③ AC-08 ③ core-svc가 회차 목록을 넘기면 count 하나만 싣는다', async () => {
    const make = await loadFactory();
    const h = make({ store: counter() }, () => {}, { internalToken: TOKEN });
    const r = await invoke(h.CountOpenGateFlags, { event_ids: [MINE_A, MINE_B] }, core());
    expect(r.err).toBeNull();
    expect(Object.keys(r.body ?? {})).toEqual(['count']);
    expect(wire(r.body!)).toEqual({ count: 3 });
    const fields = Object.keys((ticketV1Partnertodo as { nested: { peaket: { nested: { ticket: { nested: { v1: { nested: Record<string, { fields?: Record<string, unknown> }> } } } } } } }).nested.peaket.nested.ticket.nested.v1.nested.CountOpenGateFlagsResponse!.fields ?? {});
    expect(fields).toEqual(['count']);
  });

  test('F-07-12-todo AC-07 ④ 회차 500개는 받고, 0개·501개·UUID 아닌 값은 INVALID_ARGUMENT이며 저장소를 읽지 않는다', async () => {
    const make = await loadFactory();
    const calls: number[] = [];
    const real = counter();
    const h = make({ store: { countOpenFlags: (ids) => (calls.push(ids.length), real.countOpenFlags(ids)) } }, () => {}, { internalToken: TOKEN });
    const five00 = [MINE_A, ...Array.from({ length: 499 }, (_, i) => uuidN(i + 1))];
    const ok = await invoke(h.CountOpenGateFlags, { event_ids: five00 }, core());
    expect(ok.err).toBeNull();
    expect(wire(ok.body!)).toEqual({ count: 2 });
    expect(calls).toEqual([500]);
    for (const bad of [{}, { event_ids: [] }, { event_ids: [...five00, uuidN(999)] }, { event_ids: [MINE_A, 'not-a-uuid'] }, { event_ids: [''] }]) {
      const r = await invoke(h.CountOpenGateFlags, bad, core());
      expect(r.err?.code, `${JSON.stringify(bad).slice(0, 60)} (${(bad as { event_ids?: unknown[] }).event_ids?.length ?? 0}개)`).toBe(grpc.status.INVALID_ARGUMENT);
    }
    expect(calls).toEqual([500]);
  });

  test('F-07-12-todo AC-07 ② 내부 토큰이 없거나 틀리면 UNAUTHENTICATED, core-svc 밖 호출자는 PERMISSION_DENIED이고 저장소를 읽지 않는다', async () => {
    const make = await loadFactory();
    const calls: number[] = [];
    const h = make({ store: { countOpenFlags: async (ids) => (calls.push(ids.length), 0) } }, () => {}, { internalToken: TOKEN });
    expect((await invoke(h.CountOpenGateFlags, { event_ids: [MINE_A] }, md())).err?.code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await invoke(h.CountOpenGateFlags, { event_ids: [MINE_A] }, md('not-the-token', 'core-svc'))).err?.code).toBe(grpc.status.UNAUTHENTICATED);
    expect((await invoke(h.CountOpenGateFlags, { event_ids: [MINE_A] }, md(TOKEN, 'ops-svc'))).err?.code).toBe(grpc.status.PERMISSION_DENIED);
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-07 ⑦ 내부 토큰은 맞지만 호출자 머리(x-peaket-internal-grpc-caller)가 없으면 PERMISSION_DENIED이고 저장소를 읽지 않는다(시험 리뷰 RV-02)', async () => {
    const make = await loadFactory();
    const calls: number[] = [];
    const h = make({ store: { countOpenFlags: async (ids) => (calls.push(ids.length), 0) } }, () => {}, { internalToken: TOKEN });
    const noCaller = await invoke(h.CountOpenGateFlags, { event_ids: [MINE_A] }, md(TOKEN));
    expect(noCaller.err?.code).toBe(grpc.status.PERMISSION_DENIED);
    expect(noCaller.body ?? null).toBeNull();
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-05 ③ 저장소가 던지면 INTERNAL 또는 UNAVAILABLE이고 오류 글에 회차 ID를 싣지 않는다', async () => {
    const make = await loadFactory();
    const errors: string[] = [];
    const h = make({ store: { countOpenFlags: async () => Promise.reject(new Error('DB 연결 실패')) } }, (m) => errors.push(m), { internalToken: TOKEN });
    const r = await invoke(h.CountOpenGateFlags, { event_ids: [MINE_A] }, core());
    expect([grpc.status.INTERNAL, grpc.status.UNAVAILABLE]).toContain(r.err?.code);
    expect(JSON.stringify(r.err)).not.toContain(MINE_A);
    expect(errors).toEqual(['CountOpenGateFlags']);
  });
});
