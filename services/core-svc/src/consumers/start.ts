// core-svc Kafka 소비자를 건다(W7-audit COV2-06, F-07-12 RV-02, F-06-1): 플랫폼 키 단위 소비자 하나(runKeyedConsumer, 그룹 peaket.core-svc.<환경>)가
// 탈퇴 토픽·계정 병합·회차 판매 상태(trade.seats)·정산 사건(trade.settlements)·로그인 수단 변경·주문 사건(trade.orders)을 읽는다. 토픽별 처리는 라우터가 나눠 맡긴다.
// 계정 병합은 core(찜 병합)와 notify(알림)가 함께 맡고, 주문 사건은 notify가 알림 네 종류만 처리한다. 보류는 core DB held_event(pid를 뺀 값)다.
// 소비자와 함께 탈퇴 후기 다시 정리 반복(review-recheck.ts, 소유자 결정 2026-11-16 OPEN[44], ADR-0278)을 켜고, 멈출 때는 반복을 먼저 멈춘다.
// 커밋이 없을 때는 가장 이른 곳부터 읽는다(플랫폼 기본, docs/streaming.md §2.6). 서비스 이름 core-svc로 소비자 지표(consumer_*)를 낸다.
// 이 파일만 Kafka 클라이언트(네이티브 모듈, @peaket/platform/stream-worker)를 싣는다(trade.orders Avro 읽개 order-event-reader.ts도 그 하위 내보내기를 쓴다).
// trade.orders는 purchase-svc가 Avro로 내므로 F-06-8 알림 그룹 처리기에 읽개를 준다. 운영 판정 환경에서 레지스트리 주소가 없으면 소비자를 켜기 전에 던진다(F-06-8 §15.4).
import { type Clock, type ConsumedMessage, type Database, drizzleHeldEventStore, heldEventCounts, type KafkaAuth, type KeyedHandler, type Registry, systemClock } from '@peaket/platform';
import { runKeyedConsumer } from '@peaket/platform/stream-worker';
import type { BroadcastEvents, NotificationIntake, NotifyEventHandler, NotifyKafkaEvent } from '../modules/notify/index.js';
import { BookingConfirmedHandler } from './booking-confirmed.js';
import { orderEventReaderFromEnv, type OrderEventReader } from './order-event-reader.js';
import { CATALOG_ACCOUNTS_MERGED_TOPIC, CORE_ALL_TOPICS, CORE_GROUP, CORE_NOTIFY_GROUP, CORE_NOTIFY_TOPICS, CORE_TOPICS, pidFreeHeldEventStore } from './index.js';
import { type ReviewRecheckLoopOptions, startReviewRecheckLoop } from './review-recheck.js';

export interface CoreConsumersOptions {
  env: string;
  brokers: string[];
  /** `core-svc-<환경>-<파드>` */
  clientId: string;
  auth?: KafkaAuth;
  /** 소비자 전용 core_app 풀(held_event 보류·보류 수 세기). API 경로의 풀과 따로 둔다(docs/streaming.md §2.6, 리뷰 K2) */
  database: Database;
  /** 토픽별 처리기를 맡기는 CoreEventsHandler(탈퇴·계정 병합·회차 판매 상태·정산 사건) */
  handler: KeyedHandler<unknown>;
  /** F-06-1 notify 처리기(병합·로그인 수단·주문)를 같은 그룹에서 함께 읽는다. 없으면 core 토픽만 읽는다 */
  notify?: NotifyEventHandler;
  registry?: Registry;
  logger?: { warn(o: object, msg?: string): void; info?(o: object, msg?: string): void };
  clock?: Clock;
  startAt?: 'earliest' | 'latest';
  /** 시험이 줄인다(기본 1초) */
  commitEveryMs?: number;
  /** 보류 수 재는 주기(기본 30초, 시험이 줄인다) */
  measureHeldEveryMs?: number;
  /**
   * F-06-8 trade.orders CONFIRMED 알림 intake. 있으면 별도 그룹 소비자를 함께 켠다.
   * reader는 trade.orders Avro 읽개(core 그룹의 NotifyEventHandler와 같은 것을 준다). 없으면 process.env로 orderEventReaderFromEnv를 부른다
   */
  booking?: { intake: NotificationIntake; reader?: OrderEventReader; alerts?: Pick<BroadcastEvents, 'endOnBooking'> };
  /** 탈퇴 후기 다시 정리 반복이 쓰는 유스케이스(처리기와 같은 소비자 전용 풀의 Reviews, docs/streaming.md §2.6). 소비자를 켜면 반복도 늘 켠다 */
  recheck: ReviewRecheckLoopOptions['reviews'];
  /** 다시 정리 반복 간격(기본 60초 [가정], 시험이 줄인다) */
  recheckEveryMs?: number;
}

export interface CoreConsumers {
  started: Promise<void>;
  stop(): Promise<void>;
}

/** 동시 처리: 파티션 1개·업무 키 2개 [가정](docs/streaming.md §2.6 'core-svc 소비자'). 사건이 몰려도 API 요청의 DB 연결을 빼앗지 않게 작게 둔다 */
const CORE_CONSUMER_MAX_KEYS = 2;
const CORE_CONSUMER_PARTITIONS = 1;

type RoutedEvent =
  | { kind: 'core'; event: unknown }
  | { kind: 'merged'; catalog: unknown; notify: NotifyKafkaEvent }
  | { kind: 'notify'; event: NotifyKafkaEvent };

/**
 * 한 소비자 그룹이 core 사건과 F-06-1 notify 사건을 함께 읽도록 토픽으로 가른다.
 * 계정 병합은 찜 병합(core)과 병합 알림(notify)이 같은 사건을 함께 처리한다(둘 다 멱등).
 */
class CoreEventRouter implements KeyedHandler<RoutedEvent> {
  constructor(
    private readonly core: KeyedHandler<unknown>,
    private readonly notify: NotifyEventHandler,
  ) {}

  async decode(m: ConsumedMessage): Promise<RoutedEvent> {
    if (m.topic === CATALOG_ACCOUNTS_MERGED_TOPIC) {
      const [catalog, notify] = await Promise.all([this.core.decode(m), this.notify.decode(m)]);
      return { kind: 'merged', catalog, notify };
    }
    if (m.topic === 'identity.login-methods-changed' || m.topic === 'identity.new-device-logins' || m.topic === 'identity.ad-consents-changed' || m.topic === 'identity.verifications-expiring' || m.topic === 'trade.orders') {
      return { kind: 'notify', event: await this.notify.decode(m) };
    }
    return { kind: 'core', event: await this.core.decode(m) };
  }

  keyOf(e: RoutedEvent, m: ConsumedMessage): string {
    if (e.kind === 'core') return this.core.keyOf(e.event, m);
    if (e.kind === 'notify') return this.notify.keyOf(e.event);
    // 병합 사건의 업무 키는 양쪽 모두 mergeId다
    return this.core.keyOf(e.catalog, m);
  }

  eventKeyOf(e: RoutedEvent): string | undefined {
    if (e.kind === 'core') return this.core.eventKeyOf?.(e.event);
    if (e.kind === 'notify') return undefined;
    return this.core.eventKeyOf?.(e.catalog);
  }

  async handle(e: RoutedEvent, m: ConsumedMessage): Promise<void> {
    if (e.kind === 'core') {
      await this.core.handle(e.event, m);
      return;
    }
    if (e.kind === 'notify') {
      await this.notify.handle(e.event);
      return;
    }
    // 한쪽이 실패하면 사건을 보류하고 다음에 둘 다 다시 부른다(둘 다 멱등)
    await this.core.handle(e.catalog, m);
    await this.notify.handle(e.notify);
  }
}

/**
 * @throws PlatformConfigError booking을 켰는데 읽개를 주지 않았고, 레지스트리 주소(PEAKET_SCHEMA_REGISTRY_URL) 없이 PEAKET_ENV가 local·ci가 아님.
 *   어떤 소비자·반복도 켜기 전에 던진다(고정 번호로 조용히 읽지 않는다, ADR-0357 결정 5)
 */
export function startCoreConsumers(o: CoreConsumersOptions): CoreConsumers {
  const orderReader = o.booking ? (o.booking.reader ?? orderEventReaderFromEnv(process.env)) : undefined;
  const handler: KeyedHandler<unknown> = o.notify ? new CoreEventRouter(o.handler, o.notify) : o.handler;
  const run = runKeyedConsumer({
    service: 'core-svc',
    brokers: o.brokers,
    clientId: o.clientId,
    auth: o.auth,
    groupId: CORE_GROUP(o.env),
    topics: [...(o.notify ? CORE_ALL_TOPICS : CORE_TOPICS)],
    handler,
    held: pidFreeHeldEventStore(drizzleHeldEventStore(o.database, o.clock ?? systemClock)),
    registry: o.registry,
    ...(o.registry ? { heldCounts: () => heldEventCounts(o.database) } : {}),
    logger: o.logger,
    maxKeys: CORE_CONSUMER_MAX_KEYS,
    partitionsConcurrently: CORE_CONSUMER_PARTITIONS,
    startAt: o.startAt,
    ...(o.commitEveryMs !== undefined ? { commitEveryMs: o.commitEveryMs } : {}),
    ...(o.measureHeldEveryMs !== undefined ? { measureHeldEveryMs: o.measureHeldEveryMs } : {}),
  });
  // 부른 쪽이 started를 기다리지 않고 stop만 불러도 처리되지 않은 거부가 남지 않게 한다
  run.started.catch(() => undefined);
  // 탈퇴 + 16분 다시 정리 반복(소비자를 켠 파드마다, 60초 [가정]). 지표는 소비자와 같은 저장소에 낸다
  const recheck = startReviewRecheckLoop({
    reviews: o.recheck,
    ...(o.recheckEveryMs !== undefined ? { everyMs: o.recheckEveryMs } : {}),
    ...(o.registry ? { registry: o.registry } : {}),
    ...(o.logger ? { logger: o.logger } : {}),
  });
  // F-06-8 trade.orders CONFIRMED는 별도 그룹(peaket.core-svc-notify.<환경>)으로 읽는다. 오프셋 커밋은 같은 플랫폼 소비자 경계가 한다
  const bookingRun = o.booking
    ? runKeyedConsumer({
        service: 'core-svc',
        brokers: o.brokers,
        clientId: `${o.clientId}-notify`,
        auth: o.auth,
        groupId: CORE_NOTIFY_GROUP(o.env),
        topics: [...CORE_NOTIFY_TOPICS],
        handler: new BookingConfirmedHandler(o.booking.intake, orderReader, o.booking.alerts),
        held: drizzleHeldEventStore(o.database, o.clock ?? systemClock),
        registry: o.registry,
        ...(o.registry ? { heldCounts: () => heldEventCounts(o.database) } : {}),
        logger: o.logger,
        maxKeys: CORE_CONSUMER_MAX_KEYS,
        partitionsConcurrently: CORE_CONSUMER_PARTITIONS,
        startAt: o.startAt,
        ...(o.commitEveryMs !== undefined ? { commitEveryMs: o.commitEveryMs } : {}),
        ...(o.measureHeldEveryMs !== undefined ? { measureHeldEveryMs: o.measureHeldEveryMs } : {}),
      })
    : undefined;
  bookingRun?.started.catch(() => undefined);
  return {
    started: bookingRun ? Promise.all([run.started, bookingRun.started]).then(() => undefined) : run.started,
    // 반복을 먼저 멈춘다(돌던 한 번이 끝날 때까지 기다린다). 그 뒤 소비자를 멈춰 처리 중인 키를 마치고 커밋한다
    stop: async () => {
      await recheck.stop();
      await bookingRun?.stop();
      await run.stop();
    },
  };
}
