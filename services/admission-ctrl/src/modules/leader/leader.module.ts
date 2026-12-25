// 모듈 조립 파일: 리더 루프 포트에 어댑터를 묶는다. 묶음 게시(BatchModule)를 리더가 부른다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { HotRedis } from '@peaket/platform';
import { ADMISSION_REDIS, BatchModule, type BatchModuleOptions, PublishBatchResults, RevealShuffleSeeds, WAIT_REDIS } from '../batch/index.js';
import { LEADER_STORE_OPTIONS, type LeaderStoreOptions, RedisLeaderStore } from './adapters/redis-leader-store.js';
import { AdmissionLeader } from './application/admission-leader.js';
import { LEADER_METRICS, type LeaderMetrics } from './application/leader-metrics.js';
import { AUTO_ACTION_SINK, type AutoActionSink, CONTROL_INPUTS, LEADER_CYCLE_SNAPSHOTS, type ControlInputsReader, ELECTOR, type Elector, LEADER_STORE, PUBLISHER, SEED_REVEALER } from './domain/ports.js';
import { LeaderCycleSnapshots } from './application/preview-leader.js';

export interface LeaderModuleOptions {
  redis: HotRedis;
  /** Lease 리더(플랫폼 LeaseElector) */
  elector: Elector;
  batch: Omit<BatchModuleOptions, 'redis'>;
  metrics?: LeaderMetrics;
  /** 자동 제어 입력(없으면 자동 제어를 끈다, ADR-0226 결정 13) */
  controlInputs?: ControlInputsReader;
  /** 리더 주기 값(사전 모의, F-02-5). 없으면 새로 만든다 */
  snapshots?: LeaderCycleSnapshots;
  /** 적용한 자동 감축을 운영 명령 기록으로 보내는 길(ADR-0572). 없으면 보내지 않는다 */
  autoActions?: AutoActionSink;
  /** 순수 선착순 시험 값(local·ci만, ADR-0459 결정 6) */
  plainFifo?: boolean;
}

@Module({})
export class LeaderModule {
  static register(o: LeaderModuleOptions): DynamicModule {
    return {
      module: LeaderModule,
      imports: [BatchModule.register({ redis: o.redis, ...o.batch })],
      providers: [
        { provide: LEADER_CYCLE_SNAPSHOTS, useValue: o.snapshots ?? new LeaderCycleSnapshots() },
        AdmissionLeader,
        { provide: ADMISSION_REDIS, useValue: o.redis },
        // RB-05 복제 확인도 묶음 게시 확인과 같은 WAIT 전용 연결을 쓴다(ADR-0186)
        ...(o.batch.waitRedis ? [{ provide: WAIT_REDIS, useValue: o.batch.waitRedis }] : []),
        { provide: LEADER_STORE, useClass: RedisLeaderStore },
        { provide: LEADER_STORE_OPTIONS, useValue: { plainFifo: o.plainFifo } satisfies LeaderStoreOptions },
        { provide: ELECTOR, useValue: o.elector },
        { provide: PUBLISHER, useExisting: PublishBatchResults },
        { provide: SEED_REVEALER, useExisting: RevealShuffleSeeds },
        ...(o.metrics ? [{ provide: LEADER_METRICS, useValue: o.metrics }] : []),
        ...(o.autoActions ? [{ provide: AUTO_ACTION_SINK, useValue: o.autoActions }] : []),
        ...(o.controlInputs ? [{ provide: CONTROL_INPUTS, useValue: o.controlInputs }] : []),
      ],
      exports: [AdmissionLeader],
    };
  }
}
