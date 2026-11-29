// review 모듈 조립. 메모리(단위 시험)와 Drizzle(운영) 저장소를 고른다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, type Database, CLOCK, DATABASE, INTERNAL_TOKEN, PLATFORM_LOGGER, type PlatformLogger, type SettingsStore } from '@peaket/platform';
import { MemoryCatalogRepository, MemoryImageObjectStore, type CatalogRepository, type ImageObjectStore, type ImageProcessing, unavailableImageProcessing } from '../catalog/index.js';
import { DrizzleReviewEventDirectory } from './adapters/db/drizzle-review-event-directory.js';
import { DrizzleReviewStore } from './adapters/db/drizzle-review-store.js';
import { MemoryReviewEventDirectory } from './adapters/memory-review-event-directory.js';
import { MemoryFanProfile, UnavailableFanProfile } from './adapters/fan-profile.js';
import { MemoryReviewEligibility } from './adapters/memory-review-eligibility.js';
import { MemoryReviewStore } from './adapters/memory-review-store.js';
import { LogReviewCaseSink, LogReviewNotifier } from './adapters/review-notifier.js';
import { UnavailableReviewEligibility } from './adapters/unavailable-review-eligibility.js';
import { Reviews } from './application/reviews.js';
import { ReviewImages } from './application/review-images.js';
import { ReviewFeatureGuard, REVIEW_SETTINGS } from './application/review-feature.js';
import { FAN_PROFILE, REVIEW_CASE_SINK, REVIEW_ELIGIBILITY, REVIEW_EVENT_DIRECTORY, REVIEW_NOTIFIER, REVIEW_STORE, type FanProfile, type ReviewCaseSink, type ReviewEligibility, type ReviewEventDirectory, type ReviewImageWiring, type ReviewNotifier, type ReviewStore } from './domain/ports.js';
import { InternalReviewController } from './inbound/internal-review.controller.js';
import { InternalNoticeController } from './inbound/internal-notice.controller.js';
import { OpsReviewController } from './inbound/ops-review.controller.js';
import { ReviewController } from './inbound/review.controller.js';
import { ReviewImageController } from './inbound/review-image.controller.js';

export interface MemoryReviewWiring {
  store?: ReviewStore;
  /** 후기 목록·자격이 읽는 회차·공연. 보통 AppModule이 같은 MemoryCatalogRepository를 넘긴다 */
  catalogRepository?: CatalogRepository;
  eligibility?: ReviewEligibility;
  fanProfile?: FanProfile;
  notifier?: ReviewNotifier;
  cases?: ReviewCaseSink;
  images?: ReviewImageWiring;
  /** 명령 9 플래그를 읽는 설정 저장소(F-02-5). 없으면 늘 켜짐 */
  settings?: Pick<SettingsStore, 'get'>;
}

export interface DatabaseReviewWiring {
  database: Database;
  /** 없으면 후기 자격 확인이 503이다(주소를 넣기 전 시험·개발) */
  eligibility?: ReviewEligibility;
  fanProfile?: FanProfile;
  notifier?: ReviewNotifier;
  cases?: ReviewCaseSink;
  images?: ReviewImageWiring;
  /** 명령 9 플래그를 읽는 설정 저장소(F-02-5). 없으면 늘 켜짐 */
  settings?: Pick<SettingsStore, 'get'>;
}

@Module({})
export class ReviewModule {
  static register(o: { storage: 'memory'; wiring?: MemoryReviewWiring } | ({ storage: 'database' } & DatabaseReviewWiring)): DynamicModule {
    const controllers = [ReviewController, OpsReviewController, InternalReviewController, InternalNoticeController, ReviewImageController];
    const imageWiring = o.storage === 'memory' ? o.wiring?.images : o.images;
    const imageObjects = (imageWiring?.objects ?? new MemoryImageObjectStore()) as unknown as import('../catalog/index.js').ImageObjectStore;
    const imageProcessing = (imageWiring?.processing ?? unavailableImageProcessing) as unknown as ImageProcessing;
    const imageOrigin = imageWiring?.origin ?? '';
    const base: Provider[] = [
      { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
      { provide: REVIEW_SETTINGS, useValue: o.storage === 'memory' ? o.wiring?.settings : o.settings },
      { provide: REVIEW_ELIGIBILITY, useValue: o.storage === 'memory' ? (o.wiring?.eligibility ?? new MemoryReviewEligibility()) : (o.eligibility ?? new UnavailableReviewEligibility()) },
      { provide: FAN_PROFILE, useValue: (o.storage === 'memory' ? o.wiring?.fanProfile : o.fanProfile) ?? new UnavailableFanProfile() },
      { provide: REVIEW_NOTIFIER, useValue: (o.storage === 'memory' ? o.wiring?.notifier : o.notifier) ?? new LogReviewNotifier() },
      { provide: REVIEW_CASE_SINK, useValue: (o.storage === 'memory' ? o.wiring?.cases : o.cases) ?? new LogReviewCaseSink() },
      {
        provide: Reviews,
        // 운영 로거는 손으로 처리의 운영 줄(review-purge-manual)에 쓴다
        useFactory: (store: ReviewStore, events: ReviewEventDirectory, eligibility: ReviewEligibility, fanProfile: FanProfile, notifier: ReviewNotifier, cases: ReviewCaseSink, clock: Clock, logger?: PlatformLogger) =>
          new Reviews({ store, events, eligibility, fanProfile, notifier, cases, clock, ...(imageWiring ? { images: { origin: imageOrigin, objects: imageWiring.objects } } : {}), ...(logger ? { logger } : {}) }),
        inject: [REVIEW_STORE, REVIEW_EVENT_DIRECTORY, REVIEW_ELIGIBILITY, FAN_PROFILE, REVIEW_NOTIFIER, REVIEW_CASE_SINK, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
      },
      {
        provide: ReviewImages,
        useFactory: (store: ReviewStore, clock: Clock, logger?: PlatformLogger) => new ReviewImages({ store, processing: imageProcessing, objects: imageObjects, origin: imageOrigin, clock, ...(logger ? { logger } : {}) }),
        inject: [REVIEW_STORE, CLOCK, { token: PLATFORM_LOGGER, optional: true }],
      },
    ];
    if (o.storage === 'database') {
      return {
        module: ReviewModule,
        controllers,
        providers: [
          ...base,
          { provide: REVIEW_STORE, useFactory: (db: Database) => new DrizzleReviewStore(db), inject: [DATABASE] },
          { provide: REVIEW_EVENT_DIRECTORY, useFactory: (db: Database) => new DrizzleReviewEventDirectory(db), inject: [DATABASE] },
        ],
      };
    }
    return {
      module: ReviewModule,
      controllers,
      providers: [
        ...base,
        { provide: REVIEW_STORE, useValue: o.wiring?.store ?? new MemoryReviewStore() },
        { provide: REVIEW_EVENT_DIRECTORY, useValue: new MemoryReviewEventDirectory(o.wiring?.catalogRepository ?? new MemoryCatalogRepository()) },
      ],
    };
  }
}
