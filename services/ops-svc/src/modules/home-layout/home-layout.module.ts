// 홈 구성 모듈 조립(F-03-5 OPS-410). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 감사·판매 승인 확인·홈 캐시는 AppModule이 넘기고, 없으면 감사 없음·확인 불가(503)·무효화 없음이다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { NoopHomeLayoutAudit } from './adapters/defaults.js';
import { DrizzleHomeLayoutStore } from './adapters/db/drizzle-home-layout-store.js';
import { MemoryHomeLayoutStore } from './adapters/memory-home-layout-store.js';
import { HomeLayout } from './application/home-layout.js';
import type { HomeLayoutAudit, HomeLayoutCache, HomeLayoutProductionApprovals, HomeLayoutStore } from './domain/ports.js';
import { HomeLayoutController } from './inbound/home-layout.controller.js';

export const HOME_LAYOUT_STORE = Symbol('peaket.ops.home-layout-store');
export const HOME_LAYOUT_AUDIT = Symbol('peaket.ops.home-layout-audit');
export const HOME_LAYOUT_APPROVALS = Symbol('peaket.ops.home-layout-approvals');

export interface MemoryHomeLayoutWiring {
  readonly store?: HomeLayoutStore;
  readonly audit?: HomeLayoutAudit;
  readonly approvals?: HomeLayoutProductionApprovals;
  readonly cache?: HomeLayoutCache;
}
export interface DatabaseHomeLayoutWiring {
  readonly database: Database;
  readonly audit?: HomeLayoutAudit;
  readonly approvals?: HomeLayoutProductionApprovals;
  readonly cache?: HomeLayoutCache;
}

@Module({})
export class HomeLayoutModule {
  static register(o: ({ storage: 'memory' } & MemoryHomeLayoutWiring) | ({ storage: 'database' } & DatabaseHomeLayoutWiring)): DynamicModule {
    const store = o.storage === 'memory' ? (o.store ?? new MemoryHomeLayoutStore()) : new DrizzleHomeLayoutStore(o.database);
    const audit = o.audit ?? new NoopHomeLayoutAudit();
    const approvals = o.approvals;
    const cache = o.cache;
    const providers: Provider[] = [
      { provide: HOME_LAYOUT_STORE, useValue: store },
      { provide: HOME_LAYOUT_AUDIT, useValue: audit },
      ...(approvals ? [{ provide: HOME_LAYOUT_APPROVALS, useValue: approvals }] : []),
      {
        provide: HomeLayout,
        useFactory: (s: HomeLayoutStore, a: HomeLayoutAudit, ap: HomeLayoutProductionApprovals | undefined, clock: Clock, logger?: PlatformLogger) =>
          new HomeLayout({
            store: s,
            audit: a,
            clock,
            ...(ap ? { approvals: ap } : {}),
            ...(cache ? { cache } : {}),
            ...(logger ? { warn: (fields, msg) => logger.warn(fields, msg) } : {}),
          }),
        inject: [HOME_LAYOUT_STORE, HOME_LAYOUT_AUDIT, { token: HOME_LAYOUT_APPROVALS, optional: true }, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
      },
    ];
    return { module: HomeLayoutModule, controllers: [HomeLayoutController], providers };
  }
}
