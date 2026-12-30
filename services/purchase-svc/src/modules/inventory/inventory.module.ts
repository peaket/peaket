// 모듈 조립 파일: inventory 포트에 어댑터를 묶는다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, type Clock, HOT_PATH_METRICS, type HotPathMetrics, type HotRedis, INTERNAL_TOKEN, InternalTokenGuard, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import type { PurchaseSessionAccess } from './adapters/memory-purchase-sessions.js';
import { OpenPurchaseSession } from './application/open-purchase-session.js';
import { OpenSale } from './application/open-sale.js';
import { EndPurchaseSession, type EndPurchaseSessionDeps } from './application/end-purchase-session.js';
import { SetPurchasePresence } from './application/set-purchase-presence.js';
import { ReadSeatSnapshot } from './application/read-seat-snapshot.js';
import { SessionSweeper } from './application/session-sweeper.js';
import type { AdmissionKeys, AdmissionKeySource } from './domain/admission-token.js';
import { MemorySeatMap } from './adapters/memory-seat-map.js';
import { MemorySeatStore } from './adapters/memory-seat-store.js';
import { RecordingHoldAttempts } from './adapters/recording-hold-attempts.js';
import { SEAT_BEHAVIOR, type SeatBehaviorReporter } from './application/seat-behavior.js';
import { RedisSeatStore, SEAT_REDIS } from './adapters/redis-seat-store.js';
import { RedisSweepLeases } from './adapters/redis-sweep-leases.js';
import { ExpirySweeper, type ExpirySweeperDeps } from './application/expiry-sweeper.js';
import { HoldSeats } from './application/hold-seats.js';
import { PRIOR_PURCHASES, type PriorPurchaseCounts } from './domain/withdrawn-buyer.js';
import { ManageHolds } from './application/manage-holds.js';
import { LogGate, OOM_WARN_GATE } from './application/log-gate.js';
import {
  HOLD_ATTEMPTS,
  type HoldAttempts,
  noSeatSignals,
  PURCHASE_SESSIONS,
  type PurchaseSessionStore,
  SEAT_MAP,
  SEAT_MAP_AUTO,
  SEAT_MAP_SECTIONS,
  SEAT_SALES,
  SEAT_SNAPSHOTS,
  HOLD_FUNNEL,
  type HoldFunnel,
  type SessionEndedLog,
  type SessionIndex,
  type SeatMapSections,
  type SeatSales,
  type SeatSnapshots,
  type SessionStartedLog,
  SEAT_SIGNALS,
  SEAT_STORE,
  type EventSaleStore,
  type SeatMap,
  type SeatMapAuto,
  type SeatMapIndex,
  type SeatMapTiers,
  type SeatRebuildMarks,
  type SeatSignals,
  type SeatStore,
  SWEEP_LEASES,
  type SweepLeases,
} from './domain/ports.js';
import { HoldLifecycleController } from './inbound/hold-lifecycle.controller.js';
import { HoldsController } from './inbound/holds.controller.js';
import { InternalSaleOpenController } from './inbound/internal-sale-open.controller.js';
import { InternalSeatSectionsController } from './inbound/internal-seat-sections.controller.js';
import { PurchaseSessionController } from './inbound/purchase-session.controller.js';
import { SnapshotController } from './inbound/snapshot.controller.js';

/**
 * 스냅샷 API와 구매 세션의 조립 값(BUILD_ORDER PRF-137). 주면 SnapshotController를 켠다.
 * 요청 인증 훅의 sessions(PurchaseSessionAccess)와 같은 저장소를 가리켜야 같은 세션을 본다
 */
export interface AdmissionOptions {
  /** 구매 세션 저장소(열기·끝내기) */
  store: PurchaseSessionStore;
  /** SESSION_STARTED를 회차 Stream에 더하는 길 */
  startedLog: SessionStartedLog;
  /** SESSION_ENDED를 더하는 길(BUILD_ORDER PRF-138). 있으면 구매 세션 나가기 경로(PurchaseSessionController)와 끝내기 유스케이스를 연다 */
  endedLog?: SessionEndedLog;
  /** 구매 세션 정리 색인(BUILD_ORDER PRF-138). endedLog와 함께 있고 저장소가 redis이면 정리 반복(SessionSweeper)을 만들어 내보낸다 */
  index?: SessionIndex;
  /** 입장 토큰 공개키 묶음: 정적 묶음(local·ci PEAKET_ADMISSION_JWKS)이나 주기 읽기(AdmissionJwksLoader, PEAKET_ADMISSION_JWKS_URL) */
  keys: AdmissionKeys | AdmissionKeySource;
  /** 입장 토큰 발급자(PEAKET_ADMISSION_ISSUER) */
  issuer: string;
  /** 구매 세션을 끝낸 뒤 부를 고리(EndPurchaseSession onEnded, BUILD_ORDER PRF-172). 운영은 purchase DB가 있을 때 booking OrderExpiry.onSessionEnded를 잇는다 */
  onSessionEnded?: EndPurchaseSessionDeps['onEnded'];
  /** 홀드 다시 읽기·해제·연장(BUILD_ORDER HOT-070). 있으면 그 경로를 열고, 세션이 끝나면 홀드 좌석 목록을 닫고 홀드를 푼다(ADR-0512) */
  manageHolds?: ManageHolds;
}

export type InventoryModuleOptions = (
  /**
   * 운영: 좌석 Redis. 좌석맵 판과 시도 기록은 꼭 넘긴다(운영 좌석맵 판·HoldAttempt 보내기가 아직 없어 main.ts가 빈 메모리 판·버리는 기록을 넘긴다).
   * 1초 만료 반복(ExpirySweeper)을 만들어 내보낸다(RedisSeatStore·RedisSweepLeases, 임대 값 podId). 켜고 끄는 것은 main.ts다(시작 때 start, SIGTERM 때 stop).
   * onHoldsExpired는 만료로 푼 홀드를 알리는 고리다(BUILD_ORDER PRF-172. 운영은 purchase DB가 있을 때 booking OrderExpiry.onHoldsExpired를 잇는다)
   */
  | {
      storage: 'redis';
      redis: HotRedis;
      seatMap: SeatMap & SeatMapIndex & SeatMapSections & SeatMapAuto;
      attempts: HoldAttempts;
      podId: string;
      signals?: SeatSignals;
      seatBehavior?: SeatBehaviorReporter;
      onHoldsExpired?: ExpirySweeperDeps['onHoldsExpired'];
      priorityExpiries?: ExpirySweeperDeps['priorityExpiries'];
      onPriorityGrantsExpired?: ExpirySweeperDeps['onPriorityGrantsExpired'];
      holdFreeze?: { pauseView: NonNullable<ExpirySweeperDeps['pauseView']>; lifecycle: NonNullable<ExpirySweeperDeps['lifecycle']> };
    }
  /**
   * 시험: 넘기지 않은 것은 새로 만든다(저장소 MemorySeatStore(주입 Clock), 좌석맵 MemorySeatMap, 시도 기록 RecordingHoldAttempts, 지표 버림).
   * 만료 반복은 만들지 않는다(시험은 ExpirySweeper를 직접 만들어 손으로 tick한다)
   */
  | { storage: 'memory'; store?: SeatStore; seatMap?: SeatMap & SeatMapSections & SeatMapAuto; attempts?: HoldAttempts; signals?: SeatSignals; seatBehavior?: SeatBehaviorReporter }
) & {
  /** 탈퇴한 앞 계정으로 산 수(ADR-0633). 없으면 잇지 않는다 */
  prior?: PriorPurchaseCounts;
  /** 스냅샷 API·구매 세션. 없으면 스냅샷 경로를 열지 않는다(기존 시험·조립) */
  admission?: AdmissionOptions;
  /** 구매 세션. createService의 purchaseSessions에 넘긴 것과 같은 객체여야 한다(요청 서명 확인과 세션 읽기가 같은 세션을 본다) */
  sessions: PurchaseSessionAccess;
  /** 판매 확정(Hard Sale) 저장소(BUILD_ORDER PRF-140 ①, 운영은 DrizzleSeatSales). 부르는 쪽(결제 접수 Saga)은 PRF-160이다. 없으면 SEAT_SALES를 내놓지 않는다 */
  seatSales?: SeatSales;
  /**
   * 판매 열기(BAT-616 LCH-080, ADR-0327): core-svc 판매 승인이 부르는 내부 경로. 넘기면 컨트롤러와 유스케이스를 연다.
   * 운영은 purchase DB가 있을 때만 넘긴다(start.ts). 없으면 경로 자체를 열지 않는다
   */
  saleOpen?: { events: EventSaleStore; marks: SeatRebuildMarks; holdReservedSeats?: (eventId: string) => Promise<void> };
  /** 핫패스 구간 진단(BAT-027). 없으면 계측하지 않는다 */
  hotPath?: HotPathMetrics;
  /** 퍼널 단계 first_hold 셈(OPS-140). 없으면 세지 않는다 */
  funnel?: HoldFunnel;
};

/** 서비스 로거는 없어도 된다(시험 조립) */
const OPTIONAL_LOGGER = { token: PLATFORM_LOGGER, optional: true };

type RedisStorageOptions = Extract<InventoryModuleOptions, { storage: 'redis' }>;
type MemoryStorageOptions = Extract<InventoryModuleOptions, { storage: 'memory' }>;

/** 운영 좌석 저장소·좌석맵 판·시도 기록과 만료 반복(ExpirySweeper) */
function redisStorageProviders(o: RedisStorageOptions): Provider[] {
  return [
    { provide: SEAT_REDIS, useValue: o.redis },
    // 저장소에 서비스 로거와 주입 Clock을 넘긴다(saleEvents가 거른 값의 수를 파드마다 60초에 한 줄까지 남긴다, L8·C3)
    {
      provide: SEAT_STORE,
      useFactory: (redis: HotRedis, clock: Clock, logger?: PlatformLogger) => new RedisSeatStore(redis, logger, clock),
      inject: [SEAT_REDIS, CLOCK, OPTIONAL_LOGGER],
    },
    { provide: SWEEP_LEASES, useClass: RedisSweepLeases },
    { provide: SEAT_MAP, useValue: o.seatMap },
    { provide: SEAT_MAP_AUTO, useExisting: SEAT_MAP },
    { provide: HOLD_ATTEMPTS, useValue: o.attempts },
    {
      provide: ExpirySweeper,
      useFactory: (store: RedisSeatStore, seatMap: SeatMap & SeatMapIndex, leases: SweepLeases, clock: Clock, s: SeatSignals, gate: LogGate, logger?: PlatformLogger) =>
        new ExpirySweeper({
          expiries: store,
          seatMap,
          leases,
          clock,
          podId: o.podId,
          signals: s,
          oomWarnGate: gate,
          ...(logger ? { logger } : {}),
          ...(o.onHoldsExpired ? { onHoldsExpired: o.onHoldsExpired } : {}),
          ...(o.priorityExpiries ? { priorityExpiries: o.priorityExpiries } : {}),
          ...(o.onPriorityGrantsExpired ? { onPriorityGrantsExpired: o.onPriorityGrantsExpired } : {}),
          ...(o.holdFreeze ?? {}),
        }),
      inject: [SEAT_STORE, SEAT_MAP, SWEEP_LEASES, CLOCK, SEAT_SIGNALS, OOM_WARN_GATE, OPTIONAL_LOGGER],
    },
  ];
}

/** 시험 좌석 저장소·좌석맵 판·시도 기록. 넘기지 않은 것은 새로 만든다 */
function memoryStorageProviders(o: MemoryStorageOptions): Provider[] {
  return [
    o.store
      ? { provide: SEAT_STORE, useValue: o.store }
      : { provide: SEAT_STORE, useFactory: (clock: Clock, logger?: PlatformLogger) => new MemorySeatStore(clock, logger), inject: [CLOCK, OPTIONAL_LOGGER] },
    { provide: SEAT_MAP, useValue: o.seatMap ?? new MemorySeatMap() },
    { provide: SEAT_MAP_AUTO, useExisting: SEAT_MAP },
    { provide: HOLD_ATTEMPTS, useValue: o.attempts ?? new RecordingHoldAttempts() },
  ];
}

/** 스냅샷 API와 구매 세션 열기·끝내기·접속 표시 */
function admissionProviders(admission: AdmissionOptions): Provider[] {
  const { endedLog } = admission;
  return [
    { provide: SEAT_SNAPSHOTS, useExisting: SEAT_STORE },
    { provide: SEAT_MAP_SECTIONS, useExisting: SEAT_MAP },
    {
      provide: OpenPurchaseSession,
      useFactory: (clock: Clock, logger?: PlatformLogger) =>
        new OpenPurchaseSession({ store: admission.store, log: admission.startedLog, keys: admission.keys, issuer: admission.issuer, clock, ...(logger ? { logger } : {}) }),
      inject: [CLOCK, OPTIONAL_LOGGER],
    },
    ...(endedLog
      ? [
          {
            provide: EndPurchaseSession,
            useFactory: (clock: Clock, signals: SeatSignals, logger?: PlatformLogger) =>
              new EndPurchaseSession({ store: admission.store, ended: endedLog, clock, signals, ...(logger ? { logger } : {}), ...(admission.onSessionEnded ? { onEnded: admission.onSessionEnded } : {}), ...(admission.manageHolds ? { releaseHolds: admission.manageHolds } : {}) }),
            inject: [CLOCK, SEAT_SIGNALS, OPTIONAL_LOGGER],
          } satisfies Provider,
        ]
      : []),
    {
      provide: SetPurchasePresence,
      useFactory: (logger?: PlatformLogger) =>
        new SetPurchasePresence({
          store: admission.store,
          ...(admission.index ? { index: admission.index } : {}),
          ...(logger ? { logger } : {}),
        }),
      inject: [OPTIONAL_LOGGER],
    },
    {
      provide: ReadSeatSnapshot,
      useFactory: (opener: OpenPurchaseSession, seatMap: SeatMap & SeatMapSections, snapshots: SeatSnapshots, clock: Clock) => {
        // 메모리 시험에서 넘긴 SeatStore가 스냅샷 읽기를 하지 않으면 시작 때 알린다
        if (typeof (snapshots as Partial<SeatSnapshots>).read !== 'function') throw new Error('스냅샷 API를 열려면 SeatSnapshots를 구현한 좌석 저장소가 필요하다');
        return new ReadSeatSnapshot({ opener, seatMap, snapshots, clock });
      },
      inject: [OpenPurchaseSession, SEAT_MAP_SECTIONS, SEAT_SNAPSHOTS, CLOCK],
    },
  ];
}

/** 구매 세션 정리 반복(BUILD_ORDER PRF-138): 운영(redis)이고 종료 사건 길·정리 색인이 있을 때만 만든다. 켜고 끄는 것은 main.ts다 */
function sessionSweeperProviders(o: InventoryModuleOptions): Provider[] {
  if (o.storage !== 'redis' || !o.admission?.endedLog || !o.admission.index) return [];
  const { admission, podId } = o;
  const { index } = o.admission;
  return [
    {
      provide: SessionSweeper,
      useFactory: (store: RedisSeatStore, leases: SweepLeases, ending: EndPurchaseSession, clock: Clock, logger?: PlatformLogger) =>
        new SessionSweeper({
          store: admission.store,
          index,
          expiries: store,
          leases,
          ending,
          clock,
          podId,
          ...(logger ? { logger: logger as never } : {}),
        }),
      inject: [SEAT_STORE, SWEEP_LEASES, EndPurchaseSession, CLOCK, OPTIONAL_LOGGER],
    },
  ];
}

/** 판매 열기(BAT-616): core-svc 승인이 부르는 내부 경로. 좌석 저장소·좌석맵 판·purchase DB 저장소를 함께 쓴다 */
function saleOpenProvidersOf(saleOpen: NonNullable<InventoryModuleOptions['saleOpen']>): Provider[] {
  return [
    {
      provide: OpenSale,
      useFactory: (store: SeatStore, seatMap: SeatMap & SeatMapTiers, clock: Clock) => new OpenSale({ events: saleOpen.events, marks: saleOpen.marks, seats: store, seatMap, clock, holdReservedSeats: saleOpen.holdReservedSeats }),
      inject: [SEAT_STORE, SEAT_MAP, CLOCK],
    },
    { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
    InternalTokenGuard,
  ];
}

@Module({})
export class InventoryModule {
  static register(o: InventoryModuleOptions): DynamicModule {
    const signals: Provider = { provide: SEAT_SIGNALS, useValue: o.signals ?? noSeatSignals };
    const seatBehavior: Provider[] = o.seatBehavior ? [{ provide: SEAT_BEHAVIOR, useValue: o.seatBehavior }] : [];
    // 메모리 부족 경고 문: 받는 층과 만료 반복이 나눈다(파드마다 1초에 한 줄, L6)
    const oomGate: Provider = { provide: OOM_WARN_GATE, useFactory: (clock: Clock) => new LogGate(clock), inject: [CLOCK] };
    const storage = o.storage === 'redis' ? redisStorageProviders(o) : memoryStorageProviders(o);
    const snapshotProviders = o.admission ? admissionProviders(o.admission) : [];
    const sessionSweeperProvider = sessionSweeperProviders(o);
    const saleOpenProviders = o.saleOpen ? saleOpenProvidersOf(o.saleOpen) : [];
    const saleOpenControllers = o.saleOpen ? [InternalSaleOpenController, InternalSeatSectionsController] : [];
    return {
      module: InventoryModule,
      controllers: [
        ...(o.admission ? [HoldsController, SnapshotController, ...(o.admission.manageHolds ? [HoldLifecycleController] : []), ...(o.admission.endedLog ? [PurchaseSessionController] : [])] : [HoldsController]),
        ...saleOpenControllers,
      ],
      providers: [
        HoldSeats,
        ...(o.admission?.manageHolds ? [{ provide: ManageHolds, useValue: o.admission.manageHolds }] : []),
        ...storage,
        ...seatBehavior,
        ...snapshotProviders,
        ...sessionSweeperProvider,
        ...saleOpenProviders,
        ...(o.seatSales ? [{ provide: SEAT_SALES, useValue: o.seatSales }] : []),
        signals,
        oomGate,
        ...(o.hotPath ? [{ provide: HOT_PATH_METRICS, useValue: o.hotPath }] : []),
        ...(o.funnel ? [{ provide: HOLD_FUNNEL, useValue: o.funnel }] : []),
        ...(o.prior ? [{ provide: PRIOR_PURCHASES, useValue: o.prior }] : []),
        { provide: PURCHASE_SESSIONS, useValue: o.sessions },
      ],
      exports: o.storage === 'redis' ? [HoldSeats, ExpirySweeper, ...(sessionSweeperProvider.length > 0 ? [SessionSweeper] : []), ...(o.saleOpen ? [OpenSale] : [])] : [HoldSeats, ...(o.saleOpen ? [OpenSale] : [])],
    };
  }
}
