// 메모리 알림 템플릿 저장소(SCR-073). 단위 시험과 local 메모리 조립이 쓴다.
// 판은 (kind, locale, version)이 유일하고, 상태 전이는 기대 상태가 같을 때만 저장한다.
import {
  EMERGENCY_RETIRE_REASON,
  type NotificationTemplateEventRecord,
  type NotificationTemplateRecord,
} from '../domain/notification-template.js';
import {
  NotificationTemplateExistsError,
  type NotificationTemplateListQuery,
  type NotificationTemplateRetireWrite,
  type NotificationTemplateStore,
  type SendableNotificationTemplates,
} from '../domain/notification-template-ports.js';

const copy = (r: NotificationTemplateRecord): NotificationTemplateRecord => structuredClone(r);
const eventCopy = (e: NotificationTemplateEventRecord): NotificationTemplateEventRecord => ({ ...e });

export class MemoryNotificationTemplateStore implements NotificationTemplateStore {
  readonly templates = new Map<string, NotificationTemplateRecord>();
  readonly events = new Map<string, NotificationTemplateEventRecord[]>();

  async insert(record: NotificationTemplateRecord, event: NotificationTemplateEventRecord): Promise<void> {
    for (const r of this.templates.values()) {
      if (r.kind === record.kind && r.locale === record.locale && r.version === record.version) throw new NotificationTemplateExistsError(record.templateCode);
    }
    this.templates.set(record.id, copy(record));
    this.events.set(record.id, [eventCopy(event)]);
  }

  async findById(id: string): Promise<NotificationTemplateRecord | undefined> {
    const found = this.templates.get(id);
    return found ? copy(found) : undefined;
  }

  async findByVersion(kind: string, locale: NotificationTemplateRecord['locale'], version: number): Promise<NotificationTemplateRecord | undefined> {
    for (const r of this.templates.values()) if (r.kind === kind && r.locale === locale && r.version === version) return copy(r);
    return undefined;
  }

  async activeOf(kind: string, locale: NotificationTemplateRecord['locale']): Promise<NotificationTemplateRecord | undefined> {
    for (const r of this.templates.values()) if (r.kind === kind && r.locale === locale && r.status === 'ACTIVE') return copy(r);
    return undefined;
  }

  async list(query: NotificationTemplateListQuery): Promise<readonly NotificationTemplateRecord[]> {
    let rows = [...this.templates.values()];
    if (query.kind) rows = rows.filter((r) => r.kind === query.kind);
    if (query.locale) rows = rows.filter((r) => r.locale === query.locale);
    if (query.status) rows = rows.filter((r) => r.status === query.status);
    rows.sort((a, b) => (b.createdAtMs === a.createdAtMs ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : b.createdAtMs - a.createdAtMs));
    if (query.after) {
      const { createdAtMs, id } = query.after;
      rows = rows.filter((r) => r.createdAtMs < createdAtMs || (r.createdAtMs === createdAtMs && r.id < id));
    }
    return rows.slice(0, query.limit).map(copy);
  }

  async previousOf(record: NotificationTemplateRecord): Promise<NotificationTemplateRecord | undefined> {
    let best: NotificationTemplateRecord | undefined;
    for (const r of this.templates.values()) {
      if (r.kind !== record.kind || r.locale !== record.locale || r.version >= record.version) continue;
      if (!best || r.version > best.version) best = r;
    }
    return best ? copy(best) : undefined;
  }

  async save(
    next: NotificationTemplateRecord,
    expectedStatus: NotificationTemplateRecord['status'],
    events: readonly NotificationTemplateEventRecord[],
    retire?: NotificationTemplateRetireWrite,
  ): Promise<boolean> {
    const current = this.templates.get(next.id);
    if (!current || current.status !== expectedStatus) return false;
    if (retire) {
      const old = this.templates.get(retire.record.id);
      if (!old || old.status !== retire.expectedStatus) return false;
      this.templates.set(retire.record.id, copy(retire.record));
      this.events.set(retire.record.id, [...(this.events.get(retire.record.id) ?? []), eventCopy(retire.event)]);
    }
    this.templates.set(next.id, copy(next));
    this.events.set(next.id, [...(this.events.get(next.id) ?? []), ...events.map(eventCopy)]);
    return true;
  }

  async eventsOf(templateId: string): Promise<readonly NotificationTemplateEventRecord[]> {
    return [...(this.events.get(templateId) ?? [])].map(eventCopy);
  }

  async sendable(retiredAfterMs: number): Promise<SendableNotificationTemplates> {
    const rows = [...this.templates.values()];
    const stopped = (id: string) => (this.events.get(id) ?? []).some((e) => e.event === 'RETIRED' && e.reasonCode === EMERGENCY_RETIRE_REASON);
    const templates = rows.filter(
      (r) => r.providerTemplateId !== null && (r.status === 'ACTIVE' || (r.status === 'RETIRED' && r.retiredAtMs !== null && r.retiredAtMs > retiredAfterMs && !stopped(r.id))),
    );
    const managed = new Map(rows.filter((r) => r.activatedAtMs !== null).map((r) => [`${r.kind}|${r.locale}`, { kind: r.kind, locale: r.locale }]));
    return { templates: templates.map(copy), managed: [...managed.values()] };
  }
}
