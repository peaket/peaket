// F-07-12-todo payment 몫 시험: 정산 이의 기한 개수(메모리 저장소)와 gRPC PartnerTodoQueryService.GetSettlementDisputeSummary.
// 계획 docs/review/plans/F-07-12-todo.md §2 AC-01·AC-02·AC-07·AC-08, §5, §6. 결정 ADR-0506.
// 정본: docs/features/settlement.md §4.4 '이의 기한'(기한 시각부터 닫힘)·상태 표 NOTIFIED 행, docs/api/proto/peaket/payment/v1/partner_todo.proto,
// docs/api/proto/README.md §2(부르는 쪽 확인·상태 코드).
// 시험 담당이 구현 전에 썼다(ADR-0372). 저장소 메서드 disputeDueSummary와 처리기 모듈 inbound/partner-todo.grpc.ts는 아직 없다.
// - 진짜: MemorySettlementStore(포트를 implements한 짝 가짜, Drizzle 짝은 test-int/partner-todo-settlement.int.test.ts), gRPC 처리기, proto 직렬화.
// - 바꿔 끼운 것: 없다. 처리기는 포트를 열지 않고 함수로 부르며(TA-V08), 응답은 계약 생성물의 직렬화기로 한 번 감았다 푼다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { paymentV1Partnertodo } from '@peaket/contracts/proto';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemorySettlementStore } from '../src/modules/settlement/index.js';
import { type DisputeDueSummaryReader, EMPTY_PROMOTER, EXPECTED, NOW, OTHER_PROMOTER, PROMOTER, seedDisputeCases } from './partner-todo-settlement-contract.js';

const TOKEN = 'f0712todo-payment-token';

type Req = Record<string, unknown>;
type Cb = (e: grpc.ServiceError | null, v?: Req) => void;
type Unary = (call: { request: Req; metadata: grpc.Metadata }, cb: Cb) => void;
type HandlerFactory = (
  deps: { store: DisputeDueSummaryReader; now: () => number },
  onError: (method: string, err: unknown) => void,
  o: { readonly internalToken?: string },
) => Record<string, unknown>;

/** 계약 생성물로 만든 서비스 정의(구현의 로더와 따로, 부르는 쪽 core-svc가 받는 모양) */
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const def = protoLoader.fromJSON(paymentV1Partnertodo as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
// type-escape: grpc.loadPackageDefinition의 반환은 중첩 이름공간이라 타입이 없다(contracts 생성물 형식) F-07-12-todo
const service = (grpc.loadPackageDefinition(def) as unknown as { peaket: { payment: { v1: { PartnerTodoQueryService: grpc.ServiceClientConstructor } } } }).peaket.payment.v1.PartnerTodoQueryService.service;
const method = service.GetSettlementDisputeSummary!;
const wire = (body: Req): Req => method.responseDeserialize(method.responseSerialize(body)) as Req;

const md = (token?: string, caller?: string): grpc.Metadata => {
  const m = new grpc.Metadata();
  if (token !== undefined) m.set('x-peaket-internal-grpc-token', token);
  if (caller !== undefined) m.set('x-peaket-internal-grpc-caller', caller);
  return m;
};
const core = () => md(TOKEN, 'core-svc');

async function loadFactory(): Promise<HandlerFactory> {
  const mod = (await import(/* @vite-ignore */ new URL('../src/modules/settlement/inbound/partner-todo.grpc.ts', import.meta.url).href).catch(() => undefined)) as
    | { partnerTodoQueryHandlers?: HandlerFactory }
    | undefined;
  if (!mod?.partnerTodoQueryHandlers) throw new Error('settlement/inbound/partner-todo.grpc.ts의 partnerTodoQueryHandlers가 없다');
  return mod.partnerTodoQueryHandlers;
}

/** 저장소 호출을 기록하는 감싸기. 값은 진짜 메모리 저장소가 낸다 */
function recording(store: DisputeDueSummaryReader) {
  const calls: string[] = [];
  const wrapped: DisputeDueSummaryReader = {
    disputeDueSummary: (promoterId, now) => {
      calls.push(promoterId);
      return store.disputeDueSummary(promoterId, now);
    },
  };
  return { wrapped, calls };
}

function invoke(h: unknown, request: Req, metadata: grpc.Metadata): Promise<{ err: grpc.ServiceError | null; body: Req | undefined }> {
  if (typeof h !== 'function') return Promise.reject(new Error('GetSettlementDisputeSummary 처리기가 없다'));
  return new Promise((resolve) => (h as Unary)({ request, metadata }, (err, body) => resolve({ err, body })));
}

let store: MemorySettlementStore & Partial<DisputeDueSummaryReader>;

beforeEach(async () => {
  store = new MemorySettlementStore();
  await seedDisputeCases(store);
});

const reader = (): DisputeDueSummaryReader => {
  const s = store as Partial<DisputeDueSummaryReader>;
  if (typeof s.disputeDueSummary !== 'function') throw new Error('MemorySettlementStore.disputeDueSummary가 없다');
  return { disputeDueSummary: (p, n) => s.disputeDueSummary!.call(store, p, n) };
};

describe('F-07-12-todo AC-01·AC-02 정산 이의 기한 개수(메모리 저장소)', () => {
  test('F-07-12-todo AC-01 ① 이의 기간 안 NOTIFIED 2건을 세고 가장 이른 기한을 준다. 지난 기한·NOTIFIED 아닌 상태(CALCULATED·SUPERSEDED·HELD·DISPUTED·CONFIRMED)는 세지 않는다', async () => {
    await expect(reader().disputeDueSummary(PROMOTER, NOW)).resolves.toEqual(EXPECTED.promoter);
  });

  test('F-07-12-todo AC-02 ① 기한 = now + 1ms는 세고 ② 기한 = now는 세지 않는다(기한 시각부터 닫힘)', async () => {
    // now를 1ms 앞당기면 기한 = now였던 줄이 1ms 전이 되어 들어오고, 이른 기한은 그 줄의 기한(옛 now)이다
    const before = new Date(NOW.getTime() - 1);
    await expect(reader().disputeDueSummary(PROMOTER, before)).resolves.toEqual({ dueCount: 3, earliestDueAt: NOW });
    // now를 1ms 늦추면 now+1ms였던 줄이 기한 = now가 되어 빠진다
    const after = new Date(NOW.getTime() + 1);
    await expect(reader().disputeDueSummary(PROMOTER, after)).resolves.toEqual({ dueCount: 1, earliestDueAt: new Date(NOW.getTime() + 2 * 86_400_000) });
  });

  test('F-07-12-todo AC-01 ④ 정산서가 없는 파트너는 0건과 null 기한이다. AC-07 ① 다른 파트너 정산서는 섞이지 않는다', async () => {
    await expect(reader().disputeDueSummary(EMPTY_PROMOTER, NOW)).resolves.toEqual(EXPECTED.empty);
    await expect(reader().disputeDueSummary(OTHER_PROMOTER, NOW)).resolves.toEqual(EXPECTED.other);
  });
});

describe('F-07-12-todo payment gRPC GetSettlementDisputeSummary', () => {
  const NOW_MS = NOW.getTime();

  test('F-07-12-todo AC-01 ⑤ AC-08 ① core-svc가 부르면 개수와 Timestamp 기한만 싣고, 부르는 쪽이 받는 값이 같다', async () => {
    const make = await loadFactory();
    const h = make({ store: reader(), now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    const r = await invoke(h.GetSettlementDisputeSummary, { promoter_id: PROMOTER }, core());
    expect(r.err).toBeNull();
    // AC-08: 개수와 기한 밖 칸(정산서 ID·금액 등)을 싣지 않는다
    expect(Object.keys(r.body ?? {}).sort()).toEqual(['due_count', 'earliest_due_at']);
    expect(wire(r.body!)).toEqual({ due_count: 2, earliest_due_at: { seconds: Math.floor((NOW_MS + 1) / 1000), nanos: ((NOW_MS + 1) % 1000) * 1_000_000 } });
    // 계약의 응답 칸 목록 자체도 둘뿐이다
    const fields = Object.keys((paymentV1Partnertodo as { nested: { peaket: { nested: { payment: { nested: { v1: { nested: Record<string, { fields?: Record<string, unknown> }> } } } } } } }).nested.peaket.nested.payment.nested.v1.nested.GetSettlementDisputeSummaryResponse!.fields ?? {});
    expect(fields.sort()).toEqual(['due_count', 'earliest_due_at']);
  });

  test('F-07-12-todo AC-01 ⑥ 0건이면 due_count 0이고 기한을 비운다', async () => {
    const make = await loadFactory();
    const h = make({ store: reader(), now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    const r = await invoke(h.GetSettlementDisputeSummary, { promoter_id: EMPTY_PROMOTER }, core());
    expect(r.err).toBeNull();
    expect(Object.keys(r.body ?? {}).filter((k) => k !== 'due_count' && k !== 'earliest_due_at')).toEqual([]);
    expect(wire(r.body!)).toEqual({ due_count: 0, earliest_due_at: null });
  });

  test('F-07-12-todo AC-07 ② 내부 토큰이 없거나 틀리면 UNAUTHENTICATED, core-svc 밖 호출자는 PERMISSION_DENIED이고 저장소를 읽지 않는다', async () => {
    const make = await loadFactory();
    const { wrapped, calls } = recording(reader());
    const h = make({ store: wrapped, now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    const missing = await invoke(h.GetSettlementDisputeSummary, { promoter_id: PROMOTER }, md());
    expect(missing.err?.code).toBe(grpc.status.UNAUTHENTICATED);
    const wrong = await invoke(h.GetSettlementDisputeSummary, { promoter_id: PROMOTER }, md('not-the-token', 'core-svc'));
    expect(wrong.err?.code).toBe(grpc.status.UNAUTHENTICATED);
    const ops = await invoke(h.GetSettlementDisputeSummary, { promoter_id: PROMOTER }, md(TOKEN, 'ops-svc'));
    expect(ops.err?.code).toBe(grpc.status.PERMISSION_DENIED);
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-07 ⑦ 내부 토큰은 맞지만 호출자 머리(x-peaket-internal-grpc-caller)가 없으면 PERMISSION_DENIED이고 저장소를 읽지 않는다(시험 리뷰 RV-02)', async () => {
    const make = await loadFactory();
    const { wrapped, calls } = recording(reader());
    const h = make({ store: wrapped, now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    const noCaller = await invoke(h.GetSettlementDisputeSummary, { promoter_id: PROMOTER }, md(TOKEN));
    expect(noCaller.err?.code).toBe(grpc.status.PERMISSION_DENIED);
    expect(noCaller.body ?? null).toBeNull();
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-07 ③ promoter_id가 비었거나 UUID가 아니면 INVALID_ARGUMENT이고 저장소를 읽지 않는다', async () => {
    const make = await loadFactory();
    const { wrapped, calls } = recording(reader());
    const h = make({ store: wrapped, now: () => NOW_MS }, () => {}, { internalToken: TOKEN });
    for (const bad of [{}, { promoter_id: '' }, { promoter_id: 'not-a-uuid' }, { promoter_id: `${PROMOTER}x` }]) {
      const r = await invoke(h.GetSettlementDisputeSummary, bad, core());
      expect(r.err?.code, JSON.stringify(bad)).toBe(grpc.status.INVALID_ARGUMENT);
    }
    expect(calls).toEqual([]);
  });

  test('F-07-12-todo AC-05 ① 저장소가 던지면 INTERNAL 또는 UNAVAILABLE이고 오류 글에 파트너 ID를 싣지 않는다', async () => {
    const make = await loadFactory();
    const errors: string[] = [];
    const broken: DisputeDueSummaryReader = { disputeDueSummary: async () => Promise.reject(new Error('DB 연결 실패')) };
    const h = make({ store: broken, now: () => NOW_MS }, (m) => errors.push(m), { internalToken: TOKEN });
    const r = await invoke(h.GetSettlementDisputeSummary, { promoter_id: PROMOTER }, core());
    expect([grpc.status.INTERNAL, grpc.status.UNAVAILABLE]).toContain(r.err?.code);
    expect(JSON.stringify(r.err)).not.toContain(PROMOTER);
    expect(errors).toEqual(['GetSettlementDisputeSummary']);
  });
});
