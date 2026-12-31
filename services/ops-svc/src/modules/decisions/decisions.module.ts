// 결정 기록 모듈 조립(docs/features/analytics.md §10.3, F-04-21-close). 저장소(메모리·Drizzle)와 계기 판정(리포트 저장소)은
// AppModule이 만들어 넘긴다. 같은 저장소를 리포트 생성 작업의 DecisionLookup(reportDecisionLookup)도 읽는다.
import { type DynamicModule, Module } from '@nestjs/common';
import { type Clock, CLOCK } from '@peaket/platform';
import { DecisionRecords } from './application/decision-records.js';
import type { DecisionStore, DecisionTriggerSource, RuleTrialTriggerSource } from './domain/ports.js';
import { OpsDecisionsController } from './inbound/ops-decisions.controller.js';

export interface DecisionsModuleDeps {
  readonly store: DecisionStore;
  readonly triggers: DecisionTriggerSource;
  readonly trials?: RuleTrialTriggerSource;
}

@Module({})
export class DecisionsModule {
  static register(deps: DecisionsModuleDeps): DynamicModule {
    return {
      module: DecisionsModule,
      controllers: [OpsDecisionsController],
      providers: [
        {
          provide: DecisionRecords,
          useFactory: (clock: Clock) => new DecisionRecords({ store: deps.store, triggers: deps.triggers, ...(deps.trials ? { trials: deps.trials } : {}), clock }),
          inject: [CLOCK],
        },
      ],
    };
  }
}
