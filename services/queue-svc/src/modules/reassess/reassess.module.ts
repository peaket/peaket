// 재평가 대기 격리 모듈(F-04-21-consume, 계획 §4.6). 운영은 redis, 시험은 memory 저장소를 고른다.
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock, type HotRedis, systemClock } from '@peaket/platform';
import { IsolateWaiting } from './application/isolate-waiting.js';
import { MemoryWaitingIsolation } from './adapters/memory-waiting-isolation.js';
import { RedisWaitingIsolation } from './adapters/redis-waiting-isolation.js';
import { WAITING_ISOLATION_STORE, type WaitingIsolationStore } from './domain/ports.js';

@Module({})
export class ReassessModule {
  static register(
    o: { storage: 'redis'; redis: HotRedis; clock?: Clock } | { storage: 'memory'; store?: WaitingIsolationStore; clock?: Clock },
  ): DynamicModule {
    const clock = o.clock ?? systemClock;
    const store = o.storage === 'redis' ? new RedisWaitingIsolation(o.redis) : (o.store ?? new MemoryWaitingIsolation(clock));
    return {
      module: ReassessModule,
      providers: [{ provide: WAITING_ISOLATION_STORE, useValue: store }, { provide: CLOCK, useValue: clock }, IsolateWaiting],
      exports: [IsolateWaiting],
    };
  }
}
