// 뿌리 모듈: 컨텍스트 모듈을 모아 요청 경로를 연다(모듈 경계: docs/architecture.md §3.1).
// inventory(좌석 홀드·만료 반복·구매 세션)는 늘 넣고, booking(주문 생성·결제 접수)·refund(취소·환불)·priority(우선 구매)·saleControl(판매 중지 사본)·
// attendeeExport(예매자 명단)·fanRead(팬 조회)는 register 인자로 조립 값을 넘겼을 때만 넣는다. 운영 조립은 start.ts가, 시험 조립은 각 시험이 한다.
import { type DynamicModule, type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import type { Database, HotPathMetrics, HotRedis } from '@peaket/platform';
import { BoxOfficeModule, type BoxOfficeParts } from './modules/box-office/index.js';
import { type DailySales, DailySalesModule } from './modules/daily-sales/index.js';
import { ReservedSeatsModule, type ReservedSeatsParts } from './modules/reserved-seats/index.js';
import { AttendeeExportModule } from './modules/booking/attendee-export.module.js';
import { FanReadModule } from './modules/fan-read/index.js';
import { type AcceptFunnel, BookingModule, type BookingModuleDeps } from './modules/booking/index.js';
import { PriorityModule, type PriorityModuleDeps } from './modules/priority/index.js';
import { RefundModule, type RefundModuleDeps } from './modules/refund/index.js';
import { SaleControlModule, type SaleControlModuleDeps } from './modules/sale-control/index.js';
import {
  type AdmissionOptions,
  type EventSaleStore,
  type ExpirySweeperDeps,
  type HoldAttempts,
  type HoldFunnel,
  type SeatBehaviorReporter,
  InventoryModule,
  type PriorPurchaseCounts,
  type PurchaseSessionAccess,
  type SeatMap,
  type SeatMapAuto,
  type SeatMapIndex,
  type SeatMapSections,
  type SeatRebuildMarks,
  type SeatSales,
  type SeatSignals,
  type SeatStore,
} from './modules/inventory/index.js';

/**
 * 이 서비스의 응답은 모두 사용자 단위 정보라 캐시하지 않는다(ASVS v5.0.0-14.3.2). 처리기 앞의 인증 가드가 내는 거절(401·400)도 포함해 요청이 처리기에 닿기 전에
 * 머리를 단다(처리기도 오류 응답에 같은 머리를 단다). 관리 포트(/metrics·/ready)는 다른 서버라 영향이 없다
 */
const noStore = (_req: unknown, res: { setHeader(name: string, value: string): unknown }, next: () => void): void => {
  res.setHeader('cache-control', 'no-store');
  next();
};

@Module({})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStore).forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }

  /**
   * 운영은 redis, 시험은 memory를 고른다(저장소가 없을 때 조용히 메모리로 가지 않게 둘 중 하나를 꼭 적는다).
   * sessions는 createService의 purchaseSessions에 넘긴 것과 같은 객체를 넘긴다.
   * 운영(redis)은 만료 반복(ExpirySweeper)도 만들어 내보낸다. podId는 만료 임대 값(KEY_PART 모양)이다
   */
  static register(
    o: (
      | {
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
      | { memory: true; store?: SeatStore; seatMap?: SeatMap & SeatMapSections & SeatMapAuto; attempts?: HoldAttempts; signals?: SeatSignals; seatBehavior?: SeatBehaviorReporter }
    ) & {
      /** 탈퇴한 앞 계정으로 산 수(ADR-0633) */
      prior?: PriorPurchaseCounts;
      sessions: PurchaseSessionAccess;
      /** 스냅샷 API·구매 세션(BUILD_ORDER PRF-137). 없으면 스냅샷 경로를 열지 않는다 */
      admission?: AdmissionOptions;
      /** 판매 확정(Hard Sale) 저장소(BUILD_ORDER PRF-140 ①). 운영은 purchase DB가 있을 때만 넘긴다 */
      seatSales?: SeatSales;
      /** 판매 열기 내부 경로(BAT-616). 넘기면 InternalSaleOpenController를 연다 */
      saleOpen?: { events: EventSaleStore; marks: SeatRebuildMarks; holdReservedSeats?: (eventId: string) => Promise<void> };
      /**
       * 주문 생성(booking, BUILD_ORDER PRF-161). 넘기면 BookingModule.register(booking)을 함께 넣고, 없으면 주문 경로를 열지 않는다.
       * 운영은 purchase DB가 있을 때만 넘긴다(main.ts)
       */
      booking?: BookingModuleDeps;
      /** 예매 취소 견적·취소(GAT-070·GAT-080). 넘기면 취소 경로를 연다 */
      refund?: RefundModuleDeps;
      /** 우선 구매 권리 발급·회수(GAT-135). 운영은 purchase DB와 좌석 Redis가 있을 때만 넘긴다 */
      priority?: PriorityModuleDeps;
      /** 판매 중지·재개 사본(BAT-465 R-584). 운영은 purchase DB와 좌석 Redis가 있을 때만 넘긴다 */
      saleControl?: SaleControlModuleDeps;
      /** 예매자 명단 내부 HTTP(A2-03). purchase DB가 있을 때만 연다 */
      attendeeExport?: { database: Database; labels?: { resolve(eventId: string, seatIds: readonly string[]): Promise<readonly (string | undefined)[]> } };
      /** 팬 조회(SCR-066, F-06-5) purchase 내부 HTTP. purchase DB가 있을 때만 연다 */
      fanRead?: { database: Database };
      /** 매표소 판매(ADR-0648). purchase DB와 이웃 서비스 주소가 모두 있을 때만 연다 */
      boxOffice?: Pick<BoxOfficeParts, 'office' | 'sales' | 'claims' | 'exchanges' | 'refundOps'>;
      /** 유보석과 초대권(ADR-0710~0712). 매표소와 같은 조건에서 연다 */
      reservedSeats?: Pick<ReservedSeatsParts, 'board' | 'usage' | 'reserve' | 'manage' | 'invitations' | 'tickets'>;
      /** 날짜별 판매표(ADR-0720). 회차의 주인을 읽는 길이 매표소와 같아 같은 조건에서 연다 */
      dailySales?: DailySales;
      /** 핫패스 구간 진단(BAT-027). 없으면 계측하지 않는다 */
      hotPath?: HotPathMetrics;
      /**
       * 퍼널 단계 카운터(docs/observability.md §5 '처리량 급감 신호', OPS-140): 홀드(inventory)가 first_hold, 결제 접수(booking)가 payment_accepted를 센다.
       * 운영은 start.ts가 FunnelStageSignals를 만들어 서비스 레지스트리에 붙인다. 없으면 세지 않는다
       */
      funnel?: HoldFunnel & AcceptFunnel;
    },
  ): DynamicModule {
    const inventory =
      'redis' in o
        ? InventoryModule.register({
            storage: 'redis',
            redis: o.redis,
            seatMap: o.seatMap,
            attempts: o.attempts,
            podId: o.podId,
            sessions: o.sessions,
            ...(o.admission ? { admission: o.admission } : {}),
            ...(o.seatSales ? { seatSales: o.seatSales } : {}),
            ...(o.saleOpen ? { saleOpen: o.saleOpen } : {}),
            ...(o.signals ? { signals: o.signals } : {}),
            ...(o.seatBehavior ? { seatBehavior: o.seatBehavior } : {}),
            ...(o.onHoldsExpired ? { onHoldsExpired: o.onHoldsExpired } : {}),
            ...(o.priorityExpiries ? { priorityExpiries: o.priorityExpiries } : {}),
            ...(o.onPriorityGrantsExpired ? { onPriorityGrantsExpired: o.onPriorityGrantsExpired } : {}),
            ...(o.holdFreeze ? { holdFreeze: o.holdFreeze } : {}),
            ...(o.hotPath ? { hotPath: o.hotPath } : {}),
            ...(o.funnel ? { funnel: o.funnel } : {}),
            ...(o.prior ? { prior: o.prior } : {}),
          })
        : InventoryModule.register({
            storage: 'memory',
            sessions: o.sessions,
            ...(o.admission ? { admission: o.admission } : {}),
            ...(o.seatSales ? { seatSales: o.seatSales } : {}),
            ...(o.saleOpen ? { saleOpen: o.saleOpen } : {}),
            ...(o.store ? { store: o.store } : {}),
            ...(o.seatMap ? { seatMap: o.seatMap } : {}),
            ...(o.attempts ? { attempts: o.attempts } : {}),
            ...(o.signals ? { signals: o.signals } : {}),
            ...(o.seatBehavior ? { seatBehavior: o.seatBehavior } : {}),
            ...(o.hotPath ? { hotPath: o.hotPath } : {}),
            ...(o.funnel ? { funnel: o.funnel } : {}),
            ...(o.prior ? { prior: o.prior } : {}),
          });
    return {
      module: AppModule,
      imports: [
        inventory,
        ...(o.booking ? [BookingModule.register(o.funnel ? { ...o.booking, funnel: o.funnel } : o.booking)] : []),
        ...(o.refund ? [RefundModule.register(o.refund)] : []),
        ...(o.priority ? [PriorityModule.register(o.priority)] : []),
        ...(o.saleControl ? [SaleControlModule.register(o.saleControl)] : []),
        ...(o.attendeeExport ? [AttendeeExportModule.register(o.attendeeExport)] : []),
        ...(o.fanRead ? [FanReadModule.register(o.fanRead)] : []),
        ...(o.boxOffice ? [BoxOfficeModule.register(o.boxOffice)] : []),
        ...(o.reservedSeats ? [ReservedSeatsModule.register(o.reservedSeats)] : []),
        ...(o.dailySales ? [DailySalesModule.register(o.dailySales)] : []),
      ],
    };
  }
}
