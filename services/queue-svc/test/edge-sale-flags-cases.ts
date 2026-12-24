// 엣지 매진 표시 맞추기 사례(docs/features/queue-admission.md §4 '엣지 매진 표시와 좌석 수 칸의 첫 구현', docs/infra.md §4.1 '엣지 매진 응답', ADR-0219, Q-T63 ①~⑤·⑦).
// 한 회차의 거절과 먼 판매 종료가 다른 회차를 막지 않는 것(Q-T71 ⑫, ADR-0456 결정 10)도 여기서 본다.
// 저장소만 바꿔 같은 사례를 두 번 돌린다(Q-T71 ⑩, ADR-0456): 시험 대역(test/edge-sale-flags.test.ts)과
// 실제 어댑터(test/edge-writer.test.ts, 흉내 Lambda → 실제 쓰기 함수 → 흉내 저장소). 대역이 실제와 다르게 움직이면 여기서 갈린다.
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { saleEndOf } from '../src/modules/entry/domain/queue.js';
import * as sale from '../src/modules/sale/index.js';
import {
  ApplySaleChange,
  EDGE_FLAG_RESYNC_BATCH,
  EDGE_FLAG_RESYNC_MS,
  type EdgeFlagEntry,
  EdgeFlagsUnavailable,
  type EdgeSaleFlag,
  type EdgeSaleFlags,
  edgeFlagEntry,
  MemorySaleStates,
  SALE_STATE_FALLBACK_TTL_MS,
  type SaleChange,
} from '../src/modules/sale/index.js';
import { saleEvent } from './sale-state-cases.js';
import { newEvent, openSchedule } from './support.js';

/** 사례가 쓰는 지금. 실제 쓰기 함수도 이 시각으로 만료를 본다 */
export const NOW = Date.UTC(2026, 10, 6, 1, 0, 0);
const DAY = 86_400_000;
/** NOW에 쓰는 만료의 한도: 지금 + 399일이 든 날의 0시(UTC)(ADR-0456 결정 10) */
export const EXPIRY_CAP_AT_NOW = Date.UTC(2027, 11, 10);

export type RejectReason = 'request' | 'key' | 'value' | 'expiry' | 'version_jump' | 'unknown';
type RejectedError = Error & { readonly reason: RejectReason };
type RejectedClass = new (reason: RejectReason) => RejectedError;
// type-escape: 구현 전에는 이 이름이 없어 시험 파일이 타입 검사를 지나지 못한다 HOT-012
const added = sale as unknown as { EdgeFlagRejected?: RejectedClass };

/** 거절 오류의 클래스(계획 §10.1). 없으면 까닭을 적어 던진다 */
export function edgeFlagRejectedClass(): RejectedClass {
  if (!added.EdgeFlagRejected) throw new Error('구현 없음: src/modules/sale/index.ts가 EdgeFlagRejected를 내놓지 않는다');
  return added.EdgeFlagRejected;
}
/** 대역이 거절할 때 던질 오류. 구현 전에는 지금 어댑터가 던지는 것을 던져, 결함을 그대로 재현한다 */
export const rejection = (reason: RejectReason): Error => (added.EdgeFlagRejected ? new added.EdgeFlagRejected(reason) : new EdgeFlagsUnavailable(new Error('쓰기 함수 호출 결과: rejected')));

/** 저장소 하나와 사례가 쓰는 손잡이. MemoryEdgeSaleFlags가 이 모양이고, 흉내 서버 쪽은 같은 뜻의 손잡이를 흉내 서버에 건다 */
export interface EdgeStore extends EdgeSaleFlags {
  /** WRITTEN으로 끝난 쓰기(차례대로) */
  readonly writes: readonly EdgeFlagEntry[];
  /** 값이 있으면 쓰기마다 실패한다 */
  failWith: unknown;
  /** 참이면 쓰기가 끝나지 않는다 */
  hang: boolean;
  /** 쓰기를 받을 때 부른다 */
  onPut: ((e: EdgeFlagEntry) => void) | undefined;
  /** 다음 쓰기 하나를 release까지 잡아 둔다. 판 비교는 놓인 뒤에 한다 */
  gate(): { entered: Promise<void>; release(): void };
  /** 이 회차의 쓰기만 까닭과 함께 거절한다(저장하지 않는다). null이면 푼다 */
  rejectFor(eventId: string, reason: RejectReason | null): void;
  flagOf(eventId: string): EdgeSaleFlag | null;
  deleteForTest(eventId: string): void;
  overwriteForTest(eventId: string, f: EdgeSaleFlag): void;
}

export async function edgeWorld<E extends EdgeStore>(edge: E, o: { withSchedule?: boolean; edgeDeadlineMs?: number; breaker?: 'default' } = {}) {
  const switches = { paused: false };
  const clock = fakeClock({ now: NOW });
  const states = new MemorySaleStates();
  const schedules = new MemoryEventSchedules();
  const eventId = newEvent();
  const schedule = openSchedule(NOW);
  if (o.withSchedule !== false) await schedules.set(eventId, schedule);
  const warnings: { obj: object; msg?: string }[] = [];
  const failed: number[] = [];
  const unsynced: Record<'on' | 'off', number> = { on: 0, off: 0 };
  const ahead = { n: 0 };
  // 지표 저장소는 차단기를 보는 사례에만 둔다
  const registry = o.breaker === 'default' ? new PlatformMetrics('queue-svc').registry : undefined;
  const apply = new ApplySaleChange(states, schedules, clock, {
    edge,
    logger: { warn: (obj, msg) => void warnings.push({ obj, ...(msg ? { msg } : {}) }) },
    signals: { failed: () => void failed.push(1), unsynced: (want, n) => void (unsynced[want] = n), ahead: (n) => void (ahead.n = n) },
    paused: () => switches.paused,
    ...(registry ? { registry } : {}),
    // 차단기는 그것을 보는 사례에서만 운영 값으로 둔다(다른 사례의 실패 셈이 차단기를 열지 않게)
    ...(o.breaker === 'default' ? {} : { breaker: { minCalls: 1_000 } }),
    ...(o.edgeDeadlineMs !== undefined ? { edgeDeadlineMs: o.edgeDeadlineMs } : {}),
  });
  /** 엣지 차단기 상태 지표(0 닫힘, 1 반 열림, 2 열림) */
  const breakerState = async (): Promise<number> => {
    const line = /^circuit_breaker_state\{([^}]*dependency="edge-kvs"[^}]*)\} (\d+)$/m.exec((await registry?.metrics()) ?? '');
    if (!line) throw new Error('엣지 차단기의 상태 지표가 없다(breaker: default일 때만 있다)');
    return Number(line[2]);
  };
  /** 판매 종료가 untilMs인 회차를 하나 더 둔다 */
  const addEvent = async (untilMs: number): Promise<string> => {
    const id = newEvent();
    // 판매 종료는 공연 하루 전이다
    await schedules.set(id, openSchedule(NOW, { startsAtMs: untilMs + DAY }));
    return id;
  };
  /** 지금부터 저장소가 받은 그 회차의 쓰기 수(거절·실패도 센다) */
  const countPuts = (id: string): { readonly n: number } => {
    const seen = { n: 0 };
    edge.onPut = (e) => void (e.key === `sale:${id}` && seen.n++);
    return seen;
  };
  return { clock, states, schedules, edge, eventId, schedule, apply, warnings, failed, unsynced, ahead, switches, breakerState, addEvent, countPuts };
}

export interface EdgeStage {
  /** 사례마다 새 저장소. now는 저장소 쪽(쓰기 함수)이 보는 시계다(기본은 NOW에 멈춘 시계) */
  make(o?: { now?: () => number }): Promise<EdgeStore>;
  /** 무응답을 흉내 내는 사례의 짧은 마감(흉내 서버는 HTTP 왕복이 있어 대역보다 길다) */
  shortDeadlineMs: number;
}

/** tag는 시험 이름 앞에 붙인다(장부가 이름으로 찾는다) */
export function edgeSaleFlagsCases(label: string, tag: string, stage: EdgeStage) {
  describe(label, () => {
    test(`${tag}Q-T54 ① Q-T63①_매진판이면_엣지켬이notice의SOLD_OUT쓰기보다먼저다(POL-015의차례)`, async () => {
      const w = await edgeWorld(await stage.make());
      const order: string[] = [];
      const apply = w.states.apply.bind(w.states);
      w.states.apply = async (c: SaleChange) => {
        order.push(`notice:${c.state}`);
        return apply(c);
      };
      w.edge.onPut = (e) => order.push(`edge:${JSON.parse(e.value).soldOut}`);
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 3, available: 0 }));
      expect(order).toEqual(['edge:true', 'notice:SOLD_OUT']);
      expect(w.edge.flagOf(w.eventId)).toEqual({ soldOut: true, version: 3, expireAtMs: saleEndOf(w.schedule) });
      // 매진이 아닌 판은 notice를 먼저 쓰고 그 판으로 맞춘다
      order.length = 0;
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 4 }));
      expect(order).toEqual(['notice:ON_SALE', 'edge:false']);
    });

    test(`${tag}Q-T63②_매진풀림과판매종료는끔이고_끈값도판번호와함께남긴다(지우지않는다)`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 }));
      expect(w.edge.flagOf(w.eventId)).toEqual({ soldOut: false, version: 2, expireAtMs: saleEndOf(w.schedule) });
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 3 }));
      await w.apply.run(saleEvent(w.eventId, { status: 'ENDED', previousStatus: 'SOLD_OUT', version: 4 }));
      expect(w.edge.flagOf(w.eventId)).toEqual({ soldOut: false, version: 4, expireAtMs: saleEndOf(w.schedule) });
      // 일시 매진·판매 중도 끔이다
      const o = await edgeWorld(await stage.make());
      await o.apply.run(saleEvent(o.eventId, { status: 'ALL_HELD', version: 1 }));
      expect(o.edge.flagOf(o.eventId)).toMatchObject({ soldOut: false, version: 1 });
    });

    test(`${tag}Q-T63②_일정사본이없으면_엣지값의만료는지금+2일[가정]이다(notice의대체수명과같다)`, async () => {
      const w = await edgeWorld(await stage.make(), { withSchedule: false });
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      expect(w.edge.flagOf(w.eventId)).toEqual({ soldOut: true, version: 1, expireAtMs: NOW + SALE_STATE_FALLBACK_TTL_MS });
    });

    test(`${tag}[ASVS v5.0.0-15.4.2] Q-T63③_저장된판보다작은판은엣지를바꾸지않고_같은판의다시내기는60초[가정]안에다시쓰지않으며_60초가지나면다시쓴다`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 7 }));
      expect(w.edge.writes).toHaveLength(1);
      // 같은 판의 다시 내기(5초마다): 파드가 마지막으로 쓴 값과 같아 쓰지 않는다
      for (let i = 0; i < 5; i++) {
        w.clock.advance(5_000);
        await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 7 }));
      }
      expect(w.edge.writes).toHaveLength(1);
      // 다른 파드가 그 사이 옛 값을 덮었다(재조정 동안 겹침). 60초가 지나면 다시 써서 바로잡는다
      w.edge.overwriteForTest(w.eventId, { soldOut: false, version: 7, expireAtMs: saleEndOf(w.schedule) });
      w.clock.advance(EDGE_FLAG_RESYNC_MS);
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 7 }));
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 7 });
    });

    test(`${tag}시험대역은실제어댑터(HOT-012)처럼_저장된판보다작은판을쓰지않고NEWER_STORED를돌려주며_sale:이아닌키를받지않는다`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 7 }));
      expect(await w.edge.put(edgeFlagEntry(w.eventId, { soldOut: false, version: 6, expireAtMs: 1 }))).toBe('NEWER_STORED');
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 7 });
      expect(await w.edge.put(edgeFlagEntry(w.eventId, { soldOut: true, version: 7, expireAtMs: 1 }))).toBe('WRITTEN');
      await expect(w.edge.put({ key: 'kid:1', value: '{}', version: 1 })).rejects.toBeInstanceOf(RangeError);
    });

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T63④_엣지쓰기가실패해도던지지않고notice는쓰며_맞추지못한회차수가남고_다음사건에서맞추면0이다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('저장소가 답하지 않는다'));
      expect(await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }))).toEqual({ kind: 'APPLIED', soldOutLastSeq: 0 });
      expect(w.states.noticeOf(w.eventId)).toMatchObject({ saleState: 'SOLD_OUT', saleVersion: '1' });
      expect(w.edge.flagOf(w.eventId)).toBeNull();
      // 먼저 켜기와 쓴 뒤 맞추기가 모두 실패했다
      expect(w.failed.length).toBe(2);
      expect(w.unsynced).toEqual({ on: 1, off: 0 });
      // 경고에는 회차·켬끔·오류 요약만 싣는다
      expect(w.warnings.length).toBeGreaterThan(0);
      expect(w.warnings[0]!.obj).toMatchObject({ eventId: w.eventId, want: 'on' });
      // 내는 쪽이 같은 판을 다시 냈다(5초 뒤): 이번에는 맞춘다
      w.edge.failWith = null;
      w.clock.advance(5_000);
      expect(await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }))).toEqual({ kind: 'STALE' });
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 1 });
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T63④_엣지쓰기가마감(2초[가정])안에끝나지않으면실패로보고_notice는그대로쓴다`, async () => {
      const w = await edgeWorld(await stage.make(), { edgeDeadlineMs: stage.shortDeadlineMs });
      w.edge.hang = true;
      const started = Date.now();
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 1 }));
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(w.states.noticeOf(w.eventId)).toMatchObject({ saleState: 'ON_SALE' });
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
    });

    test(`${tag}Q-T63④_끔을맞추지못한회차는want=off로세고_그회차의만료(판매종료)가지나면셈에서뺀다`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 }));
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      // 판매 종료가 지난 뒤 다른 회차의 사건을 처리하면 지난 회차는 셈에서 빠진다(엣지도 지난 값을 무시한다)
      w.clock.advance(saleEndOf(w.schedule) - NOW + 1);
      w.edge.failWith = null;
      const other = newEvent();
      await w.apply.run(saleEvent(other, { status: 'ON_SALE', version: 1 }));
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}대기열Redis일시장애로notice를못쓰면_먼저켠엣지는그대로두고던져(일시실패)다시하며_다시할때는같은값을쓰지않는다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.states.failNext = new Error('notice를 쓰지 못했다');
      await expect(w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }))).rejects.toThrow('notice를 쓰지 못했다');
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 1 });
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      expect(w.edge.writes).toHaveLength(1);
      expect(w.states.noticeOf(w.eventId)).toMatchObject({ saleState: 'SOLD_OUT' });
    });

    test(`${tag}Q-T63⑤_엣지에는sale:{회차ID}키만쓰고_값은soldOut·version·expireAtMs세칸의JSON이다(docs/infra.md §4.1)`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 2 }));
      expect(w.edge.writes.length).toBeGreaterThan(0);
      for (const x of w.edge.writes) {
        expect(x.key).toBe(`sale:${w.eventId}`);
        expect(Object.keys(JSON.parse(x.value)).sort()).toEqual(['expireAtMs', 'soldOut', 'version']);
        expect(Buffer.byteLength(x.key)).toBeLessThanOrEqual(512);
        expect(Buffer.byteLength(x.value)).toBeLessThanOrEqual(1024);
      }
    });

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T63④_파드안다시맞추기(5초[가정])는맞추지못한회차를notice의지금판으로다시써_저장소가살아나면다음사건없이도셈이0이다(다른파드로넘어간회차포함)`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 }));
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      // 저장소가 아직 안 되면 다시 맞추기도 실패하고 셈이 남는다(실제로 맞지 않는다)
      await w.apply.edgeSync!.tick();
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      // 그 사이 파티션이 다른 파드로 넘어가 그 파드가 끔을 썼다. 이 파드에는 그 회차의 사건이 더 오지 않는다
      w.edge.failWith = null;
      w.edge.overwriteForTest(w.eventId, { soldOut: false, version: 2, expireAtMs: saleEndOf(w.schedule) });
      await w.apply.edgeSync!.tick();
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: false, version: 2 });
      // 이 파드 혼자 남아 있어도 같다: 저장소가 살아나면 notice의 지금 판(끔 2)을 쓴다
      const v = await edgeWorld(await stage.make());
      await v.apply.run(saleEvent(v.eventId, { status: 'SOLD_OUT', version: 1 }));
      v.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await v.apply.run(saleEvent(v.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 }));
      v.edge.failWith = null;
      await v.apply.edgeSync!.tick();
      expect(v.edge.flagOf(v.eventId)).toMatchObject({ soldOut: false, version: 2 });
      expect(v.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}Q-T63④_notice가사라진회차(수명이끝남)는다시맞출것이없어_셈에서뺀다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 1 }));
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      w.states.dropNoticeForTest(w.eventId);
      await w.apply.edgeSync!.tick();
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}Q-T63③_엣지에notice보다큰판이저장돼있으면(꾸민값·잃은notice)_조용히넘기지않고앞선회차수로센다_notice가따라오면0이다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.edge.overwriteForTest(w.eventId, { soldOut: true, version: 1_000_000, expireAtMs: saleEndOf(w.schedule) });
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 3 }));
      // 엣지는 판매 중인 회차를 매진으로 막고 있다. 바꾸지 못하므로 따로 센다(경보, 손으로 지운다)
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 1_000_000 });
      expect(w.ahead.n).toBe(1);
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
      expect(w.warnings.some((x) => (x.obj as { stored?: string }).stored === 'newer')).toBe(true);
      // 다시 맞추기도 같은 판으로는 바꾸지 못해 셈이 남는다
      await w.apply.edgeSync!.tick();
      expect(w.ahead.n).toBe(1);
      // 운영자가 엣지 값을 지운 뒤 다시 맞추기가 notice의 판을 쓰면 0이다
      w.edge.deleteForTest(w.eventId);
      await w.apply.edgeSync!.tick();
      expect(w.ahead.n).toBe(0);
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: false, version: 3 });
    });

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T63④_엣지가계속실패하면차단기가열려_다음사건은엣지를부르지않고마감없이바로notice를쓴다`, async () => {
      const w = await edgeWorld(await stage.make(), { edgeDeadlineMs: stage.shortDeadlineMs, breaker: 'default' });
      w.edge.hang = true;
      let calls = 0;
      w.edge.onPut = () => void calls++;
      for (let v = 1; v <= 3; v++) await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: v }));
      expect(calls).toBe(3);
      const started = Date.now();
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 4 }));
      expect(Date.now() - started).toBeLessThan(stage.shortDeadlineMs - 5);
      expect(calls).toBe(3);
      expect(w.states.noticeOf(w.eventId)).toMatchObject({ saleState: 'SOLD_OUT', saleVersion: '4' });
      expect(w.unsynced).toEqual({ on: 1, off: 0 });
      w.apply.edgeSync!.stop();
    });

    // 재검토(2026-11-06): 처리기와 다시 맞추기가 엇갈리는 차례, 가짜 앞선 판, 돌아가며 보기, 다시 맞출 때의 만료, 멈춤 스위치 값
    test(`${tag}[ASVS v5.0.0-15.4.2] Q-T63④ Q-T63⑦_다시맞추기가옛판N을쓰는동안처리기의N+1쓰기가실패하면_N쓰기가끝나도N+1을맞추지못한기록은남는다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 2 }));
      w.edge.failWith = null;
      // 다시 맞추기가 notice 2를 읽고 쓰는 중(저장소가 아직 답하지 않음)
      const g = w.edge.gate();
      const tick = w.apply.edgeSync!.tick();
      await g.entered;
      // 그 사이 처리기가 매진 판 3을 쓰다 실패한다
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 3 }));
      w.edge.failWith = null;
      g.release();
      await tick;
      // 엣지는 끔 2에 있고 바라는 것은 켬 3이다. 맞추지 못한 기록이 남아 경보와 다음 다시 맞추기가 본다
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: false, version: 2 });
      expect(w.unsynced).toEqual({ on: 1, off: 0 });
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 3 });
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}Q-T63③ Q-T63⑦_다시맞추기가notice를읽은뒤처리기가더큰판을쓰면_옛판쓰기의NEWER_STORED를앞선회차로세지않고_처리기가맞춘값도지우지않는다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 2 }));
      w.edge.failWith = null;
      const g = w.edge.gate();
      const tick = w.apply.edgeSync!.tick();
      await g.entered;
      await w.apply.run(saleEvent(w.eventId, { status: 'ALL_HELD', version: 3 }));
      g.release();
      await tick;
      expect(w.ahead.n).toBe(0);
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
      expect(w.warnings.some((x) => (x.obj as { stored?: string }).stored === 'newer')).toBe(false);
      // 처리기가 맞춘 값(끔 3)은 그대로라, 같은 판의 다시 내기는 다시 쓰지 않는다
      const before = w.edge.writes.length;
      await w.apply.run(saleEvent(w.eventId, { status: 'ALL_HELD', version: 3 }));
      expect(w.edge.writes.length).toBe(before);
    });

    test(`${tag}Q-T63④ Q-T63⑦_다시맞추기는한번에100회차[가정]를보고본회차를뒤로보내_안풀리는회차가앞에쌓여도뒤회차가굶지않는다`, async () => {
      const w = await edgeWorld(await stage.make());
      const ids = Array.from({ length: EDGE_FLAG_RESYNC_BATCH + 1 }, () => newEvent());
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      for (const id of ids) await w.apply.run(saleEvent(id, { status: 'ON_SALE', version: 1 }));
      // 첫 주기: 앞의 100회차가 또 실패한다
      await w.apply.edgeSync!.tick();
      // 둘째 주기: 저장소가 살아났다. 지난 주기에 보지 못한 마지막 회차를 이번에 본다
      w.edge.failWith = null;
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(ids[EDGE_FLAG_RESYNC_BATCH]!)).toMatchObject({ soldOut: false, version: 1 });
      // 실제 어댑터로는 함수 호출이 301번이라 바쁜 기계에서 기본 5초를 넘는다. 시험의 한도일 뿐 판정 값이 아니다
    }, 30_000);

    test(`${tag}Q-T63④ Q-T63⑦_다시맞추기는지금일정의판매종료로엣지값의만료를다시정하고_판매종료가지난회차는뺀다`, async () => {
      const w = await edgeWorld(await stage.make());
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 1 }));
      w.edge.failWith = null;
      // 공연이 하루 미뤄졌다(판매 종료도 하루 뒤)
      const later = { ...w.schedule, startsAtMs: w.schedule.startsAtMs + 86_400_000 };
      await w.schedules.set(w.eventId, later);
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(w.eventId)).toEqual({ soldOut: false, version: 1, expireAtMs: saleEndOf(later) });
      // 다른 회차: 판매 종료가 앞당겨져 이미 지났다면 쓰지 않고 뺀다
      const o = await edgeWorld(await stage.make());
      o.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await o.apply.run(saleEvent(o.eventId, { status: 'ON_SALE', version: 1 }));
      o.edge.failWith = null;
      await o.schedules.set(o.eventId, { ...o.schedule, startsAtMs: NOW + 24 * 3600_000 - 1 });
      await o.apply.edgeSync!.tick();
      expect(o.edge.flagOf(o.eventId)).toBeNull();
      expect(o.unsynced).toEqual({ on: 0, off: 0 });
    });

    // ── 한 회차의 실패가 다른 회차의 끔을 늦추지 않는다(ADR-0456 결정 10, 구현 리뷰 IR-01) ──

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T71⑫_한회차가거절돼도_다른회차의끔은그사건에서써진다`, async () => {
      const w = await edgeWorld(await stage.make(), { breaker: 'default' });
      const a = await w.addEvent(NOW + DAY);
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 1 });
      const calls = w.countPuts(a);
      for (const [i, reason] of (['request', 'key', 'value', 'expiry', 'version_jump'] as const).entries()) {
        w.edge.rejectFor(a, reason);
        await w.apply.run(saleEvent(a, { status: 'ON_SALE', version: i + 1 }));
      }
      expect(calls.n).toBe(5);
      // 매진이 풀린 사건 하나로 바로 꺼진다(다시 맞추기를 기다리지 않는다)
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 }));
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: false, version: 2 });
      expect(await w.breakerState()).toBe(0);
      // 거절된 회차만 남는다
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      w.apply.edgeSync!.stop();
    });

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T71⑫_거절된같은값은60초에한번만보내고_새판은바로보낸다`, async () => {
      const w = await edgeWorld(await stage.make());
      const sync = w.apply.edgeSync!;
      const calls = w.countPuts(w.eventId);
      const again = async (version: number) => {
        await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version }));
        await sync.tick();
      };
      w.edge.rejectFor(w.eventId, 'version_jump');
      // 매진 사건 하나는 notice 앞뒤로 두 번 맞춘다. 거절된 값은 그 안에서도 한 번만 보낸다
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      expect(calls.n).toBe(1);
      for (let s = 5; s <= 55; s += 5) {
        w.clock.advance(5_000);
        await again(1);
        expect(calls.n, `${s}초`).toBe(1);
      }
      w.clock.advance(4_000);
      await again(1);
      expect(calls.n, '59초').toBe(1);
      w.clock.advance(1_000);
      await again(1);
      expect(calls.n, '60초').toBe(2);
      // 다시 거절됐으니 그때부터 다시 60초다
      w.clock.advance(59_000);
      await again(1);
      expect(calls.n, '119초').toBe(2);
      // 새 판, 그다음 같은 판에서 켬·끔만 바뀐 값은 바로 한 번씩 보낸다
      await again(2);
      expect(calls.n, '새 판').toBe(3);
      await sync.current(w.eventId, { soldOut: false, version: 2, expireAtMs: saleEndOf(w.schedule) });
      expect(calls.n, '켬·끔이 바뀜').toBe(4);
      await again(3);
      expect(calls.n, '또 새 판').toBe(5);
      // 멈춤 스위치가 켜졌다 풀리면 기억을 버리고 바로 보낸다
      w.switches.paused = true;
      await sync.tick();
      w.switches.paused = false;
      await again(3);
      expect(calls.n, '멈춤을 푼 뒤').toBe(6);
      // 거절이 풀리면 사건이 더 오지 않아도 60초 안에 써진다
      w.edge.rejectFor(w.eventId, null);
      for (let s = 5; s <= 60; s += 5) {
        w.clock.advance(5_000);
        await sync.tick();
      }
      expect(calls.n, '풀린 뒤').toBe(7);
      expect(w.edge.flagOf(w.eventId)).toEqual({ soldOut: true, version: 3, expireAtMs: saleEndOf(w.schedule) });
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}[ASVS v5.0.0-16.5.2] Q-T71⑫_거절은까닭과함께드러난다(기다리는동안에도미맞춤으로남고_보낸때만센다)`, async () => {
      const w = await edgeWorld(await stage.make());
      await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
      w.edge.rejectFor(w.eventId, 'value');
      const calls = w.countPuts(w.eventId);
      const warning = { dep: 'edge-kvs', eventId: w.eventId, want: 'off', version: 2, reason: 'value' };
      const off = { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 } as const;
      await w.apply.run(saleEvent(w.eventId, off));
      for (let s = 0; s <= 55; s += 5) {
        expect(w.unsynced, `${s}초`).toEqual({ on: 0, off: 1 });
        expect(w.warnings.map((x) => x.obj), `${s}초`).toEqual([warning]);
        expect([calls.n, w.failed.length], `${s}초`).toEqual([1, 1]);
        w.clock.advance(5_000);
        if (s === 55) break;
        await w.apply.run(saleEvent(w.eventId, off));
        await w.apply.edgeSync!.tick();
      }
      // 60초 뒤 다시 보내 또 거절되면 한 줄과 한 번이 더 남는다
      await w.apply.edgeSync!.tick();
      expect(w.warnings.map((x) => x.obj)).toEqual([warning, warning]);
      expect([calls.n, w.failed.length]).toEqual([2, 2]);
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      // 엣지에는 앞서 쓴 켬이 남아 있다(그래서 셈에서 빼지 않는다)
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: true, version: 1 });
    });

    test.each([0, 1, 10])(`${tag}[ASVS v5.0.0-16.5.2] Q-T71⑫_저장소장애는거절이섞여도차단기를연다: 앞선 거절 %i번`, async (rejections) => {
      const w = await edgeWorld(await stage.make(), { breaker: 'default' });
      const a = await w.addEvent(NOW + DAY);
      w.edge.rejectFor(a, 'expiry');
      for (let v = 1; v <= rejections; v++) await w.apply.run(saleEvent(a, { status: 'ON_SALE', version: v }));
      expect(await w.breakerState()).toBe(0);
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('저장소가 답하지 않는다'));
      for (let v = 1; v <= 3; v++) await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: v }));
      expect(await w.breakerState()).toBe(2);
      // 열린 동안은 부르지 않는다
      const calls = w.countPuts(w.eventId);
      await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', version: 4 }));
      expect(calls.n).toBe(0);
      w.apply.edgeSync!.stop();
    });

    test.each([
      ['400일', 400 * DAY],
      ['500일', 500 * DAY],
      ['100년', 36_525 * DAY],
    ])(`${tag}Q-T71⑫_판매종료가400일보다먼회차도써지고_미맞춤이0이다: %s 뒤`, async (_name, farMs) => {
      const clock: { now?: () => number } = {};
      // 쓰기 함수의 시계는 10초 늦다
      const w = await edgeWorld(await stage.make({ now: () => (clock.now?.() ?? NOW) - 10_000 }));
      clock.now = () => w.clock.now();
      const far = await w.addEvent(NOW + farMs);
      const on = { status: 'SOLD_OUT', version: 1 } as const;
      await w.apply.run(saleEvent(far, on));
      expect(w.edge.flagOf(far)).toEqual({ soldOut: true, version: 1, expireAtMs: EXPIRY_CAP_AT_NOW });
      // 같은 날에는 다시 써도 만료가 같다. NOW는 01시라 그날의 끝은 23시간 뒤다
      for (const ms of [61_000, 61_000, 23 * 3_600_000 - 122_001]) {
        w.clock.advance(ms);
        await w.apply.run(saleEvent(far, on));
        expect(w.edge.flagOf(far)).toEqual({ soldOut: true, version: 1, expireAtMs: EXPIRY_CAP_AT_NOW });
      }
      // 다음 날 0시부터는 하루 늘어난다
      w.clock.advance(60_001);
      await w.apply.run(saleEvent(far, on));
      expect(w.edge.flagOf(far)).toEqual({ soldOut: true, version: 1, expireAtMs: EXPIRY_CAP_AT_NOW + DAY });
      await w.apply.run(saleEvent(far, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 2 }));
      expect(w.edge.flagOf(far)).toEqual({ soldOut: false, version: 2, expireAtMs: EXPIRY_CAP_AT_NOW + DAY });
      expect([w.failed.length, w.warnings.length, w.ahead.n]).toEqual([0, 0, 0]);
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });

    test(`${tag}Q-T71⑫_먼회차를다시맞출때도만료를줄여쓰고_맞추지못한기록은줄이지않은판매종료까지남는다`, async () => {
      const clock: { now?: () => number } = {};
      const w = await edgeWorld(await stage.make({ now: () => (clock.now?.() ?? NOW) }));
      clock.now = () => w.clock.now();
      const far = await w.addEvent(NOW + 500 * DAY);
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(far, { status: 'ON_SALE', version: 1 }));
      // 줄인 만료(약 399일)는 지났고 판매 종료(500일)는 남았다
      w.clock.advance(450 * DAY);
      await w.apply.run(saleEvent(newEvent(), { status: 'SOLD_OUT', version: 1 }));
      expect(w.unsynced).toEqual({ on: 1, off: 1 });
      w.edge.failWith = null;
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(far)).toEqual({ soldOut: false, version: 1, expireAtMs: NOW + 500 * DAY });
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
      // 판매 종료가 아직 먼 회차는 다시 맞추기도 줄여 쓴다
      const farther = await w.addEvent(NOW + 1_000 * DAY);
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      await w.apply.run(saleEvent(farther, { status: 'ON_SALE', version: 1 }));
      w.edge.failWith = null;
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(farther)).toEqual({ soldOut: false, version: 1, expireAtMs: EXPIRY_CAP_AT_NOW + 450 * DAY });
    });

    test.each(['일정', '판매 상태'])(`${tag}[ASVS v5.0.0-16.5.2] Q-T71⑫_다시맞추기는한회차의예상못한오류에서멈추지않는다: %s 읽기`, async (broken) => {
      const w = await edgeWorld(await stage.make());
      const b = await w.addEvent(NOW + DAY);
      w.edge.failWith = new EdgeFlagsUnavailable(new Error('잠시 안 됨'));
      for (const id of [w.eventId, b]) await w.apply.run(saleEvent(id, { status: 'ON_SALE', version: 1 }));
      w.edge.failWith = null;
      // 한 회차의 다시 맞추기는 판매 종료(일정)와 판매 상태를 차례로 읽는다. 그 가운데 하나가 먼저 본 회차에서만 던진다
      const failing = { at: broken };
      const throwAt = (read: string, id: string) => {
        if (failing.at === read && id === w.eventId) throw new TypeError('읽은 값이 정한 꼴이 아니다');
      };
      const schedule = w.schedules.get.bind(w.schedules);
      w.schedules.get = async (id) => {
        throwAt('일정', id);
        return schedule(id);
      };
      const current = w.states.current.bind(w.states);
      w.states.current = async (id) => {
        throwAt('판매 상태', id);
        return current(id);
      };
      w.warnings.length = 0;
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(b)).toMatchObject({ soldOut: false, version: 1 });
      expect(w.warnings).toHaveLength(1);
      expect(w.unsynced).toEqual({ on: 0, off: 1 });
      // 오류가 풀리면 남은 회차도 맞춘다
      failing.at = '없음';
      await w.apply.edgeSync!.tick();
      expect(w.edge.flagOf(w.eventId)).toMatchObject({ soldOut: false, version: 1 });
      expect(w.unsynced).toEqual({ on: 0, off: 0 });
    });
  });
}
