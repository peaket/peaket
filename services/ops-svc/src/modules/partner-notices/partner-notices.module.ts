// 파트너 긴급 공지 모듈 조립(F-03-5 OPS-410). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 감사와 회차 실재 확인은 AppModule이 넘기고, 없으면 감사 없음·회차 검사 생략이다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { NoopPartnerNoticeAudit } from './adapters/defaults.js';
import { DrizzlePartnerNoticeStore } from './adapters/db/drizzle-partner-notice-store.js';
import { MemoryPartnerNoticeStore } from './adapters/memory-partner-notice-store.js';
import { PartnerNotices } from './application/partner-notices.js';
import type { PartnerNoticeAudit, PartnerNoticeEventLookup, PartnerNoticeSender, PartnerNoticeStore } from './domain/ports.js';
import { PartnerNoticesController } from './inbound/partner-notices.controller.js';

export const PARTNER_NOTICE_STORE = Symbol('peaket.ops.partner-notice-store');
export const PARTNER_NOTICE_AUDIT = Symbol('peaket.ops.partner-notice-audit');

interface PartnerNoticesSharedWiring {
  readonly audit?: PartnerNoticeAudit;
  readonly events?: PartnerNoticeEventLookup;
  /** 공지를 core-svc로 넘기는 부품(partner-notice-wiring.ts). 없으면 넘기지 않는다 */
  readonly sender?: PartnerNoticeSender;
  readonly deliveryFailures?: { inc(): void };
}
export interface MemoryPartnerNoticesWiring extends PartnerNoticesSharedWiring {
  readonly store?: PartnerNoticeStore;
}
export interface DatabasePartnerNoticesWiring extends PartnerNoticesSharedWiring {
  readonly database: Database;
}

@Module({})
export class PartnerNoticesModule {
  static register(o: ({ storage: 'memory' } & MemoryPartnerNoticesWiring) | ({ storage: 'database' } & DatabasePartnerNoticesWiring)): DynamicModule {
    const store = o.storage === 'memory' ? (o.store ?? new MemoryPartnerNoticeStore()) : new DrizzlePartnerNoticeStore(o.database);
    const audit = o.audit ?? new NoopPartnerNoticeAudit();
    const { events, sender, deliveryFailures } = o;
    const providers: Provider[] = [
      { provide: PARTNER_NOTICE_STORE, useValue: store },
      { provide: PARTNER_NOTICE_AUDIT, useValue: audit },
      {
        provide: PartnerNotices,
        useFactory: (s: PartnerNoticeStore, a: PartnerNoticeAudit, clock: Clock, logger: PlatformLogger) =>
          new PartnerNotices({
            store: s,
            audit: a,
            clock,
            ...(events ? { events } : {}),
            ...(sender ? { sender } : {}),
            ...(deliveryFailures ? { deliveryFailures } : {}),
            log: { warn: (obj, msg) => logger.warn(obj, msg), error: (obj, msg) => logger.error(obj, msg) },
          }),
        inject: [PARTNER_NOTICE_STORE, PARTNER_NOTICE_AUDIT, CLOCK, PLATFORM_LOGGER],
      },
    ];
    return { module: PartnerNoticesModule, controllers: [PartnerNoticesController], providers };
  }
}
