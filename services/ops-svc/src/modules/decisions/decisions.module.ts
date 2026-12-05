// 결정 기록 모듈 조립(F-04-21, OPS-250, 계획 §3.6).
// 저장소·계기 원천은 넘긴 것이 먼저다. 없으면 DB 갈래는 DrizzleDecisionStore, 메모리 갈래는 MemoryDecisionStore를 만들고,
// 계기 원천은 두 갈래 모두 UnavailableDecisionTriggerSource(503)다. 실제 원천(리포트 스냅샷·ClickHouse)은 후속이다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, type Clock, type Database } from '@peaket/platform';
import { CreateDecision } from './application/create-decision.js';
import { GetDecision } from './application/get-decision.js';
import { ListDecisions } from './application/list-decisions.js';
import { UpdateDecision } from './application/update-decision.js';
import { DrizzleDecisionStoreImpl } from './adapters/db/drizzle-decision-store.impl.js';
import { MemoryDecisionStore } from './adapters/memory-decision-store.js';
import { UnavailableDecisionTriggerSource } from './adapters/unavailable-decision-trigger-source.js';
import { DECISION_STORE, DECISION_TRIGGER_SOURCE, type DecisionStore, type DecisionTriggerSource } from './domain/ports.js';
import { OpsDecisionsController } from './inbound/ops-decisions.controller.js';

export interface DecisionsModuleDeps {
  readonly database?: Database;
  readonly store?: DecisionStore;
  readonly triggerSource?: DecisionTriggerSource;
}

@Module({})
export class DecisionsModule {
  static register(o: DecisionsModuleDeps = {}): DynamicModule {
    const store: Provider = o.store
      ? { provide: DECISION_STORE, useValue: o.store }
      : o.database
        ? { provide: DECISION_STORE, useFactory: (clock: Clock) => new DrizzleDecisionStoreImpl(o.database!, clock), inject: [CLOCK] }
        : { provide: DECISION_STORE, useFactory: (clock: Clock) => new MemoryDecisionStore(clock), inject: [CLOCK] };
    // 메모리 계기 원천은 시험이 직접 넘긴다(디폴트로 쓰지 않는다: 규칙 없음 422로 속이지 않는다)
    const triggerSource: Provider = { provide: DECISION_TRIGGER_SOURCE, useValue: o.triggerSource ?? new UnavailableDecisionTriggerSource() };

    return {
      module: DecisionsModule,
      controllers: [OpsDecisionsController],
      providers: [
        store,
        triggerSource,
        {
          provide: CreateDecision,
          useFactory: (s: DecisionStore, t: DecisionTriggerSource) => new CreateDecision({ store: s, triggerSource: t }),
          inject: [DECISION_STORE, DECISION_TRIGGER_SOURCE],
        },
        { provide: ListDecisions, useFactory: (s: DecisionStore) => new ListDecisions({ store: s }), inject: [DECISION_STORE] },
        { provide: GetDecision, useFactory: (s: DecisionStore) => new GetDecision({ store: s }), inject: [DECISION_STORE] },
        { provide: UpdateDecision, useFactory: (s: DecisionStore) => new UpdateDecision({ store: s }), inject: [DECISION_STORE] },
      ],
      exports: [DECISION_STORE, DECISION_TRIGGER_SOURCE],
    };
  }
}
