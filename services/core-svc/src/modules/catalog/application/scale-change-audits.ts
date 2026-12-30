// 회차 규모 올리기를 ops 감사 기록으로 보낸다(POL-030). relay의 고리 이름은 scale-change-audit-send다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, METRICS_REGISTRY, PLATFORM_LOGGER, type PlatformLogger, type Registry } from '@peaket/platform';
import { SELLER_CHANGE_AUDIT_SINK, type SellerChangeAuditSink } from '../domain/promoter-ports.js';
import { SCALE_CHANGE_AUDIT_STORE, scaleChangeAuditRecord, type ScaleChangeAuditStore, type ScaleChangeRow } from '../domain/scale-change-audit.js';
import { EventAuditSender } from './event-audit-sender.js';

@Injectable()
export class ScaleChangeAudits extends EventAuditSender<ScaleChangeRow> {
  constructor(
    @Inject(SCALE_CHANGE_AUDIT_STORE) store: ScaleChangeAuditStore,
    @Inject(SELLER_CHANGE_AUDIT_SINK) sink: SellerChangeAuditSink,
    @Inject(CLOCK) clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) logger?: Pick<PlatformLogger, 'warn'>,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
  ) {
    super({ prefix: 'event_scale_audit', label: '규모 올리기', recordOf: scaleChangeAuditRecord }, { store, sink, clock, logger, registry });
  }
}
