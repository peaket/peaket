// 인시던트 모듈 조립(C-T34, ADR-0704). 저장소와 명령·경보 원천은 AppModule이 넘긴다. 경보를 보내는 작업의 타이머는 main.ts가 켠다.
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { Incidents } from './application/incidents.js';
import type { EventNames, IncidentAlerts, IncidentCommands, IncidentStore } from './domain/ports.js';
import { IncidentsController } from './inbound/incidents.controller.js';

export interface IncidentsModuleDeps {
  readonly store: IncidentStore;
  readonly commands: IncidentCommands;
  readonly alerts: IncidentAlerts;
  readonly events?: EventNames;
}

@Module({})
export class IncidentsModule {
  static register(deps: IncidentsModuleDeps): DynamicModule {
    return { module: IncidentsModule, controllers: [IncidentsController], providers: [{ provide: Incidents, inject: [CLOCK], useFactory: (clock: Clock) => new Incidents({ ...deps, clock }) }] };
  }
}
