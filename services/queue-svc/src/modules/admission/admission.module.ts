// 모듈 조립 파일: 입장 확정 포트에 어댑터를 묶는다.
import { generateKeyPairSync } from 'node:crypto';
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock, type HotRedis, INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import { type EventSchedules, MemoryEventSchedules, QUEUE_REDIS, type QueueTokens, RedisEventSchedules } from '../entry/index.js';
import { QUEUE_ENTRY_LEDGER, QUEUE_ENTRY_RECORDER, type QueueEntryLedger, type QueueEntryRecorder } from '../entry-record/index.js';
import { Es256AdmissionTokens } from './adapters/es256-admission-tokens.js';
import { MemoryAdmissionStore } from './adapters/memory-admission-store.js';
import { MemoryBookingRestrictions } from './adapters/memory-booking-restrictions.js';
import { MemoryPriorityGrantStore } from './adapters/memory-priority-grants.js';
import { RedisAdmissionStore } from './adapters/redis-admission-store.js';
import { RedisBookingRestrictions } from './adapters/redis-booking-restrictions.js';
import { RedisPriorityGrantStore } from './adapters/redis-priority-grants.js';
import { ADMISSION_SCHEDULES, ADMISSION_TICKETS, ConfirmAdmission } from './application/confirm-admission.js';
import { PurchaseSessionSlots } from './application/purchase-session-slots.js';
import { SetPriorityGrant } from './application/set-priority-grant.js';
import { ADMISSION_COUNTS, ADMISSION_FUNNEL, ADMISSION_POLICY, ADMISSION_SIGNALS, ADMISSION_STORE, ADMISSION_TOKENS, BOOKING_RESTRICTIONS, PRIORITY_GRANTS, PURCHASE_QUOTAS, type AdmissionCounts, type AdmissionFunnel, type AdmissionPolicy, type AdmissionSignals, type AdmissionStore, type AdmissionTokens, type BookingRestrictions, type PriorityGrantStore, type PurchaseQuotas, noSignals } from './domain/ports.js';
import { AdmissionController } from './inbound/admission.controller.js';
import { AdmissionJwksController } from './inbound/admission-jwks.controller.js';
import { PriorityGrantInternalController } from './inbound/priority-grant-internal.controller.js';

export type AdmissionModuleOptions = (
  /** plainFifo: 순수 선착순 시험 값(local·ci만, ADR-0459 결정 6) */
  | { storage: 'redis'; redis: HotRedis; signer: AdmissionTokens; plainFifo?: boolean }
  /** 시험: 저장소·일정 사본을 넘기지 않으면 새로 만들고, 서명기를 넘기지 않으면 시험용 키를 만든다 */
  | {
      storage: 'memory';
      store?: AdmissionStore;
      schedules?: EventSchedules;
      signer?: AdmissionTokens;
      priorityGrants?: PriorityGrantStore;
      /** 예매 제한 사본(GAT-310). 없으면 제한 검사를 하지 않는다 */
      bookingRestrictions?: BookingRestrictions;
    }
) & {
  tokens: QueueTokens;
  signals?: AdmissionSignals;
  /** 관제 1초 대기 집계(F-04-20) */
  counts?: AdmissionCounts;
  /** 퍼널 단계 admitted 셈(OPS-140). 없으면 세지 않는다 */
  funnel?: AdmissionFunnel;
  /** 입장 확정 규칙 값(유예 등). 넘기지 않으면 정본의 기본값이다 */
  policy?: AdmissionPolicy;
  /** purchase-svc 1인 한도 확인. 없으면 한도 사전 검사를 하지 않는다(시험·로컬) */
  purchaseQuotas?: PurchaseQuotas;
  /** OPS-190 사람별 대기 원장·기록기. 없으면 입장 확정 때 대기 기록을 내지 않는다 */
  entryRecord?: { ledger: QueueEntryLedger; recorder: QueueEntryRecorder };
};

/** 메모리(시험) 조립에서 서명기를 넘기지 않았을 때 쓰는 일회용 키 */
function testSigner(): AdmissionTokens {
  const jwk = { ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid: 'test' };
  return new Es256AdmissionTokens({ jwk, issuer: 'https://queue.test.invalid' });
}

@Module({})
export class AdmissionModule {
  static register(o: AdmissionModuleOptions): DynamicModule {
    const storage =
      o.storage === 'redis'
        ? [
            { provide: QUEUE_REDIS, useValue: o.redis },
            { provide: ADMISSION_STORE, useClass: RedisAdmissionStore },
            { provide: ADMISSION_SCHEDULES, useFactory: (clock: Clock) => new RedisEventSchedules(o.redis, clock, { plainFifo: o.plainFifo }), inject: [CLOCK] },
            { provide: PRIORITY_GRANTS, useClass: RedisPriorityGrantStore },
            { provide: BOOKING_RESTRICTIONS, useClass: RedisBookingRestrictions },
          ]
        : [
            o.store ? { provide: ADMISSION_STORE, useValue: o.store } : { provide: ADMISSION_STORE, useFactory: (clock: Clock) => new MemoryAdmissionStore(clock), inject: [CLOCK] },
            { provide: ADMISSION_SCHEDULES, useValue: o.schedules ?? new MemoryEventSchedules() },
            { provide: PRIORITY_GRANTS, useValue: o.priorityGrants ?? new MemoryPriorityGrantStore() },
            { provide: BOOKING_RESTRICTIONS, useValue: o.bookingRestrictions ?? new MemoryBookingRestrictions() },
          ];
    return {
      module: AdmissionModule,
      controllers: [AdmissionController, AdmissionJwksController, PriorityGrantInternalController],
      providers: [
        ConfirmAdmission,
        PurchaseSessionSlots,
        SetPriorityGrant,
        ...storage,
        { provide: ADMISSION_TICKETS, useValue: o.tokens },
        { provide: ADMISSION_TOKENS, useValue: o.signer ?? testSigner() },
        { provide: ADMISSION_SIGNALS, useValue: o.signals ?? noSignals },
        ...(o.counts ? [{ provide: ADMISSION_COUNTS, useValue: o.counts }] : []),
        ...(o.funnel ? [{ provide: ADMISSION_FUNNEL, useValue: o.funnel }] : []),
        { provide: ADMISSION_POLICY, useValue: o.policy ?? {} },
        ...(o.purchaseQuotas ? [{ provide: PURCHASE_QUOTAS, useValue: o.purchaseQuotas }] : []),
        ...(o.entryRecord
          ? [
              { provide: QUEUE_ENTRY_LEDGER, useValue: o.entryRecord.ledger },
              { provide: QUEUE_ENTRY_RECORDER, useValue: o.entryRecord.recorder },
            ]
          : []),
        { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
        InternalTokenGuard,
      ],
      exports: [PurchaseSessionSlots, SetPriorityGrant],
    };
  }
}
