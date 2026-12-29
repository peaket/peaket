// 운영 알림 템플릿 저장소(SCR-073, ops 00NN, docs/data.md notification_template·notification_template_event).
// 목록은 (created_at, id) 키셋으로 읽고, 상태 전이는 기대 상태 조건부 갱신이며 사건은 같은 트랜잭션에 넣는다.
import type { Database } from '@peaket/platform';
import { and, desc, eq, gt, isNotNull, lt, notExists, or, type SQL } from 'drizzle-orm';
import {
  EMERGENCY_RETIRE_REASON,
  type NotificationTemplateEventRecord,
  type NotificationTemplateRecord,
  type NotificationStatus,
} from '../../domain/notification-template.js';
import {
  NotificationTemplateExistsError,
  type NotificationTemplateListQuery,
  type NotificationTemplateRetireWrite,
  type NotificationTemplateStore,
  type SendableNotificationTemplates,
} from '../../domain/notification-template-ports.js';
import { notificationTemplate, notificationTemplateEvent } from './schema.js';

type TemplateRow = typeof notificationTemplate.$inferSelect;
type EventRow = typeof notificationTemplateEvent.$inferSelect;

const pgCode = (e: unknown): string | undefined => {
  const any = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const code = any?.code ?? any?.cause?.code;
  return typeof code === 'string' ? code : undefined;
};
const constraintOf = (e: unknown): string | undefined => {
  const any = e as { constraint?: unknown; cause?: { constraint?: unknown } } | undefined;
  const c = any?.constraint ?? any?.cause?.constraint;
  return typeof c === 'string' ? c : undefined;
};

const recordOf = (r: TemplateRow): NotificationTemplateRecord => ({
  id: r.id,
  kind: r.kind,
  locale: r.locale as NotificationTemplateRecord['locale'],
  version: r.version,
  status: r.status as NotificationStatus,
  templateCode: r.templateCode,
  channelId: r.channelId,
  categoryCode: r.categoryCode,
  messageType: r.messageType as NotificationTemplateRecord['messageType'],
  emphasizeType: r.emphasizeType as NotificationTemplateRecord['emphasizeType'],
  buttons: (r.buttons ?? []) as readonly Readonly<Record<string, unknown>>[],
  securityFlag: r.securityFlag,
  contentSha256: r.contentSha256,
  gitSha: r.gitSha,
  bodySnapshot: r.bodySnapshot,
  fallbackBodySnapshot: r.fallbackBodySnapshot,
  provider: r.provider,
  providerTemplateId: r.providerTemplateId,
  providerStatus: r.providerStatus as NotificationTemplateRecord['providerStatus'],
  rejectReasonCode: r.rejectReasonCode as NotificationTemplateRecord['rejectReasonCode'],
  reviewChecklistVersion: r.reviewChecklistVersion,
  reviewedBy: r.reviewedBy,
  submittedBy: r.submittedBy,
  activatedBy: r.activatedBy,
  createdAtMs: r.createdAt.getTime(),
  reviewedAtMs: r.reviewedAt ? r.reviewedAt.getTime() : null,
  submittedAtMs: r.submittedAt ? r.submittedAt.getTime() : null,
  providerDecidedAtMs: r.providerDecidedAt ? r.providerDecidedAt.getTime() : null,
  activatedAtMs: r.activatedAt ? r.activatedAt.getTime() : null,
  retiredAtMs: r.retiredAt ? r.retiredAt.getTime() : null,
});

const eventOf = (r: EventRow): NotificationTemplateEventRecord => ({
  eventId: r.id,
  event: r.event as NotificationTemplateEventRecord['event'],
  actorId: r.actorId,
  reasonCode: r.reasonCode,
  note: r.note,
  contentSha256: r.contentSha256,
  createdAtMs: r.createdAt.getTime(),
});

const valuesOf = (r: NotificationTemplateRecord) => ({
  id: r.id,
  kind: r.kind,
  locale: r.locale,
  version: r.version,
  status: r.status,
  templateCode: r.templateCode,
  channelId: r.channelId,
  categoryCode: r.categoryCode,
  messageType: r.messageType,
  emphasizeType: r.emphasizeType,
  buttons: r.buttons,
  securityFlag: r.securityFlag,
  contentSha256: r.contentSha256,
  gitSha: r.gitSha,
  bodySnapshot: r.bodySnapshot,
  fallbackBodySnapshot: r.fallbackBodySnapshot,
  provider: r.provider,
  providerTemplateId: r.providerTemplateId,
  providerStatus: r.providerStatus,
  rejectReasonCode: r.rejectReasonCode,
  reviewChecklistVersion: r.reviewChecklistVersion,
  reviewedBy: r.reviewedBy,
  submittedBy: r.submittedBy,
  activatedBy: r.activatedBy,
  createdAt: new Date(r.createdAtMs),
  reviewedAt: r.reviewedAtMs === null ? null : new Date(r.reviewedAtMs),
  submittedAt: r.submittedAtMs === null ? null : new Date(r.submittedAtMs),
  providerDecidedAt: r.providerDecidedAtMs === null ? null : new Date(r.providerDecidedAtMs),
  activatedAt: r.activatedAtMs === null ? null : new Date(r.activatedAtMs),
  retiredAt: r.retiredAtMs === null ? null : new Date(r.retiredAtMs),
});

const eventValuesOf = (templateId: string, e: NotificationTemplateEventRecord) => ({
  id: e.eventId,
  templateId,
  event: e.event,
  actorId: e.actorId,
  reasonCode: e.reasonCode,
  note: e.note,
  contentSha256: e.contentSha256,
  createdAt: new Date(e.createdAtMs),
});

/** 상태 전이로 바뀌는 칸만. (kind, locale, version)과 등록 시각은 바꾸지 않는다 */
const updateValuesOf = (r: NotificationTemplateRecord) => ({
  status: r.status,
  provider: r.provider,
  providerTemplateId: r.providerTemplateId,
  providerStatus: r.providerStatus,
  rejectReasonCode: r.rejectReasonCode,
  reviewChecklistVersion: r.reviewChecklistVersion,
  reviewedBy: r.reviewedBy,
  submittedBy: r.submittedBy,
  activatedBy: r.activatedBy,
  reviewedAt: r.reviewedAtMs === null ? null : new Date(r.reviewedAtMs),
  submittedAt: r.submittedAtMs === null ? null : new Date(r.submittedAtMs),
  providerDecidedAt: r.providerDecidedAtMs === null ? null : new Date(r.providerDecidedAtMs),
  activatedAt: r.activatedAtMs === null ? null : new Date(r.activatedAtMs),
  retiredAt: r.retiredAtMs === null ? null : new Date(r.retiredAtMs),
});

/** 상태 전이 경합. 트랜잭션을 되돌리고 false를 돌려준다 */
class StatusConflict extends Error {}

export class DrizzleNotificationTemplateStore implements NotificationTemplateStore {
  constructor(private readonly database: Database) {}

  async insert(record: NotificationTemplateRecord, event: NotificationTemplateEventRecord): Promise<void> {
    try {
      await this.database.transaction(async (tx) => {
        await tx.insert(notificationTemplate).values(valuesOf(record));
        await tx.insert(notificationTemplateEvent).values(eventValuesOf(record.id, event));
      });
    } catch (e) {
      const code = pgCode(e);
      const constraint = constraintOf(e);
      if (code === '23505' && (constraint === 'notification_template_version_uq' || constraint === 'notification_template_provider_code_uq')) {
        throw new NotificationTemplateExistsError(record.templateCode);
      }
      throw e;
    }
  }

  async findById(id: string): Promise<NotificationTemplateRecord | undefined> {
    const rows = await this.database.db.select().from(notificationTemplate).where(eq(notificationTemplate.id, id)).limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async findByVersion(kind: string, locale: NotificationTemplateRecord['locale'], version: number): Promise<NotificationTemplateRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(notificationTemplate)
      .where(and(eq(notificationTemplate.kind, kind), eq(notificationTemplate.locale, locale), eq(notificationTemplate.version, version)))
      .limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async activeOf(kind: string, locale: NotificationTemplateRecord['locale']): Promise<NotificationTemplateRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(notificationTemplate)
      .where(and(eq(notificationTemplate.kind, kind), eq(notificationTemplate.locale, locale), eq(notificationTemplate.status, 'ACTIVE')))
      .limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async list(query: NotificationTemplateListQuery): Promise<readonly NotificationTemplateRecord[]> {
    const conditions: SQL[] = [];
    if (query.kind) conditions.push(eq(notificationTemplate.kind, query.kind));
    if (query.locale) conditions.push(eq(notificationTemplate.locale, query.locale));
    if (query.status) conditions.push(eq(notificationTemplate.status, query.status));
    if (query.after) {
      const after = query.after;
      const older = or(
        lt(notificationTemplate.createdAt, new Date(after.createdAtMs)),
        and(eq(notificationTemplate.createdAt, new Date(after.createdAtMs)), lt(notificationTemplate.id, after.id)),
      );
      if (older) conditions.push(older);
    }
    const rows = await this.database.db
      .select()
      .from(notificationTemplate)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(notificationTemplate.createdAt), desc(notificationTemplate.id))
      .limit(query.limit);
    return rows.map(recordOf);
  }

  async previousOf(record: NotificationTemplateRecord): Promise<NotificationTemplateRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(notificationTemplate)
      .where(and(eq(notificationTemplate.kind, record.kind), eq(notificationTemplate.locale, record.locale), lt(notificationTemplate.version, record.version)))
      .orderBy(desc(notificationTemplate.version))
      .limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async save(
    next: NotificationTemplateRecord,
    expectedStatus: NotificationStatus,
    events: readonly NotificationTemplateEventRecord[],
    retire?: NotificationTemplateRetireWrite,
  ): Promise<boolean> {
    try {
      await this.database.transaction(async (tx) => {
        if (retire) {
          const retired = await tx
            .update(notificationTemplate)
            .set({ status: retire.record.status, retiredAt: retire.record.retiredAtMs === null ? null : new Date(retire.record.retiredAtMs) })
            .where(and(eq(notificationTemplate.id, retire.record.id), eq(notificationTemplate.status, retire.expectedStatus)))
            .returning({ id: notificationTemplate.id });
          if (retired.length === 0) throw new StatusConflict();
          await tx.insert(notificationTemplateEvent).values(eventValuesOf(retire.record.id, retire.event));
        }
        const updated = await tx
          .update(notificationTemplate)
          .set(updateValuesOf(next))
          .where(and(eq(notificationTemplate.id, next.id), eq(notificationTemplate.status, expectedStatus)))
          .returning({ id: notificationTemplate.id });
        if (updated.length === 0) throw new StatusConflict();
        if (events.length > 0) await tx.insert(notificationTemplateEvent).values(events.map((e) => eventValuesOf(next.id, e)));
      });
      return true;
    } catch (e) {
      if (e instanceof StatusConflict) return false;
      // 같은 (kind, locale)의 ACTIVE 하나, 제공자 템플릿 ID 하나를 다른 요청이 먼저 잡았다
      const constraint = constraintOf(e);
      if (pgCode(e) === '23505' && (constraint === 'notification_template_active_uq' || constraint === 'notification_template_provider_id_uq' || constraint === 'notification_template_provider_code_uq')) {
        return false;
      }
      throw e;
    }
  }

  async eventsOf(templateId: string): Promise<readonly NotificationTemplateEventRecord[]> {
    const rows = await this.database.db
      .select()
      .from(notificationTemplateEvent)
      .where(eq(notificationTemplateEvent.templateId, templateId))
      .orderBy(notificationTemplateEvent.seq);
    return rows.map(eventOf);
  }

  async sendable(retiredAfterMs: number): Promise<SendableNotificationTemplates> {
    const { db } = this.database;
    const emergencyStop = db
      .select({ id: notificationTemplateEvent.id })
      .from(notificationTemplateEvent)
      .where(
        and(
          eq(notificationTemplateEvent.templateId, notificationTemplate.id),
          eq(notificationTemplateEvent.event, 'RETIRED'),
          eq(notificationTemplateEvent.reasonCode, EMERGENCY_RETIRE_REASON),
        ),
      );
    const inGrace = and(eq(notificationTemplate.status, 'RETIRED'), gt(notificationTemplate.retiredAt, new Date(retiredAfterMs)), notExists(emergencyStop));
    const rows = await db
      .select()
      .from(notificationTemplate)
      .where(and(isNotNull(notificationTemplate.providerTemplateId), or(eq(notificationTemplate.status, 'ACTIVE'), inGrace)));
    const managed = await db
      .selectDistinct({ kind: notificationTemplate.kind, locale: notificationTemplate.locale })
      .from(notificationTemplate)
      .where(isNotNull(notificationTemplate.activatedAt));
    return { templates: rows.map(recordOf), managed: managed.map((m) => ({ kind: m.kind, locale: m.locale as NotificationTemplateRecord['locale'] })) };
  }
}
