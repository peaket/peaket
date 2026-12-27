// 모듈 조립 파일: 묶음 게시 포트에 어댑터를 묶는다. 리더가 부르는 연결은 LeaderModule이, 시작 파일 조립은 start.ts가 맡는다(PRF-090).
import { type DynamicModule, Module } from '@nestjs/common';
import type { HotRedis } from '@peaket/platform';
import { ADMISSION_REDIS, MIN_REPLICAS, RedisBatchStore, RedisShuffleRecords, WAIT_REDIS } from './adapters/redis-batch-store.js';
import { PublishBatchResults } from './application/publish-batch-results.js';
import { RevealShuffleSeeds } from './application/reveal-shuffle-seeds.js';
import { BATCH_STORE, BEACON, type Beacon, denyRunbookAuth, ORDER_MAKER, type OrderMaker, RESULT_FILES, type ResultFiles, ROOT_CALCULATOR, ROOT_SIGNALS, type RootCalculator, type RootSignals, RUNBOOK_AUTH, type RunbookAuth, SEED_SOURCE, type SeedSource, SHUFFLE_RECORDS, type ShuffleRecords } from './domain/ports.js';

export interface BatchModuleOptions {
  redis: HotRedis;
  seeds: SeedSource;
  /** 공시 기록(없으면 Redis 기록을 쓴다) */
  records?: ShuffleRecords;
  beacon: Beacon;
  files: ResultFiles;
  /** 게시 전 복제 확인의 최소 복제본 수(없으면 0) */
  minReplicas?: number;
  /** 게시 전 복제 확인(WAIT) 전용 연결. 없으면 공유 연결 */
  waitRedis?: HotRedis;
  /** RB-35 표시의 서명 확인(없으면 표시가 있는 구간을 멈춘다, ADR-0239 결정 15) */
  runbookAuth?: RunbookAuth;
  /** 머클 루트 계산기(없으면 주 스레드가 센다)와 공시 시간 기록(ADR-0459 결정 3·5) */
  roots?: RootCalculator;
  rootSignals?: RootSignals;
  /** 참가자 정렬과 셔플 순번(없으면 주 스레드가 한다, ADR-0624·0626) */
  orders?: OrderMaker;
}

@Module({})
export class BatchModule {
  static register(o: BatchModuleOptions): DynamicModule {
    return {
      module: BatchModule,
      providers: [
        PublishBatchResults,
        RevealShuffleSeeds,
        { provide: ADMISSION_REDIS, useValue: o.redis },
        { provide: MIN_REPLICAS, useValue: o.minReplicas ?? 0 },
        ...(o.waitRedis ? [{ provide: WAIT_REDIS, useValue: o.waitRedis }] : []),
        { provide: BATCH_STORE, useClass: RedisBatchStore },
        o.records ? { provide: SHUFFLE_RECORDS, useValue: o.records } : { provide: SHUFFLE_RECORDS, useClass: RedisShuffleRecords },
        { provide: SEED_SOURCE, useValue: o.seeds },
        { provide: BEACON, useValue: o.beacon },
        { provide: RUNBOOK_AUTH, useValue: o.runbookAuth ?? denyRunbookAuth },
        { provide: RESULT_FILES, useValue: o.files },
        ...(o.roots ? [{ provide: ROOT_CALCULATOR, useValue: o.roots }] : []),
        ...(o.rootSignals ? [{ provide: ROOT_SIGNALS, useValue: o.rootSignals }] : []),
        ...(o.orders ? [{ provide: ORDER_MAKER, useValue: o.orders }] : []),
      ],
      exports: [PublishBatchResults, RevealShuffleSeeds],
    };
  }
}
