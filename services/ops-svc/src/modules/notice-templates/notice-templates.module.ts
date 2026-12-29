// 대기실 공지 템플릿 모듈 조립(F-03-5 OPS-410). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 감사·재인증 확인기·현재 사용 여부는 AppModule이 넘기고, 없으면 닫힌 기본값을 쓴다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database, INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import type { OpsAlertStore } from '../alerts/index.js';
import { NoopNoticeTemplateAudit, UnavailableNoticeReauth } from './adapters/defaults.js';
import { DrizzleNoticeTemplateStore } from './adapters/db/drizzle-notice-template-store.js';
import { DrizzleNotificationTemplateIdempotency } from './adapters/db/drizzle-notification-template-idempotency.js';
import { DrizzleNotificationTemplateStore } from './adapters/db/drizzle-notification-template-store.js';
import { MemoryNoticeTemplateStore } from './adapters/memory-notice-template-store.js';
import { MemoryNotificationTemplateIdempotency } from './adapters/memory-notification-template-idempotency.js';
import { MemoryNotificationTemplateProvider, UnavailableNotificationTemplateProvider } from './adapters/memory-notification-template-provider.js';
import { MemoryNotificationTemplateStore } from './adapters/memory-notification-template-store.js';
import { CodeNotificationTemplateCatalog } from './adapters/notification-template-catalog.js';
import { OpsAlertNotificationTemplates } from './adapters/ops-alert-notification-templates.js';
import { NoticeTemplates } from './application/notice-templates.js';
import { NotificationTemplates } from './application/notification-templates.js';
import type { NotificationTemplateDeps, NotificationTemplateProvider, NotificationTemplateSignals } from './domain/notification-template-ports.js';
import type { NoticeTemplateAudit, NoticeTemplateReauth, NoticeTemplateStore, NoticeTemplateUsage } from './domain/ports.js';

import { NoticeTemplatesController } from './inbound/notice-templates.controller.js';
import { InternalNotificationTemplateMappingsController } from './inbound/internal-notification-template-mappings.controller.js';
import { NotificationTemplatesController } from './inbound/notification-templates.controller.js';

export const NOTICE_TEMPLATE_STORE = Symbol('peaket.ops.notice-template-store');
export const NOTICE_TEMPLATE_AUDIT = Symbol('peaket.ops.notice-template-audit');
export const NOTICE_TEMPLATE_REAUTH = Symbol('peaket.ops.notice-template-reauth');

export interface MemoryNoticeTemplatesWiring {
  readonly store?: NoticeTemplateStore;
  readonly audit?: NoticeTemplateAudit;
  readonly reauth?: NoticeTemplateReauth;
  readonly usage?: NoticeTemplateUsage;
  /** F-06-11 알림 템플릿 제공자. 없으면 메모리 흉내다 */
  readonly provider?: NotificationTemplateProvider;
  /** F-06-11 정합 불일치 SEV2 경보. 없으면 경보를 남기지 않는다 */
  readonly alerts?: OpsAlertStore;
  /** F-06-11 notify_template_* 지표. 없으면 지표를 세지 않는다 */
  readonly signals?: NotificationTemplateSignals;
}
export interface DatabaseNoticeTemplatesWiring {
  readonly database: Database;
  readonly audit?: NoticeTemplateAudit;
  readonly reauth?: NoticeTemplateReauth;
  readonly usage?: NoticeTemplateUsage;
  /** F-06-11 알림 템플릿 제공자. 없으면 닫힌 503이다(AppModule이 PEAKET_CORE_GRPC_URL로 만든다) */
  readonly provider?: NotificationTemplateProvider;
  /** F-06-11 정합 불일치 SEV2 경보. 없으면 경보를 남기지 않는다 */
  readonly alerts?: OpsAlertStore;
  /** F-06-11 notify_template_* 지표. 없으면 지표를 세지 않는다 */
  readonly signals?: NotificationTemplateSignals;
}

@Module({})
export class NoticeTemplatesModule {
  static register(o: ({ storage: 'memory' } & MemoryNoticeTemplatesWiring) | ({ storage: 'database' } & DatabaseNoticeTemplatesWiring)): DynamicModule {
    const store = o.storage === 'memory' ? (o.store ?? new MemoryNoticeTemplateStore()) : new DrizzleNoticeTemplateStore(o.database);
    const audit = o.audit ?? new NoopNoticeTemplateAudit();
    const reauth = o.reauth ?? new UnavailableNoticeReauth();
    const usage = o.usage;
    // 알림 템플릿(SCR-073)은 같은 모듈 안에 둔다(app.module.ts를 건드리지 않는다). 코드 판·저장소·제공자를 고른다.
    const notificationDeps: Omit<NotificationTemplateDeps, 'clock'> = {
      store: o.storage === 'memory' ? new MemoryNotificationTemplateStore() : new DrizzleNotificationTemplateStore(o.database),
      catalog: new CodeNotificationTemplateCatalog(),
      // 운영은 core-svc notify 내부 gRPC(PEAKET_CORE_GRPC_URL)가 Solapi 제출·상태 확인을 맡는다.
      // 주소가 없으면 기존처럼 닫힌 503이고, 메모리 조립은 흉내 제공자로 흐름을 시험한다.
      provider: o.provider ?? (o.storage === 'memory' ? new MemoryNotificationTemplateProvider() : new UnavailableNotificationTemplateProvider()),
      idempotency: o.storage === 'memory' ? new MemoryNotificationTemplateIdempotency() : new DrizzleNotificationTemplateIdempotency(o.database),
      audit,
      ...(o.alerts ? { alerts: new OpsAlertNotificationTemplates(o.alerts) } : {}),
      ...(o.signals ? { signals: o.signals } : {}),
    };
    const providers: Provider[] = [
      { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
      InternalTokenGuard,
      { provide: NOTICE_TEMPLATE_STORE, useValue: store },
      { provide: NOTICE_TEMPLATE_AUDIT, useValue: audit },
      { provide: NOTICE_TEMPLATE_REAUTH, useValue: reauth },
      {
        provide: NoticeTemplates,
        useFactory: (s: NoticeTemplateStore, a: NoticeTemplateAudit, r: NoticeTemplateReauth, clock: Clock) =>
          new NoticeTemplates({ store: s, audit: a, reauth: r, clock, ...(usage ? { usage } : {}) }),
        inject: [NOTICE_TEMPLATE_STORE, NOTICE_TEMPLATE_AUDIT, NOTICE_TEMPLATE_REAUTH, CLOCK],
      },
      {
        provide: NotificationTemplates,
        useFactory: (clock: Clock) => new NotificationTemplates({ ...notificationDeps, clock }),
        inject: [CLOCK],
      },
    ];
    return { module: NoticeTemplatesModule, controllers: [NoticeTemplatesController, NotificationTemplatesController, InternalNotificationTemplateMappingsController], providers, exports: [NotificationTemplates] };
  }
}
