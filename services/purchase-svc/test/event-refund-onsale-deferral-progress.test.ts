// R-T53 ⑪ 온세일 미룸을 관제 진행률(GetEventRefundJob)에 싣는다(F-07-15-defer, 계획 docs/review/plans/F-07-15-defer.md §3.1).
// 정본: docs/features/transfer-refund.md §5 '온세일 윈도우 미루기'의 '관제 진행률에 싣기'·§11 R-T53 ⑪, ADR-0404 결정 4·6, ADR-0442.
// 미룸은 시험이 손으로 넣지 않는다: 실제 EventRefundService가 실제 판정(@peaket/onsale-window)으로 남긴다.
// 바꾸는 것은 경계뿐이다: 시계(주입 nowMs), core-svc 온세일 일정 원천(포트 OnsaleOpensSource 짝 가짜), 결제사 취소기(기록만), 저장소는 짝 가짜 MemoryEventRefundStore.
// 답은 계약 설명자(@peaket/contracts/proto purchaseV1Refund)로 만든 실제 gRPC 서버·클라이언트로 직렬화해 읽는다.
// 처리기 객체만 보면 proto에 칸이 없거나 이름이 틀려도 초록이므로, 직렬화가 칸을 지우는 것이 기준 트리의 실패 까닭이다.
// 기준 트리(a12de6806 위 1b44bd26b): refund.proto GetEventRefundJobResponse에 onsale_deferred_since·until이 없어 '싣는다' 단언이 실패한다.
// '싣지 않는다' 쪽(P2 정각·P3·P5·P6)은 기준 트리에서도 통과할 수 있다(회귀 고정용).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Refund } from '@peaket/contracts/proto';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryEventRefundAttemptStore, MemoryEventRefundStore } from '../src/modules/refund/adapters/memory-event-refund-store.js';
import { CachedOnsaleCalendar } from '../src/modules/refund/application/onsale-calendar.js';
import { EventRefundService } from '../src/modules/refund/application/event-refund-service.js';
import type { EventRefundCanceller, OnsaleOpensSource } from '../src/modules/refund/domain/event-refund-ports.js';
import type { EventRefundTarget, RefundPgProvider } from '../src/modules/refund/domain/event-refund.js';
import type { OnsaleDeferral, OnsaleOpen } from '../src/modules/refund/domain/onsale-deferral.js';
import { EventRefundGrpcController } from '../src/modules/refund/inbound/event-refund.grpc.js';

const MIN = 60_000;
const DAY = 86_400_000;
const T = Date.parse('2026-12-05T11:00:00.000Z');
const id = (n: number) => `0194f150-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const EVENT = id(0xe1);
const OTHER = id(0xa1);
const REQUEST = id(0x1);

const target = (n: number, pg: RefundPgProvider = 'TOSS'): EventRefundTarget => ({
  orderId: id(0x100000 + n),
  ticketId: id(0x200000 + n),
  seatId: `seat-${n}`,
  payerAccountId: id(7),
  ticketPrice: 52_000,
  bookedAtMs: T - DAY,
  saleEndsAtMs: T + 7 * DAY,
  pg,
});

/** core-svc 온세일 일정 원천의 짝 가짜(포트 OnsaleOpensSource, event-refund-onsale-deferral.test.ts와 같은 꼴). 읽은 범위를 남긴다 */
class FakeOnsaleOpens implements OnsaleOpensSource {
  opens: OnsaleOpen[] = [];
  readonly reads: { fromMs: number; untilMs: number }[] = [];
  async opensBetween(fromMs: number, untilMs: number): Promise<readonly OnsaleOpen[]> {
    this.reads.push({ fromMs, untilMs });
    return this.opens.filter((o) => o.opensAtMs >= fromMs && o.opensAtMs < untilMs);
  }
}

/** 미룸 칸 쓰기를 세는 통과 감시: 진짜 메모리 저장소의 markOnsaleDeferral을 그대로 부르고 횟수만 센다 */
class CountingStore extends MemoryEventRefundStore {
  marks = 0;
  override async markOnsaleDeferral(requestId: string, deferral: OnsaleDeferral | undefined): Promise<void> {
    this.marks++;
    return super.markOnsaleDeferral(requestId, deferral);
  }
}

const OPTS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
// type-escape: 계약 설명자에서 동적으로 읽은 gRPC 패키지의 모양은 타입에 없다(같은 꼴 services/ops-svc/test/grpc-event-refunds.test.ts) F-07-15-defer
const RefundService = (grpc.loadPackageDefinition(protoLoader.fromJSON(purchaseV1Refund as Parameters<typeof protoLoader.fromJSON>[0], OPTS)) as unknown as {
  peaket: { purchase: { v1: { EventRefundService: grpc.ServiceClientConstructor } } };
}).peaket.purchase.v1.EventRefundService;

const opened: { server: grpc.Server; client: grpc.Client }[] = [];
afterEach(() => {
  for (const o of opened.splice(0)) {
    o.client.close();
    o.server.forceShutdown();
  }
});

type Answer = Record<string, unknown>;

/** 처리기를 계약 설명자 서버에 붙이고, 같은 설명자의 직렬화로 GetEventRefundJob을 부르는 클라이언트를 돌려준다 */
// real-time: proto 직렬화를 실제로 거쳐야 칸 없음이 드러난다(메모리 전송이 없다). 127.0.0.1의 빈 포트만 쓴다 F-07-15-defer
async function serve(handlers: grpc.UntypedServiceImplementation): Promise<(requestId: string) => Promise<Answer>> {
  const server = new grpc.Server();
  server.addService(RefundService.service, handlers);
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const client = new grpc.Client(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
  opened.push({ server, client });
  const m = RefundService.service.GetEventRefundJob!;
  return (requestId) =>
    new Promise<Answer>((resolve, reject) => {
      client.makeUnaryRequest(m.path, m.requestSerialize, m.responseDeserialize, { job_id: requestId }, (e: grpc.ServiceError | null, v?: Answer) => (e ? reject(e) : resolve(v ?? {})));
    });
}

function world(o: { targets: EventRefundTarget[]; nowMs: number; firstBatch?: number; batchSize?: number }) {
  let now = o.nowMs;
  const clock = () => now;
  const store = new CountingStore();
  const attempts = new MemoryEventRefundAttemptStore();
  const source = new FakeOnsaleOpens();
  const calls: { ticketId: string; atMs: number }[] = [];
  const canceller: EventRefundCanceller = {
    cancel: async (t) => {
      calls.push({ ticketId: t.ticketId, atMs: now });
      return { status: 'REFUNDED' };
    },
  };
  const service = new EventRefundService({
    store,
    targets: { list: async () => o.targets },
    canceller,
    attempts,
    onsaleCalendar: new CachedOnsaleCalendar({ source }),
    nowMs: clock,
    deadlineMs: () => now + 5_000,
    concurrency: 1,
    firstBatch: o.firstBatch ?? 100,
    batchSize: o.batchSize ?? 100,
  });
  const start = () => service.start({ eventId: EVENT, requestId: REQUEST, fault: 'FORCE_MAJEURE', ruledBy: 'commander-1', confirmedBy: 'operator-2' });
  return {
    store,
    source,
    calls,
    service,
    start,
    /** 같은 서비스·같은 시계로 만든 실제 gRPC 처리기(start.ts와 같은 조립: nowMs를 넘긴다) */
    job: () => serve(new EventRefundGrpcController(service, { nowMs: clock }).handlers()),
    at: (ms: number) => {
      now = ms;
    },
  };
}

/** proto Timestamp(longs Number)를 ms로. 칸이 없거나(기준 트리) 비었으면(proto3 기본값 null) undefined */
const msOf = (v: unknown): number | undefined => {
  if (typeof v !== 'object' || v === null) return undefined;
  const t = v as { seconds?: unknown; nanos?: unknown };
  return Number(t.seconds) * 1000 + Math.floor(Number(t.nanos) / 1_000_000);
};
const DEFERRAL_KEYS = ['onsale_deferred_since', 'onsale_deferred_until'] as const;
const withoutDeferral = (a: Answer): Answer => Object.fromEntries(Object.entries(a).filter(([k]) => !(DEFERRAL_KEYS as readonly string[]).includes(k)));
/** 두 칸이 다 없는가(기준 트리에는 키가 없고, 구현 뒤 비운 message 칸은 defaults로 null이다) */
const expectNoDeferral = (a: Answer) => {
  expect(msOf(a.onsale_deferred_since)).toBeUndefined();
  expect(msOf(a.onsale_deferred_until)).toBeUndefined();
};

describe('R-T53 ⑪ 지금 미루는 중인 요청의 GetEventRefundJob은 미룸 두 칸을 싣는다', () => {
  test('R-T53 ⑪ 다른 회차의 대형 오픈 창 안(T−5분)에 확정해 미룬 RUNNING 요청의 GetEventRefundJob 답은 onsale_deferred_since(T−5분)·until(T+60분)을 싣는다', async () => {
    // 미룸 시작에 ms 몫(250)을 두어 Timestamp nanos 변환까지 본다
    const w = world({ targets: [target(1), target(2), target(3, 'PORTONE')], nowMs: T - 5 * MIN + 250 });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    const started = await w.start();
    expect(started.status).toBe('RUNNING');
    // 실제 판정이 남긴 미룸(시험이 넣지 않았다)
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN + 250, untilMs: T + 60 * MIN });

    w.at(T);
    const get = await w.job();
    const a = await get(REQUEST);
    expect(a.state).toBe('REFUND_JOB_STATE_RUNNING');
    expect(a.onsale_deferred_since).toEqual({ seconds: Date.parse('2026-12-05T10:55:00.000Z') / 1000, nanos: 250_000_000 });
    expect(a.onsale_deferred_until).toEqual({ seconds: Date.parse('2026-12-05T12:00:00.000Z') / 1000, nanos: 0 });
    expect(w.calls).toEqual([]);
  });

  test('R-T53 ⑪ 신청 창이 열린 연기(REFUND_WINDOW) 요청도 창 안에서 신청을 받아 미루면 다시 볼 시각 −1ms까지 두 칸을 싣고 그 시각 정각부터는 싣지 않는다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T - 30 * MIN });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'MEDIUM' }];
    await w.service.start({
      eventId: EVENT,
      requestId: REQUEST,
      fault: 'FORCE_MAJEURE',
      ruledBy: 'commander-1',
      confirmedBy: 'operator-2',
      kind: 'POSTPONE',
      postponedToMs: T + 30 * DAY,
      refundWindowClosesAtMs: T + 7 * DAY,
    });
    w.at(T - 5 * MIN);
    const applied = await w.service.apply({ requestId: REQUEST, ticketId: target(1).ticketId });
    expect(applied.status).toBe('REFUND_WINDOW');
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });

    const get = await w.job();
    const a = await get(REQUEST);
    expect(a.state).toBe('REFUND_JOB_STATE_REFUND_WINDOW');
    expect(msOf(a.onsale_deferred_since)).toBe(T - 5 * MIN);
    expect(msOf(a.onsale_deferred_until)).toBe(T + 60 * MIN);

    // RV-01: REFUND_WINDOW에도 같은 경계를 건다. 실행기 틱을 돌리지 않고 시계만 옮기므로 상태·저장 미룸은 그대로다
    w.at(T + 60 * MIN - 1);
    const before = await get(REQUEST);
    expect(before.state).toBe('REFUND_JOB_STATE_REFUND_WINDOW');
    expect(msOf(before.onsale_deferred_since)).toBe(T - 5 * MIN);
    expect(msOf(before.onsale_deferred_until)).toBe(T + 60 * MIN);

    w.at(T + 60 * MIN);
    const at = await get(REQUEST);
    expect(at.state).toBe('REFUND_JOB_STATE_REFUND_WINDOW');
    expectNoDeferral(at);
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });
    expect(withoutDeferral(at)).toEqual(withoutDeferral(before));
    expect(w.calls).toEqual([]);
  });
});

describe('R-T53 ⑪ 다시 볼 시각 경계', () => {
  test('R-T53 ⑪ 다시 볼 시각 −1ms에는 싣고 그 시각부터는 싣지 않으며 다른 진행 칸은 그대로다', async () => {
    const w = world({ targets: [target(1), target(2), target(3, 'PORTONE')], nowMs: T - 5 * MIN });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    await w.start();
    const get = await w.job();

    w.at(T + 60 * MIN - 1);
    const before = await get(REQUEST);
    expect(msOf(before.onsale_deferred_since)).toBe(T - 5 * MIN);
    expect(msOf(before.onsale_deferred_until)).toBe(T + 60 * MIN);

    w.at(T + 60 * MIN);
    const at = await get(REQUEST);
    expectNoDeferral(at);
    // 실행기 틱을 돌리지 않았으므로 기록은 그대로 남아 있다(보일지는 서버 시계로만 가른다)
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });

    // 진행률·결제사별 몫·최근 5분·상태 칸은 두 때가 같다
    expect(withoutDeferral(at)).toEqual(withoutDeferral(before));
    expect(at).toMatchObject({ state: 'REFUND_JOB_STATE_RUNNING', total_orders: 3, done_orders: 0, failed_orders: 0 });
    expect(w.calls).toEqual([]);
  });

  test('R-T53 ⑪ 70분 상한에 닿아 미룸 기록이 남은 채 보내는 동안에는 싣지 않는다', async () => {
    // R-T53 ⑦과 같은 일정: 대형 오픈이 50분마다 이어져 창이 끊기지 않는다. 한 틱에 1장씩 보내 상한 뒤에도 RUNNING이 이어진다
    const w = world({ targets: [target(1), target(2), target(3)], nowMs: T - 10 * MIN, batchSize: 1 });
    w.source.opens = Array.from({ length: 6 }, (_, k) => ({ eventId: id(0xb0 + k), opensAtMs: T + k * 50 * MIN, scale: 'LARGE' as const }));
    await w.start();
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 10 * MIN, untilMs: T + 60 * MIN });

    w.at(T + 60 * MIN);
    await w.service.runDue();
    expect(w.calls.map((c) => c.atMs)).toEqual([T + 60 * MIN]);
    // 상한에 닿으면 기록을 지우지 않고 보낸다(ADR-0404 결정 4)
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 10 * MIN, untilMs: T + 60 * MIN });

    w.at(T + 61 * MIN);
    const a = await (await w.job())(REQUEST);
    expect(a.state).toBe('REFUND_JOB_STATE_RUNNING');
    expect(a.done_orders).toBe(1);
    expectNoDeferral(a);
  });
});

describe('R-T53 ⑪ 멈춤·재개', () => {
  test('R-T53 ⑪ 미룬 채 수동 일시정지하면 싣지 않고, 창 안에서 재개해 RUNNING이 되면 다시 싣는다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T - 5 * MIN });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    await w.start();
    const get = await w.job();

    w.at(T);
    const paused = await w.service.pause({ requestId: REQUEST, reason: '확인' });
    expect(paused.status).toBe('PAUSED');
    // 멈춰도 기록은 남는다(다시 볼 시각도 아직 뒤다): 싣지 않는 까닭은 상태뿐이다
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });
    const whilePaused = await get(REQUEST);
    expect(whilePaused.state).toBe('REFUND_JOB_STATE_PAUSED');
    expectNoDeferral(whilePaused);

    w.at(T + MIN);
    const resumed = await w.service.resume({ requestId: REQUEST, reason: '재개' });
    expect(resumed.status).toBe('RUNNING');
    const after = await get(REQUEST);
    expect(after.state).toBe('REFUND_JOB_STATE_RUNNING');
    expect(msOf(after.onsale_deferred_since)).toBe(T - 5 * MIN);
    expect(msOf(after.onsale_deferred_until)).toBe(T + 60 * MIN);
    expect(w.calls).toEqual([]);
  });
});

describe('R-T53 ⑪ 미룸 없음·끝남', () => {
  test('R-T53 ⑪ 미룸이 없거나 COMPLETED면 두 칸이 없다', async () => {
    // 소형 회차의 오픈 중 확정: 미루지 않고 바로 끝난다
    const small = world({ targets: [target(1), target(2)], nowMs: T });
    small.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'SMALL' }];
    expect((await small.start()).status).toBe('COMPLETED');
    const s = await (await small.job())(REQUEST);
    expect(s.state).toBe('REFUND_JOB_STATE_COMPLETED');
    expectNoDeferral(s);

    // 창 밖(T−11분) 확정: 미룸 기록 없이 보낸다
    const outside = world({ targets: [target(1), target(2)], nowMs: T - 11 * MIN });
    outside.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    expect((await outside.start()).status).toBe('COMPLETED');
    expect(outside.store.requests.get(REQUEST)?.onsaleDeferral).toBeUndefined();
    expectNoDeferral(await (await outside.job())(REQUEST));

    // 미룬 요청이 끝 다음 틱에 모두 보내 COMPLETED가 되면 없다
    const ended = world({ targets: [target(1), target(2)], nowMs: T - 5 * MIN });
    ended.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    await ended.start();
    ended.at(T + 60 * MIN);
    await ended.service.runDue();
    const e = await (await ended.job())(REQUEST);
    expect(e.state).toBe('REFUND_JOB_STATE_COMPLETED');
    expect(e.done_orders).toBe(2);
    expectNoDeferral(e);
  });
});

describe('R-T53 ⑪ 읽기는 미룸 기록을 바꾸지 않는다', () => {
  test('R-T53 ⑪ GetEventRefundJob을 불러도 미룸 기록을 쓰지 않고 결제사를 부르지 않는다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T - 5 * MIN });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    await w.start();
    const marksBefore = w.store.marks;
    const readsBefore = w.source.reads.length;
    expect(marksBefore).toBeGreaterThanOrEqual(1);
    const get = await w.job();

    // 창 안·다시 볼 시각 정각·그 뒤에 읽는다. 지난 미룸을 읽어도 지우지 않는다(지우는 것은 실행기 틱의 몫)
    for (const at of [T, T + 60 * MIN - 1, T + 60 * MIN, T + 90 * MIN]) {
      w.at(at);
      await get(REQUEST);
    }
    expect(w.store.marks).toBe(marksBefore);
    expect(w.source.reads).toHaveLength(readsBefore);
    expect(w.calls).toEqual([]);
    expect(w.store.requests.get(REQUEST)?.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });
  });
});
