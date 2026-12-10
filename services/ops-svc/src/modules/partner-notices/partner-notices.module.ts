// 파트너 긴급 공지 모듈 조립(F-03-5 OPS-410). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 감사와 회차 실재 확인은 AppModule이 넘기고, 없으면 감사 없음·회차 검사 생략이다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database } from '@peaket/platform';
import { NoopPartnerNoticeAudit } from './adapters/defaults.js';
import { DrizzlePartnerNoticeStore } from './adapters/db/drizzle-partner-notice-store.js';
import { MemoryPartnerNoticeStore } from './adapters/memory-partner-notice-store.js';
import { PartnerNotices } from './application/partner-notices.js';
import type { PartnerNoticeAudit, PartnerNoticeEventLookup, PartnerNoticeStore } from './domain/ports.js';
import { PartnerNoticesController } from './inbound/partner-notices.controller.js';

export const PARTNER_NOTICE_STORE = Symbol('peaket.ops.partner-notice-store');
export const PARTNER_NOTICE_AUDIT = Symbol('peaket.ops.partner-notice-audit');

export interface MemoryPartnerNoticesWiring {
  readonly store?: PartnerNoticeStore;
  readonly audit?: PartnerNoticeAudit;
  readonly events?: PartnerNoticeEventLookup;
}
export interface DatabasePartnerNoticesWiring {
  readonly database: Database;
  readonly audit?: PartnerNoticeAudit;
  readonly events?: PartnerNoticeEventLookup;
}

@Module({})
export class PartnerNoticesModule {
  static register(o: ({ storage: 'memory' } & MemoryPartnerNoticesWiring) | ({ storage: 'database' } & DatabasePartnerNoticesWiring)): DynamicModule {
    const store = o.storage === 'memory' ? (o.store ?? new MemoryPartnerNoticeStore()) : new DrizzlePartnerNoticeStore(o.database);
    const audit = o.audit ?? new NoopPartnerNoticeAudit();
    const events = o.events;
    const providers: Provider[] = [
      { provide: PARTNER_NOTICE_STORE, useValue: store },
      { provide: PARTNER_NOTICE_AUDIT, useValue: audit },
      {
        provide: PartnerNotices,
        useFactory: (s: PartnerNoticeStore, a: PartnerNoticeAudit, clock: Clock) => new PartnerNotices({ store: s, audit: a, clock, ...(events ? { events } : {}) }),
        inject: [PARTNER_NOTICE_STORE, PARTNER_NOTICE_AUDIT, CLOCK],
      },
    ];
    return { module: PartnerNoticesModule, controllers: [PartnerNoticesController], providers };
  }
}
