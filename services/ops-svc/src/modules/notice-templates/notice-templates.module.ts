// 대기실 공지 템플릿 모듈 조립(F-03-5 OPS-410). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 감사·재인증 확인기·현재 사용 여부는 AppModule이 넘기고, 없으면 닫힌 기본값을 쓴다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database } from '@peaket/platform';
import { NoopNoticeTemplateAudit, UnavailableNoticeReauth } from './adapters/defaults.js';
import { DrizzleNoticeTemplateStore } from './adapters/db/drizzle-notice-template-store.js';
import { MemoryNoticeTemplateStore } from './adapters/memory-notice-template-store.js';
import { NoticeTemplates } from './application/notice-templates.js';
import type { NoticeTemplateAudit, NoticeTemplateReauth, NoticeTemplateStore, NoticeTemplateUsage } from './domain/ports.js';

import { NoticeTemplatesController } from './inbound/notice-templates.controller.js';

export const NOTICE_TEMPLATE_STORE = Symbol('peaket.ops.notice-template-store');
export const NOTICE_TEMPLATE_AUDIT = Symbol('peaket.ops.notice-template-audit');
export const NOTICE_TEMPLATE_REAUTH = Symbol('peaket.ops.notice-template-reauth');

export interface MemoryNoticeTemplatesWiring {
  readonly store?: NoticeTemplateStore;
  readonly audit?: NoticeTemplateAudit;
  readonly reauth?: NoticeTemplateReauth;
  readonly usage?: NoticeTemplateUsage;
}
export interface DatabaseNoticeTemplatesWiring {
  readonly database: Database;
  readonly audit?: NoticeTemplateAudit;
  readonly reauth?: NoticeTemplateReauth;
  readonly usage?: NoticeTemplateUsage;
}

@Module({})
export class NoticeTemplatesModule {
  static register(o: ({ storage: 'memory' } & MemoryNoticeTemplatesWiring) | ({ storage: 'database' } & DatabaseNoticeTemplatesWiring)): DynamicModule {
    const store = o.storage === 'memory' ? (o.store ?? new MemoryNoticeTemplateStore()) : new DrizzleNoticeTemplateStore(o.database);
    const audit = o.audit ?? new NoopNoticeTemplateAudit();
    const reauth = o.reauth ?? new UnavailableNoticeReauth();
    const usage = o.usage;
    const providers: Provider[] = [
      { provide: NOTICE_TEMPLATE_STORE, useValue: store },
      { provide: NOTICE_TEMPLATE_AUDIT, useValue: audit },
      { provide: NOTICE_TEMPLATE_REAUTH, useValue: reauth },
      {
        provide: NoticeTemplates,
        useFactory: (s: NoticeTemplateStore, a: NoticeTemplateAudit, r: NoticeTemplateReauth, clock: Clock) =>
          new NoticeTemplates({ store: s, audit: a, reauth: r, clock, ...(usage ? { usage } : {}) }),
        inject: [NOTICE_TEMPLATE_STORE, NOTICE_TEMPLATE_AUDIT, NOTICE_TEMPLATE_REAUTH, CLOCK],
      },
    ];
    return { module: NoticeTemplatesModule, controllers: [NoticeTemplatesController], providers };
  }
}
