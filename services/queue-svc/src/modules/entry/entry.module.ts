// 모듈 조립 파일: 진입 포트에 어댑터를 묶는다.
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock, type ExternalHttpClient, HOT_PATH_METRICS, type HotPathMetrics, type HotRedis, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { QUEUE_ENTRY_LEDGER, QUEUE_ENTRY_RECORDER, type QueueEntryLedger, type QueueEntryRecorder } from '../entry-record/index.js';
import { MemoryEntryStore, MemoryEventSchedules, MemoryShuffleCommits } from './adapters/memory-entry-store.js';
import { QUEUE_REDIS, QUEUE_WAIT_REDIS, RedisEntryStore, RedisShuffleCommits } from './adapters/redis-entry-store.js';
import { RedisEventSchedules } from './adapters/redis-event-schedules.js';
import { OpsAuditShuffleDisclosures } from './adapters/ops-audit-disclosures.js';
import { MemoryWithdrawnKeys } from './adapters/memory-withdrawn-keys.js';
import { RedisWithdrawnKeys } from './adapters/redis-withdrawn-keys.js';
import { PurgeWithdrawnKeys } from './application/purge-withdrawn-keys.js';
import { DEFAULT_ENTRY_OPTIONS, ENTRY_OPTIONS, EnterQueue, type EntryOptions } from './application/enter-queue.js';
import { IssuePreverification } from './application/issue-preverification.js';
import { JoinLobby } from './application/join-lobby.js';
import { LeaveQueue } from './application/leave-queue.js';
import { ShuffleCommits } from './application/shuffle-commits.js';
import { ARRIVAL_COOKIES, ARRIVAL_SIGNALS, type ArrivalCookies, type ArrivalSignals, ELIGIBILITY_SIGNALS, type EligibilitySignals, ENTRY_STORE, EVENT_SCHEDULES, type EventSchedules, FIRST_VISIT_COOKIES, FIRST_VISIT_SIGNALS, type FirstVisitCookies, type FirstVisitSignals, LEAVE_SIGNALS, type LeaveSignals, DEGRADED_LIMITS, type DegradedLimits, LOBBY_SIGNALS, type LobbySignals, noSealer, QUEUE_COUNTS, type QueueCounts, QUEUE_TOKENS, type QueueTokens, RISK, type RiskPort, SEED_SEALER, type SeedSealer, SHUFFLE_COMMIT_STORE, SHUFFLE_DISCLOSURES, WITHDRAWN_KEYS } from './domain/ports.js';
import { EligibilityLog } from './application/eligibility-log.js';
import { QueueController } from './inbound/queue.controller.js';

/** waitRedis: RB-05 복제 확인(WAIT) 전용 연결(ADR-0186). 없으면 공유 연결. plainFifo: 순수 선착순 시험 값(local·ci만, ADR-0459 결정 6) */
export type EntryModuleOptions = ({ storage: 'redis'; redis: HotRedis; waitRedis?: HotRedis; plainFifo?: boolean } | { storage: 'memory'; schedules?: EventSchedules }) & {
  tokens: QueueTokens;
  risk: RiskPort;
  options?: Partial<EntryOptions>;
  /** 도착 시각 쿠키 읽기(키 환경 값이 없으면 넘기지 않는다: 쿠키 없는 일반 진입뿐이다, ADR-0223) */
  arrivals?: ArrivalCookies;
  arrivalSignals?: ArrivalSignals;
  firstVisit?: FirstVisitCookies;
  firstVisitSignals?: FirstVisitSignals;
  /** 시드 봉인(운영 KMS 어댑터 전에는 local·ci·demo의 시험 봉인만, 없으면 공시 때 503) */
  sealer?: SeedSealer;
  lobbySignals?: LobbySignals;
  leaveSignals?: LeaveSignals;
  /** 관제 1초 대기 집계(F-04-20) */
  counts?: QueueCounts;
  /** 위험 판정을 받지 못할 때의 파드 메모리 한도(운영 조립이 넣는다, docs/features/bot-defense.md §11.2) */
  degradedLimits?: DegradedLimits;
  /** 판매 자격 대조 지표(ADR-0265 결정 9). 없으면 세지 않는다 */
  eligibilitySignals?: EligibilitySignals;
  /** 핫패스 구간 진단(BAT-027). 없으면 계측하지 않는다 */
  hotPath?: HotPathMetrics;
  /** 셔플 커밋 공시를 ops 감사 체인에 보낼 ops-svc 내부 HTTP(BAT-355, ADR-0341 결정 7). 없으면 지금의 정규 로그 줄만 남긴다 */
  opsAudit?: { ops: Pick<ExternalHttpClient, 'request'>; internalToken?: string };
  /** OPS-190 사람별 대기 원장·기록기. 없으면 대기 기록을 내지 않는다(시험 기본값) */
  entryRecord?: { ledger: QueueEntryLedger; recorder: QueueEntryRecorder };
};

@Module({})
export class EntryModule {
  static register(o: EntryModuleOptions): DynamicModule {
    const storage =
      o.storage === 'redis'
        ? [
            { provide: QUEUE_REDIS, useValue: o.redis },
            ...(o.waitRedis ? [{ provide: QUEUE_WAIT_REDIS, useValue: o.waitRedis }] : []),
            { provide: ENTRY_STORE, useClass: RedisEntryStore },
            { provide: EVENT_SCHEDULES, useFactory: (clock: Clock) => new RedisEventSchedules(o.redis, clock, { plainFifo: o.plainFifo }), inject: [CLOCK] },
            { provide: WITHDRAWN_KEYS, useClass: RedisWithdrawnKeys },
            { provide: SHUFFLE_COMMIT_STORE, useClass: RedisShuffleCommits },
          ]
        : [
            { provide: ENTRY_STORE, useFactory: (clock: Clock) => new MemoryEntryStore(clock), inject: [CLOCK] },
            { provide: EVENT_SCHEDULES, useValue: o.schedules ?? new MemoryEventSchedules() },
            { provide: WITHDRAWN_KEYS, useValue: new MemoryWithdrawnKeys() },
            { provide: SHUFFLE_COMMIT_STORE, useValue: new MemoryShuffleCommits() },
          ];
    return {
      module: EntryModule,
      controllers: [QueueController],
      providers: [
        IssuePreverification,
        EnterQueue,
        JoinLobby,
        LeaveQueue,
        ShuffleCommits,
        // 판매 자격 사본 없음·설정 틀림 경고(파드마다 회차·명단 키당 1분에 한 번, ADR-0265 결정 9)
        EligibilityLog,
        // 탈퇴 사건 처리기가 쓴다(BOT-037). Kafka 구독 실행은 HOT-010
        PurgeWithdrawnKeys,
        ...storage,
        { provide: QUEUE_TOKENS, useValue: o.tokens },
        { provide: RISK, useValue: o.risk },
        { provide: ENTRY_OPTIONS, useValue: { ...DEFAULT_ENTRY_OPTIONS, ...o.options } },
        ...(o.hotPath ? [{ provide: HOT_PATH_METRICS, useValue: o.hotPath }] : []),
        { provide: SEED_SEALER, useValue: o.sealer ?? noSealer },
        ...(o.lobbySignals ? [{ provide: LOBBY_SIGNALS, useValue: o.lobbySignals }] : []),
        ...(o.degradedLimits ? [{ provide: DEGRADED_LIMITS, useValue: o.degradedLimits }] : []),
        ...(o.leaveSignals ? [{ provide: LEAVE_SIGNALS, useValue: o.leaveSignals }] : []),
        ...(o.counts ? [{ provide: QUEUE_COUNTS, useValue: o.counts }] : []),
        ...(o.eligibilitySignals ? [{ provide: ELIGIBILITY_SIGNALS, useValue: o.eligibilitySignals }] : []),
        ...(o.arrivals ? [{ provide: ARRIVAL_COOKIES, useValue: o.arrivals }] : []),
        ...(o.arrivalSignals ? [{ provide: ARRIVAL_SIGNALS, useValue: o.arrivalSignals }] : []),
        ...(o.firstVisit ? [{ provide: FIRST_VISIT_COOKIES, useValue: o.firstVisit }] : []),
        ...(o.firstVisitSignals ? [{ provide: FIRST_VISIT_SIGNALS, useValue: o.firstVisitSignals }] : []),
        ...(o.opsAudit
          ? [
              {
                provide: SHUFFLE_DISCLOSURES,
                useFactory: (logger?: PlatformLogger) => new OpsAuditShuffleDisclosures({ ...o.opsAudit!, ...(logger ? { logger } : {}) }),
                inject: [{ token: PLATFORM_LOGGER, optional: true }],
              },
            ]
          : []),
        ...(o.entryRecord
          ? [
              { provide: QUEUE_ENTRY_LEDGER, useValue: o.entryRecord.ledger },
              { provide: QUEUE_ENTRY_RECORDER, useValue: o.entryRecord.recorder },
            ]
          : []),
      ],
      exports: [PurgeWithdrawnKeys, ShuffleCommits],
    };
  }
}
