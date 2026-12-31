// 추가 오픈의 등록과 취소를 ops 감사 기록으로 보낸다(ADR-0707). relay의 고리 이름은 extra-open-audit-send다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, METRICS_REGISTRY, PLATFORM_LOGGER, type PlatformLogger, type Registry } from '@peaket/platform';
import { EXTRA_OPEN_AUDIT_STORE, extraOpenAuditRecord, type ExtraOpenAuditStore, type ExtraOpenChangeRow } from '../domain/extra-open.js';
import { SELLER_CHANGE_AUDIT_SINK, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import { EventAuditSender } from './event-audit-sender.js';

@Injectable()
export class ExtraOpenAudits extends EventAuditSender<ExtraOpenChangeRow> {
  constructor(
    @Inject(EXTRA_OPEN_AUDIT_STORE) store: ExtraOpenAuditStore,
    @Inject(SELLER_CHANGE_AUDIT_SINK) sink: SellerChangeAuditSink,
    @Inject(CLOCK) clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) logger?: Pick<PlatformLogger, 'warn'>,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
  ) {
    super({ prefix: 'event_extra_open_audit', label: '추가 오픈', recordOf: extraOpenAuditRecord }, { store, sink, clock, logger, registry });
  }
}
