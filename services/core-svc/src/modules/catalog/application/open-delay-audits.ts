// 오픈 미루기를 ops 감사 기록으로 보낸다(ADR-0706). relay의 고리 이름은 open-delay-audit-send다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, METRICS_REGISTRY, PLATFORM_LOGGER, type PlatformLogger, type Registry } from '@peaket/platform';
import { SELLER_CHANGE_AUDIT_SINK, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import { OPEN_DELAY_AUDIT_STORE, openDelayAuditRecord, type OpenDelayAuditStore, type OpenDelayRow } from '../domain/open-delay.js';
import { EventAuditSender } from './event-audit-sender.js';

@Injectable()
export class OpenDelayAudits extends EventAuditSender<OpenDelayRow> {
  constructor(
    @Inject(OPEN_DELAY_AUDIT_STORE) store: OpenDelayAuditStore,
    @Inject(SELLER_CHANGE_AUDIT_SINK) sink: SellerChangeAuditSink,
    @Inject(CLOCK) clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) logger?: Pick<PlatformLogger, 'warn'>,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
  ) {
    super({ prefix: 'event_open_delay_audit', label: '오픈 미루기', recordOf: openDelayAuditRecord }, { store, sink, clock, logger, registry });
  }
}
