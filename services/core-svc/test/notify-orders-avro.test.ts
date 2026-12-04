// F-06-8 RECLASS 남은 몫 T1(계획 docs/review/plans/F-06-8.md §15.3 ①~③·§15.4·§15.8): core 알림 소비자가 trade.orders를 Avro로 읽는다.
// 정본: docs/streaming.md §2.6 'core-svc 소비자', ADR-0357 결정 1·4(생산자 Avro 인코더, 레지스트리 없는 무대의 고정 스키마 번호),
// docs/api/avro/README.md §3, 계약 docs/api/avro/peaket/trade/OrderEvent.avsc·asyncapi OrderEvent, docs/features/notify.md §4.8·§4.9.1.
// - 값은 purchase-svc 운영 조립(start.ts)과 같은 공용 인코더(@peaket/platform/avro createAvroEncoder)·계약 판 스키마(@peaket/contracts/avro)·
//   스키마 ID 파일(readSchemaIdsFile, 로컬 고정 번호 표 local-schema-ids.json)로 만든다. 손으로 지은 바이트가 아니다(생산자·소비자 짝 시험).
// - 처리기 뒤의 인테이크는 진짜 NotificationIntake(메모리 원장)이고, 부른 인자는 통과 감시(vi.spyOn, 진짜를 그대로 부른다)로만 본다.
//   purchase notice-view·catalog·held_event·지표는 기존 F-06-8 시험 재료(booking-confirmed-support.ts)의 경계 가짜를 쓴다.
// - 읽개 모듈(src/consumers/order-event-reader.ts)과 처리기의 새 인자는 구현 전에는 없다. core-svc tsc를 깨지 않게 실행 때 찾는다
//   (동적 import·Reflect.get·Reflect.construct). 없으면 그 까닭을 적은 단언으로 실패한다.
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { OrderEvent, TicketEvent } from '@peaket/contracts/asyncapi';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { isTransientError, type ConsumedMessage } from '@peaket/platform';
import { createAvroEncoder, encodeConfluent, readSchemaIdsFile, type SchemaSource } from '@peaket/platform/avro';
import { BookingConfirmedHandler } from '../src/consumers/booking-confirmed.js';
import { NotifyEventHandler } from '../src/modules/notify/index.js';
import { DAY, EVENT, NOW, setupBooking, type Setup } from './booking-confirmed-support.js';

/** 계획 §15.4의 새 파일. 구현 전에는 없다 */
const READER_FILE = new URL('../src/consumers/order-event-reader.ts', import.meta.url);
/** 로컬·합본 무대의 고정 스키마 번호 표(ADR-0357 결정 4). purchase는 PEAKET_SCHEMA_IDS_FILE로 같은 꼴의 파일을 읽는다 */
const LOCAL_SCHEMA_IDS_FILE = fileURLToPath(new URL('../../../packages/contracts/src/gen/avro/local-schema-ids.json', import.meta.url));

const TRADE_ORDERS = 'trade.orders';
const ORDER_EVENT = 'peaket.trade.OrderEvent';
/** 사건 시각(밀리초까지 둔다: timestamp-millis를 초·ISO로 잘못 옮기면 드러난다). 2026-10-14 11:59:30.123 KST */
const OCCURRED_AT = '2026-10-14T02:59:30.123Z';
const OCCURRED_MS = Date.parse(OCCURRED_AT);
const NOTICE_TYPES = ['EVENT_CANCELLATION_CONFIRMED', 'EVENT_POSTPONED', 'REFUNDED', 'REFUND_FAILED'] as const;

interface OrderEventReaderLike {
  read(value: Buffer): Promise<Record<string, unknown>>;
}

interface ReaderModule {
  avroOrderEventReader(o: { schemas: SchemaSource }): OrderEventReaderLike;
  localOrderSchemaSource(): SchemaSource;
  orderEventReaderFromEnv(env: Record<string, string | undefined>): OrderEventReaderLike;
}

/** 처리기 두 곳을 같은 모양으로 부른다(BookingConfirmedHandler.decode는 구현 뒤 Promise를 준다, 계획 §15.4) */
interface DecodingHandler {
  decode(m: ConsumedMessage): unknown;
  keyOf(e: unknown, m?: ConsumedMessage): string;
  eventKeyOf?(e: unknown): string | undefined;
  handle(e: unknown, m?: ConsumedMessage): Promise<void>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 계획 §15.4의 읽개 모듈. 파일이나 이름이 없으면 그 까닭으로 실패한다 */
async function readerModule(): Promise<ReaderModule> {
  expect(existsSync(READER_FILE), 'services/core-svc/src/consumers/order-event-reader.ts가 없다(계획 F-06-8 §15.4, 결함 §15.3 ①)').toBe(true);
  const mod: object = await import(/* @vite-ignore */ READER_FILE.href);
  // type-escape: 구현 전에는 없는 이름이라 정적 import로 쓰면 core-svc tsc가 깨진다. 실행 때 꺼내 함수인지 단언한다(F-06-8 §15.4)
  const pick = (name: keyof ReaderModule) => {
    const f = Reflect.get(mod, name);
    expect(typeof f, `order-event-reader.ts가 ${name}을(를) 내놓지 않는다(계획 §15.4)`).toBe('function');
    return f;
  };
  return { avroOrderEventReader: pick('avroOrderEventReader'), localOrderSchemaSource: pick('localOrderSchemaSource'), orderEventReaderFromEnv: pick('orderEventReaderFromEnv') };
}

/** purchase-svc start.ts와 같은 조립: 스키마 ID 파일 → 공용 인코더(계약 판 스키마) */
function producerEncoder(produces: { topic: string; record: string }[] = [{ topic: TRADE_ORDERS, record: ORDER_EVENT }]) {
  return createAvroEncoder({ schemaIds: readSchemaIdsFile({ PEAKET_SCHEMA_IDS_FILE: LOCAL_SCHEMA_IDS_FILE }), schemas: avroSchemas, produces });
}

/** asyncapi OrderEvent 모양의 주문 사건(계약 Zod로 확인한 값). R석 2매·S석 1매, 308,000원 */
function orderMessage(t: Setup, type: string, extra: Record<string, unknown> = {}) {
  const seats = [randomUUID(), randomUUID(), randomUUID()];
  return OrderEvent.parse({
    eventId: EVENT,
    orderId: t.orderId,
    accountId: t.accountId,
    type,
    amount: 308_000,
    seatIds: seats,
    items: [
      { seatId: seats[0], tierId: 'R', sectionId: 'A', price: 110_000 },
      { seatId: seats[1], tierId: 'R', sectionId: 'A', price: 110_000 },
      { seatId: seats[2], tierId: 'S', sectionId: 'B', price: 88_000 },
    ],
    seatAssignment: 'PICK',
    firstInStage: true,
    refMissing: false,
    occurredAt: OCCURRED_AT,
    eventKey: type === 'CONFIRMED' ? t.eventKey : randomUUID(),
    ...extra,
  });
}

const encodeOrder = (message: object): Buffer => producerEncoder().encode(TRADE_ORDERS, ORDER_EVENT, message);

/** 플랫폼 소비자가 처리기에 넘기는 메시지(키는 회차 ID, asyncapi trade.orders) */
const consumed = (value: Buffer | null, topic = TRADE_ORDERS): ConsumedMessage => ({ topic, partition: 2, offset: 41n, key: EVENT, value, headers: {}, timestamp: NOW });

/** 보류로 가는 실패: 던지되 다시 시도할 장애(TransientError)가 아니다(platform keyed-consumer #prepare) */
const holdsNotRetries = (e: unknown): boolean => e instanceof Error && !isTransientError(e);

function handlers(t: Setup, reader: OrderEventReaderLike): { booking: DecodingHandler; notify: DecodingHandler } {
  // type-escape: 지금 BookingConfirmedHandler 생성자는 인자 하나라 둘째 인자(reader, 계획 §15.4)를 정적으로 쓰면 tsc가 깨진다. 실행 때 넘긴다
  const booking: DecodingHandler = Reflect.construct(BookingConfirmedHandler, [t.intake, reader]);
  const deps = { intake: t.intake, orderReader: reader };
  const notify: DecodingHandler = new NotifyEventHandler(deps);
  return { booking, notify };
}

describe('F-06-8 trade.orders Avro 읽기(N-T25 ③~⑥)', () => {
  test('N-T25 ③ purchase와 같은 Avro 인코더로 만든 CONFIRMED 값을 BookingConfirmedHandler가 풀어 bookingConfirmed를 한 번 부르고 occurredAtMs·eventKey·items를 옮긴다', async () => {
    const mod = await readerModule();
    const t = setupBooking({ subscriptions: 2 });
    const confirmed = vi.spyOn(t.intake, 'bookingConfirmed');
    const value = encodeOrder(orderMessage(t, 'CONFIRMED'));
    // 생산자 쪽 바이트가 Confluent 꼴(0 + 고정 스키마 ID)인지: 이 시험의 재료 확인
    expect([value[0], value.readUInt32BE(1)]).toEqual([0, localSchemaIds[`${TRADE_ORDERS}-${ORDER_EVENT}`]]);

    const { booking } = handlers(t, mod.avroOrderEventReader({ schemas: mod.localOrderSchemaSource() }));
    const m = consumed(value);
    const e = await booking.decode(m);
    expect(booking.keyOf(e, m)).toBe(t.orderId);
    expect(booking.eventKeyOf?.(e)).toBe(t.eventKey);
    await booking.handle(e, m);

    expect(confirmed).toHaveBeenCalledTimes(1);
    const arg = confirmed.mock.calls[0]![0];
    expect(arg).toMatchObject({ type: 'CONFIRMED', orderId: t.orderId, eventId: EVENT, accountId: t.accountId, eventKey: t.eventKey, occurredAtMs: OCCURRED_MS, amount: 308_000, partition: 2, kafkaOffset: 41 });
    expect(arg.items.map((i) => i.tierId)).toEqual(['R', 'R', 'S']);

    // 진짜 인테이크가 옮긴 값으로 작업을 만들었다: 이메일 하나·구독마다 웹 푸시 하나(notify §4.8), 쓸모 기한은 확정 뒤 24시간, 좌석은 등급과 매수
    const jobs = [...t.store.jobs.values()].filter((j) => j.kind === 'BOOKING_CONFIRMED');
    const email = jobs.filter((j) => j.channel === 'EMAIL');
    expect(email).toHaveLength(1);
    expect(jobs.filter((j) => j.channel === 'WEB_PUSH')).toHaveLength(2);
    expect(email[0]!.dedupKey).toBe(`BOOKING_CONFIRMED:${t.orderId}:CONFIRMED:${t.accountId}:EMAIL`);
    expect(email[0]!.expiresAt.getTime()).toBe(OCCURRED_MS + DAY);
    expect(email[0]!.vars).toMatchObject({ seatSummary: 'R석 2매, S석 1매', amount: 308_000, orderId: t.orderId });
  });

  test('N-T25 ④ NotifyEventHandler도 trade.orders Avro를 풀어 회차 취소·연기·환급·환급 실패만 인테이크로 넘기고 CONFIRMED는 넘기지 않는다', async () => {
    const mod = await readerModule();
    const t = setupBooking({ subscriptions: 1 });
    const trade = vi.spyOn(t.intake, 'tradeEvent');
    const confirmed = vi.spyOn(t.intake, 'bookingConfirmed');
    const { notify } = handlers(t, mod.avroOrderEventReader({ schemas: mod.localOrderSchemaSource() }));
    const deliver = async (message: object) => {
      const m = consumed(encodeOrder(message));
      const e = await notify.decode(m);
      expect(notify.keyOf(e, m)).toBe(t.orderId);
      await notify.handle(e, m);
    };

    const postponedTo = '2026-12-01T10:00:00.000Z';
    const refundWindowClosesAt = '2026-12-08T10:00:00.000Z';
    await deliver(orderMessage(t, 'EVENT_CANCELLATION_CONFIRMED', { fanNoticeReason: '주최 측 사정으로 회차가 취소되었습니다' }));
    await deliver(orderMessage(t, 'EVENT_POSTPONED', { fanNoticeReason: '공연장 사정으로 일정이 바뀌었습니다', postponedTo, refundWindowClosesAt }));
    await deliver(orderMessage(t, 'REFUNDED', { refundAmount: 308_000 }));
    await deliver(orderMessage(t, 'REFUND_FAILED', { fanNoticeReason: 'PG_ERROR' }));
    // 알림 대상이 아닌 주문 사건: 풀리되 인테이크를 부르지 않는다. CONFIRMED는 F-06-8 그룹(BookingConfirmedHandler)만 맡는다
    await deliver(orderMessage(t, 'CONFIRMED'));
    await deliver(orderMessage(t, 'APPROVED'));

    expect(trade.mock.calls.map(([a]) => a.type)).toEqual([...NOTICE_TYPES]);
    const calls = trade.mock.calls.map(([a]) => a);
    for (const c of calls) expect(c).toMatchObject({ orderId: t.orderId, eventId: EVENT, accountId: t.accountId, occurredAtMs: OCCURRED_MS });
    expect(calls[0]).toMatchObject({ fanNoticeReason: '주최 측 사정으로 회차가 취소되었습니다' });
    expect(calls[1]).toMatchObject({ fanNoticeReason: '공연장 사정으로 일정이 바뀌었습니다' });
    // timestamp-millis 두 칸은 asyncapi 모양(ISO 글)으로 같은 순간이어야 한다
    expect([typeof calls[1]!.postponedTo, typeof calls[1]!.refundWindowClosesAt]).toEqual(['string', 'string']);
    expect([Date.parse(String(calls[1]!.postponedTo)), Date.parse(String(calls[1]!.refundWindowClosesAt))]).toEqual([Date.parse(postponedTo), Date.parse(refundWindowClosesAt)]);
    expect(calls[2]).toMatchObject({ refundAmount: 308_000 });
    expect(calls[3]).toMatchObject({ fanNoticeReason: 'PG_ERROR' });
    expect(confirmed).not.toHaveBeenCalled();
    // 진짜 인테이크가 네 종류의 이메일 작업만 만들었다(예매 확정 작업은 없다)
    expect([...t.store.jobs.values()].map((j) => `${j.kind}:${j.channel}`).sort()).toEqual(NOTICE_TYPES.map((k) => `${k}:EMAIL`).sort());
  });

  test('N-T25 ⑤ 머리 바이트가 0이 아니거나 모르는 스키마 ID인 trade.orders 값은 던져 보류로 가고 인테이크를 부르지 않는다', async () => {
    const mod = await readerModule();
    const t = setupBooking({ subscriptions: 1 });
    const confirmed = vi.spyOn(t.intake, 'bookingConfirmed');
    const trade = vi.spyOn(t.intake, 'tradeEvent');
    const reader = mod.avroOrderEventReader({ schemas: mod.localOrderSchemaSource() });
    const { booking, notify } = handlers(t, reader);
    const message = orderMessage(t, 'CONFIRMED');
    const good = encodeOrder(message);
    const unknownId = Math.max(...Object.values(localSchemaIds)) + 1_000;
    // 다른 레코드의 진짜 값: 같은 주문·계정 칸과 REFUNDED 종류를 가진 TicketEvent(trade.tickets 주제)가 trade.orders로 잘못 온 경우
    const ticket = producerEncoder([{ topic: 'trade.tickets', record: 'peaket.trade.TicketEvent' }]).encode(
      'trade.tickets',
      'peaket.trade.TicketEvent',
      TicketEvent.parse({ ticketId: randomUUID(), eventId: EVENT, orderId: t.orderId, accountId: t.accountId, type: 'REFUNDED', occurredAt: OCCURRED_AT, eventKey: randomUUID() }),
    );
    const bad: [string, Buffer][] = [
      ['머리 바이트가 1', Buffer.concat([Buffer.from([1]), good.subarray(1)])],
      ['머리 없는 JSON 값(옛 대역)', Buffer.from(JSON.stringify(message), 'utf8')],
      ['모르는 스키마 ID', encodeConfluent(unknownId, good.subarray(5))],
      ['OrderEvent가 아닌 레코드(TicketEvent)', ticket],
    ];
    for (const [what, value] of bad) {
      await expect(reader.read(value), `읽개: ${what}`).rejects.toSatisfy(holdsNotRetries);
      await expect(Promise.resolve().then(() => booking.decode(consumed(value))), `BookingConfirmedHandler: ${what}`).rejects.toSatisfy(holdsNotRetries);
      await expect(Promise.resolve().then(() => notify.decode(consumed(value))), `NotifyEventHandler: ${what}`).rejects.toSatisfy(holdsNotRetries);
    }
    expect(confirmed).not.toHaveBeenCalled();
    expect(trade).not.toHaveBeenCalled();
    expect(t.store.jobs.size).toBe(0);

    // 같은 처리기가 바른 값은 그대로 읽는다(무엇이든 던지는 읽개로 통과하지 않게)
    const m = consumed(good);
    await booking.handle(await booking.decode(m), m);
    expect(confirmed).toHaveBeenCalledTimes(1);
  });

  test('N-T25 ⑥ 레지스트리 주소가 없으면 local·ci만 고정 번호 표로 읽고 운영 판정 환경이면 읽개를 만들지 않는다', async () => {
    const mod = await readerModule();
    const t = setupBooking();
    const value = encodeOrder(orderMessage(t, 'CONFIRMED'));

    // 주소 없음: local·ci는 고정 번호 표로 읽고 레지스트리를 부르지 않는다.
    // 데모 무대는 PEAKET_ENV=local(deploy/envs/local/demo)이고 이미지가 NODE_ENV=production(services/core-svc/Dockerfile)이라 그 조합도 읽어야 한다
    const noNetwork = vi.fn<typeof fetch>(async () => {
      throw new Error('고정 번호 표로 읽어야 하는데 레지스트리를 불렀다');
    });
    vi.stubGlobal('fetch', noNetwork);
    for (const env of [{ PEAKET_ENV: 'local' }, { PEAKET_ENV: 'ci' }, { PEAKET_ENV: 'local', NODE_ENV: 'production' }]) {
      const out = await mod.orderEventReaderFromEnv(env).read(value);
      // asyncapi OrderEvent 모양(계약 Zod를 지난다): occurredAt은 같은 순간의 ISO 글, eventKey·items 그대로
      expect(OrderEvent.parse(out), JSON.stringify(env)).toMatchObject({ type: 'CONFIRMED', orderId: t.orderId, accountId: t.accountId, eventId: EVENT, eventKey: t.eventKey, amount: 308_000 });
      expect(Date.parse(String(out.occurredAt)), JSON.stringify(env)).toBe(OCCURRED_MS);
    }
    expect(noNetwork).not.toHaveBeenCalled();

    // 주소 없음 + local·ci 밖: 고정 번호로 조용히 읽지 않고 읽개를 만들지 않는다(platform checkProducerSchemas와 같은 판정)
    for (const PEAKET_ENV of ['prod', 'staging', 'demo']) {
      expect(() => mod.orderEventReaderFromEnv({ PEAKET_ENV }), PEAKET_ENV).toThrow();
    }

    // 주소 있음: 머리의 스키마 ID로 레지스트리에서 쓴 쪽 스키마를 받는다(응답은 Confluent 레지스트리 꼴, 스키마는 계약 판)
    const registry = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ schema: JSON.stringify(avroSchemas[ORDER_EVENT]) }), { status: 200, headers: { 'content-type': 'application/vnd.schemaregistry.v1+json' } }));
    vi.stubGlobal('fetch', registry);
    const out = await mod.orderEventReaderFromEnv({ PEAKET_ENV: 'prod', PEAKET_SCHEMA_REGISTRY_URL: 'https://schema-registry.peaket.example' }).read(value);
    expect(out).toMatchObject({ type: 'CONFIRMED', orderId: t.orderId, eventKey: t.eventKey });
    expect(registry).toHaveBeenCalledTimes(1);
    expect(String(registry.mock.calls[0]![0])).toBe(`https://schema-registry.peaket.example/schemas/ids/${localSchemaIds[`${TRADE_ORDERS}-${ORDER_EVENT}`]}`);
  });
});
