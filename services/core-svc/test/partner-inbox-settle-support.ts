// 정산·회차 취소 판정 알림(ADR-0517, SCR-062) 시험의 공용 운전대. 계획 docs/review/plans/FEAT-partner-inbox-settle-2026-12-22.md §2·§6.
// 앞 묶음의 무대(partner-inbox-support.ts)에 두 입구를 더한다: 정산 사건은 실제 플랫폼 처리 줄(KeyedPartition: 5번 해 보고 보류, 일시 장애는 계속)로 넣고,
// 회차 취소 판정은 내부 HTTP로 보낸다. 가짜는 보류 표(메모리 기록)와 처리 줄의 쉬기뿐이다.
import { type ConsumedMessage, type HeldEventInput, type HeldEventStore, KeyedPartition, type KeyedHandler } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import * as notify from '../src/modules/notify/index.js';
import { type Driver, driverOf, INTERNAL_TOKEN, type Person, type Review, type Stage } from './partner-inbox-support.js';

export const TOPIC = 'trade.settlements';
export const DECISIONS_PATH = '/internal/v1/notify/event-cancellation-decisions';
/** seeds.submitted가 심는 회차의 시작 시각 */
export const STARTS_AT = '2027-02-24T10:00:00.000Z';

/** 시험이 정한 이름(계획 §6.2): modules/notify가 내보내는 정산 사건 처리기. 앱에서 꺼낸다 */
export function settlementHandler(stage: Pick<Stage, 'svc'>): KeyedHandler<unknown> {
  const token = (notify as Record<string, unknown>)['SettlementNoticeHandler'];
  if (typeof token !== 'function') throw new Error('modules/notify/index.ts가 SettlementNoticeHandler를 내보내지 않는다(정산 사건 처리기가 아직 없다)');
  return stage.svc.app.get(token as new () => KeyedHandler<unknown>);
}

/**
 * payment-svc가 내는 trade.settlements 값의 꼴(asyncapi SettlementEvent). 칸 구성이 실제 값과 같은지는 partner-inbox-settle-source.test.ts가 본다.
 * undefined로 덮은 칸은 JSON에서 빠진다
 */
export function settlementEvent(round: Review, at: Date, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    promoterId: round.sellerId,
    statementId: randomUUID(),
    kind: 'EVENT',
    eventId: round.eventId,
    pg: 'TOSS',
    pgStore: 'STANDARD',
    salesAmount: 30_000_000,
    refundAmount: 2_000_000,
    feeAmount: 2_800_000,
    revision: 1,
    supersedesId: null,
    type: 'STATEMENT_NOTIFIED',
    occurredAt: at.toISOString(),
    eventKey: randomUUID(),
    noticeReason: 'FIRST',
    payoutAmount: 1_000_000,
    disputeDueAt: '2027-01-05T15:00:00.000Z',
    ...over,
  };
}
const NOT_NOTIFIED = { salesAmount: undefined, refundAmount: undefined, feeAmount: undefined, revision: undefined, supersedesId: undefined, noticeReason: undefined, payoutAmount: undefined, disputeDueAt: undefined };
/** 지급 완료 사건(payoutEvent) */
export const payoutCompleted = (round: Review, at: Date, over: Record<string, unknown> = {}) => settlementEvent(round, at, { ...NOT_NOTIFIED, amount: 24_920_000, type: 'PAYOUT_COMPLETED', ...over });
/** 상품 정산서로 바꾸는 칸 */
export const PRODUCT = { kind: 'PRODUCT', eventId: undefined, periodStart: '2026-12-14', periodEnd: '2026-12-20' };

/** 보류 표의 메모리 기록 */
export function recordingHeld(): HeldEventStore & { readonly rows: HeldEventInput[] } {
  const rows: HeldEventInput[] = [];
  const holds = (key: string) => rows.some((r) => r.businessKey === key);
  return {
    rows,
    heldKeys: async () => new Set(rows.map((r) => r.businessKey)),
    isHeld: async (_topic, key) => holds(key),
    hold: async (e) => void rows.push(e),
    holdIfHeld: async (e) => {
      const still = holds(e.businessKey);
      if (still) rows.push(e);
      return still;
    },
  };
}

export interface Lane {
  readonly held: HeldEventInput[];
  /** 사건 하나를 Kafka에서 받은 것처럼 넣고 끝날 때까지 기다린다. Kafka 키는 payment-svc처럼 판매자 ID다 */
  take(value: Record<string, unknown> | Buffer | null, key?: string): Promise<void>;
}
/** 파티션 하나. 쉬지 않고 다시 하며, 쉴 때마다 onSleep을 부른다 */
export function laneOf(handler: KeyedHandler<unknown>, onSleep: (ms: number) => Promise<void> = async () => undefined): Lane {
  const held = recordingHeld();
  const partition = new KeyedPartition({ topic: TOPIC, partition: 0, handler, held, maxKeys: 2, sleep: onSleep });
  const ready = partition.init();
  let offset = 0n;
  return {
    held: held.rows,
    async take(value, key) {
      await ready;
      const m: ConsumedMessage = {
        topic: TOPIC,
        partition: 0,
        offset: offset++,
        key: key ?? (value === null || Buffer.isBuffer(value) ? null : String(value['promoterId'])),
        value: value === null || Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value), 'utf8'),
        headers: {},
        timestamp: 0,
      };
      await partition.push(m);
      await partition.drain();
    },
  };
}

export const tokenHeader: Person = { 'x-peaket-internal-token': INTERNAL_TOKEN };

export function settleDriverOf(stage: Stage) {
  const d: Driver = driverOf(stage);
  let lane: Lane | undefined;
  return {
    ...d,
    /** 이 무대의 파티션 하나(시험이 처음 쓸 때 만든다) */
    lane: (): Lane => (lane ??= laneOf(settlementHandler(stage))),
    newLane: (onSleep?: (ms: number) => Promise<void>): Lane => laneOf(settlementHandler(stage), onSleep),
    /** 판매자 하나와 그 판매자의 공연·회차 하나 */
    async round(title = '겨울 콘서트', sellerId?: string): Promise<Review> {
      return d.submitted(sellerId ?? (await d.seller()), { title });
    },
    /** ops-svc가 보내는 판정 한 건 */
    decision: (r: Review, over: Record<string, unknown> = {}): Record<string, unknown> => ({ requestId: randomUUID(), eventId: r.eventId, promoterId: r.sellerId, kind: 'CANCEL', result: 'CONFIRMED', ...over }),
    decided: (body: unknown, headers: Person = tokenHeader) => d.call('POST', DECISIONS_PATH, headers, body),
    /** 그 판매자의 알림(새것부터) */
    inbox: (sellerId: string) => d.items(d.person(sellerId)),
  };
}
export type SettleDriver = ReturnType<typeof settleDriverOf>;
