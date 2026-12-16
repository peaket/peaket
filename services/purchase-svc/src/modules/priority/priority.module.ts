// 우선 구매 모듈 조립(GAT-135). 저장소·좌석·취소표 읽기는 AppModule/start가 골라 넘긴다.
// 포트마다 Symbol 토큰을 두는 이유: 포트는 실행할 때 사라지는 인터페이스라 Nest가 타입만으로는 무엇을 넣을지 고르지 못한다.
// 유스케이스는 useFactory로 만든다: 주입 시계(CLOCK)를 생성자 인자로 받아야 하기 때문이다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, type Clock, INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import type { SeatMap } from '../inventory/index.js';
import { GrantPriorityPurchase } from './application/grant-priority-purchase.js';
import { WithdrawPriorityGrant } from './application/withdraw-priority-grant.js';
import type { CancelledTickets, PriorityGrantLogger, PriorityGrantStore, PrioritySeatCandidates, PrioritySeatHolds, PrioritySeatSales } from './domain/ports.js';
import { PriorityGrantController } from './inbound/priority-grant.controller.js';

/** 우선 구매 권리 저장소 */
export const PRIORITY_GRANTS = Symbol('purchase.PRIORITY_GRANTS');
/** 취소한 표의 좌석·등급·가격 읽기(그 부정 예매 사건의 취소만) */
export const PRIORITY_CANCELLED_TICKETS = Symbol('purchase.PRIORITY_CANCELLED_TICKETS');
/** 우선 구매 보류 좌석 묶기·풀기 */
export const PRIORITY_SEAT_HOLDS = Symbol('purchase.PRIORITY_SEAT_HOLDS');
/** 같은 등급의 후보 좌석 */
export const PRIORITY_SEAT_CANDIDATES = Symbol('purchase.PRIORITY_SEAT_CANDIDATES');
/** 좌석맵 판(좌석 확인·가격) */
export const PRIORITY_SEAT_MAP = Symbol('purchase.PRIORITY_SEAT_MAP');

export interface PriorityModuleDeps {
  readonly grants: PriorityGrantStore;
  readonly cancelled: CancelledTickets;
  readonly seats: PrioritySeatHolds;
  readonly candidates: PrioritySeatCandidates;
  readonly seatMap: Pick<SeatMap, 'resolve' | 'config'>;
  /** 활성 판매 행 대조(없으면 대조하지 않는다. 시험 대역) */
  readonly sales?: PrioritySeatSales;
  /** DB 실패 보상(보류 해제) 실패를 재시도 표시로 남긴다 */
  readonly logger?: PriorityGrantLogger;
}

@Module({})
export class PriorityModule {
  /** 넘긴 의존을 토큰에 묶고 유스케이스·처리기를 만든다. 내부 HTTP 경로라 내부 토큰 가드도 함께 넣는다 */
  static register(deps: PriorityModuleDeps): DynamicModule {
    const providers: Provider[] = [
      { provide: PRIORITY_GRANTS, useValue: deps.grants },
      { provide: PRIORITY_CANCELLED_TICKETS, useValue: deps.cancelled },
      { provide: PRIORITY_SEAT_HOLDS, useValue: deps.seats },
      { provide: PRIORITY_SEAT_CANDIDATES, useValue: deps.candidates },
      { provide: PRIORITY_SEAT_MAP, useValue: deps.seatMap },
      {
        provide: GrantPriorityPurchase,
        useFactory: (clock: Clock) => new GrantPriorityPurchase({ ...deps, clock }),
        inject: [CLOCK],
      },
      {
        provide: WithdrawPriorityGrant,
        useFactory: (clock: Clock) => new WithdrawPriorityGrant(deps.grants, () => clock.now(), { seats: deps.seats, seatMap: deps.seatMap }),
        inject: [CLOCK],
      },
      { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
      InternalTokenGuard,
    ];
    return { module: PriorityModule, controllers: [PriorityGrantController], providers };
  }
}
