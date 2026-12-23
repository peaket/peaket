// 차례 임박 웹 푸시 신청 모듈(ADR-0533). 배경 일꾼은 시작 파일이 만든다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { EventSchedules } from '../entry/index.js';
import { RequestTurnAlert } from './application/request-turn-alert.js';
import type { TurnAlertStore } from './domain/turn-alert.js';
import { TurnAlertController } from './inbound/turn-alert.controller.js';

@Module({})
export class TurnAlertModule {
  /** 넘기지 않으면(알림 서비스 주소 없음) 신청은 늘 503이다 */
  static register(o?: { store: TurnAlertStore; schedules: EventSchedules }): DynamicModule {
    return { module: TurnAlertModule, controllers: [TurnAlertController], providers: o ? [{ provide: RequestTurnAlert, useValue: new RequestTurnAlert(o.store, o.schedules) }] : [] };
  }
}
