// 홈 구성 모듈 조립(F-03-5 OPS-410). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 감사·core 게시자는 AppModule이 넘기고, 없으면 감사 없음·게시 건너뜀(로그만)이다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { NoopHomeLayoutAudit } from './adapters/defaults.js';
import { DrizzleHomeLayoutStore } from './adapters/db/drizzle-home-layout-store.js';
import { MemoryHomeLayoutStore } from './adapters/memory-home-layout-store.js';
import { HomeLayout } from './application/home-layout.js';
import { HomeBannerImages } from './application/home-banner-images.js';
import type { HomeBannerImageUploader, HomeLayoutAudit, HomeLayoutPublisher, HomeLayoutStore } from './domain/ports.js';
import { HomeBannerImagesController } from './inbound/home-banner-images.controller.js';
import { HomeLayoutController } from './inbound/home-layout.controller.js';

export const HOME_LAYOUT_STORE = Symbol('peaket.ops.home-layout-store');
export const HOME_LAYOUT_AUDIT = Symbol('peaket.ops.home-layout-audit');
export const HOME_LAYOUT_PUBLISHER = Symbol('peaket.ops.home-layout-publisher');
export const HOME_BANNER_IMAGES_UPLOADER = Symbol('peaket.ops.home-banner-images-uploader');

export interface MemoryHomeLayoutWiring {
  readonly store?: HomeLayoutStore;
  readonly audit?: HomeLayoutAudit;
  readonly publisher?: HomeLayoutPublisher;
  readonly bannerImages?: HomeBannerImageUploader;
}
export interface DatabaseHomeLayoutWiring {
  readonly database: Database;
  readonly audit?: HomeLayoutAudit;
  readonly publisher?: HomeLayoutPublisher;
  readonly bannerImages?: HomeBannerImageUploader;
}

@Module({})
export class HomeLayoutModule {
  static register(o: ({ storage: 'memory' } & MemoryHomeLayoutWiring) | ({ storage: 'database' } & DatabaseHomeLayoutWiring)): DynamicModule {
    const store = o.storage === 'memory' ? (o.store ?? new MemoryHomeLayoutStore()) : new DrizzleHomeLayoutStore(o.database);
    const audit = o.audit ?? new NoopHomeLayoutAudit();
    const publisher = o.publisher;
    const bannerImages = o.bannerImages;
    const providers: Provider[] = [
      { provide: HOME_LAYOUT_STORE, useValue: store },
      { provide: HOME_LAYOUT_AUDIT, useValue: audit },
      ...(publisher ? [{ provide: HOME_LAYOUT_PUBLISHER, useValue: publisher }] : []),
      ...(bannerImages ? [{ provide: HOME_BANNER_IMAGES_UPLOADER, useValue: bannerImages }] : []),
      {
        provide: HomeLayout,
        useFactory: (s: HomeLayoutStore, a: HomeLayoutAudit, p: HomeLayoutPublisher | undefined, clock: Clock, logger?: PlatformLogger) =>
          new HomeLayout({
            store: s,
            audit: a,
            clock,
            ...(p ? { publisher: p } : {}),
            ...(logger ? { warn: (fields, msg) => logger.warn(fields, msg) } : {}),
          }),
        inject: [HOME_LAYOUT_STORE, HOME_LAYOUT_AUDIT, { token: HOME_LAYOUT_PUBLISHER, optional: true }, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
      },
      {
        provide: HomeBannerImages,
        useFactory: (uploader: HomeBannerImageUploader | undefined, logger?: PlatformLogger) =>
          new HomeBannerImages({
            ...(uploader ? { uploader } : {}),
            ...(logger ? { warn: (fields, msg) => logger.warn(fields, msg) } : {}),
          }),
        inject: [{ token: HOME_BANNER_IMAGES_UPLOADER, optional: true }, { token: PLATFORM_LOGGER, optional: true }],
      },
    ];
    return { module: HomeLayoutModule, controllers: [HomeLayoutController, HomeBannerImagesController], providers };
  }
}
