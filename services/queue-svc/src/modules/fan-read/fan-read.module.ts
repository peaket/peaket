// 팬 조회(SCR-066, F-06-5) 대기 참여 이력 모듈. 전역으로 두어 진입·입장 처리기가 기록을 남긴다.
import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { HotRedis } from '@peaket/platform';
import { MemoryFanQueueHistory } from './adapters/memory-fan-queue-history.js';
import { RedisFanQueueHistory } from './adapters/redis-fan-queue-history.js';
import { FAN_QUEUE_HISTORY, type FanQueueHistory } from './domain/fan-queue-history.js';

@Global()
@Module({})
export class FanReadModule {
  static register(o: { readonly redis: HotRedis } | { readonly memory: true; readonly store?: FanQueueHistory }): DynamicModule {
    const history = 'redis' in o ? new RedisFanQueueHistory(o.redis) : (o.store ?? new MemoryFanQueueHistory());
    return { module: FanReadModule, providers: [{ provide: FAN_QUEUE_HISTORY, useValue: history }], exports: [FAN_QUEUE_HISTORY] };
  }
}
