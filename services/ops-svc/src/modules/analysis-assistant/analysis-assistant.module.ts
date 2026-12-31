// 분석 도우미 모듈 조립(F-04-29, ADR-0669). 저장소와 AI는 AppModule이 넘긴다. 조립 값이 없으면 경로는 '아직 켜지 않음'으로 답한다.
import { type DynamicModule, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { CLOCK, PLATFORM_LOGGER, type Clock, type PlatformLogger } from '@peaket/platform';
import { LogSignals } from './adapters/log-signals.js';
import { AssistantAccess } from './application/access.js';
import { QuestionSolver } from './application/answer-question.js';
import { Pins } from './application/pins.js';
import { QuestionWorker } from './application/question-worker.js';
import { Questions } from './application/questions.js';
import { Reviews } from './application/reviews.js';
import { Settings } from './application/settings.js';
import type { AnalyticsReader, AssistantAuditLog, EventDirectory, PinStore, QuestionStore, ReviewStore, SettingsStore } from './domain/ports.js';
import { dollars } from './domain/spend.js';
import { AssistantController } from './inbound/assistant.controller.js';
import { AssistantManagementController } from './inbound/assistant-management.controller.js';
import type { AssistantWiring } from './wiring.js';

export interface AnalysisAssistantDeps {
  readonly questions: QuestionStore & ReviewStore;
  readonly pins: PinStore;
  readonly settings: SettingsStore;
  readonly auditLog: AssistantAuditLog;
  /** 경보 전달이 필요한 로그를 받는 어댑터는 조립이 만든다 */
  readonly wiring?: AssistantWiring;
}

const SERVICES = Symbol('ANALYSIS_ASSISTANT_SERVICES');
const SILENT = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as PlatformLogger;

/** 분석 저장소가 없는 조립. 여기까지 오기 전에 access가 닫지만, 와도 아무것도 읽지 않는다 */
const NO_READER: AnalyticsReader = { query: () => Promise.reject(new Error('분석 저장소가 없다')), isGuarded: async () => false };
const NO_EVENTS: EventDirectory = { facts: async () => [], previousOf: async () => undefined, find: async () => [] };
const NO_LIMITS = { totalMicros: dollars(0), sqlMicros: dollars(0) };

export interface AssistantServices {
  readonly access: AssistantAccess;
  readonly questions: Questions;
  readonly pins: Pins;
  readonly reviews: Reviews;
  readonly settings: Settings;
  readonly worker: QuestionWorker;
}

export function assistantServices(d: AnalysisAssistantDeps, clock: Pick<Clock, 'now'>, log: Pick<PlatformLogger, 'info' | 'warn' | 'error'>): AssistantServices {
  const now = () => clock.now();
  const signals = new LogSignals(log);
  const { reader = NO_READER, events = NO_EVENTS, limits = NO_LIMITS, isRehearsal = false, router, sqlWriter, warnings = [] } = d.wiring ?? {};
  for (const warning of warnings) log.warn({ kind: 'analysis_assistant' }, warning);
  const ai = { ...(router ? { router } : {}), ...(sqlWriter ? { sqlWriter } : {}) };
  const access = new AssistantAccess({ settings: d.settings, questions: d.questions, reviews: d.questions, reader, limits, isRehearsal, now, ...ai });
  const solver = { solve: router ? solveWith(new QuestionSolver({ router, reader, events, questions: d.questions, signals, now, ...(sqlWriter ? { sqlWriter } : {}) })) : () => Promise.reject(new Error('AI가 없다')) };
  const worker = new QuestionWorker({ questions: d.questions, solver, signals, now, onError: (error) => log.error({ err: error, kind: 'analysis_assistant' }, '분석 도우미가 질문을 풀다 멈췄다') });
  const questions = new Questions({ access, questions: d.questions, worker, auditLog: d.auditLog, now });
  return {
    access,
    questions,
    worker,
    pins: new Pins({ questions, pins: d.pins, reader, events, onStoreError: (code) => signals.storeError(code), now }),
    reviews: new Reviews({ access, settings: d.settings, questions: d.questions, reviews: d.questions, auditLog: d.auditLog, now }),
    settings: new Settings({ settings: d.settings, access, limits, now }),
  };
}
const solveWith = (solver: QuestionSolver): QuestionSolver['solve'] => (question, permission, signal) => solver.solve(question, permission, signal);

@Module({})
export class AnalysisAssistantModule implements OnApplicationShutdown {
  constructor(@Inject(SERVICES) private readonly services: AssistantServices) {}

  static register(deps: AnalysisAssistantDeps): DynamicModule {
    const from = <K extends keyof AssistantServices>(provide: abstract new (...args: never[]) => AssistantServices[K], key: K) => ({ provide, inject: [SERVICES], useFactory: (s: AssistantServices) => s[key] });
    return {
      module: AnalysisAssistantModule,
      controllers: [AssistantController, AssistantManagementController],
      providers: [
        { provide: SERVICES, inject: [CLOCK, { token: PLATFORM_LOGGER, optional: true }], useFactory: (clock: Clock, log?: PlatformLogger) => assistantServices(deps, clock, log ?? SILENT) },
        from(AssistantAccess, 'access'),
        from(Questions, 'questions'),
        from(Pins, 'pins'),
        from(Reviews, 'reviews'),
        from(Settings, 'settings'),
      ],
    };
  }

  /** 내려가는 파드의 질문은 끊는다. 남은 질문은 120초 뒤 실패로 보인다 */
  onApplicationShutdown(): void {
    this.services.worker.stopAll();
  }
}
