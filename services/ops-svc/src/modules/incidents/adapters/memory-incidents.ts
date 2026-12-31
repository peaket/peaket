// 메모리 구현(시험·local 메모리 조립). Drizzle 구현과 같은 규칙을 지킨다.
import { idempotencyKeyReused } from '@peaket/platform';
import type { AuditChain } from '../../audit/index.js';
import { eventIdsOf, type Command, type CommandStore } from '../../commands/index.js';
import type { TimelineLine } from '../../reports/index.js';
import { declaredAuditOf } from '../domain/incident-audit.js';
import { INCIDENT_COMMAND_TYPES, TIMELINE_STAGES, type Incident, type IncidentCommandType, type TriggerCommand } from '../domain/incident.js';
import type { IncidentCommands, IncidentIdempotency, IncidentStore } from '../domain/ports.js';

const isOf = (eventId: string | undefined, of: string | null | undefined): boolean => eventId === undefined || of === undefined || of === null || of === eventId;

export class MemoryIncidentStore implements IncidentStore {
  readonly #rows = new Map<string, Incident & { sentAtMs?: number }>();
  readonly #idempotency = new Map<string, { readonly hash: string; readonly incidentId: string }>();

  constructor(private readonly audit: AuditChain) {}

  async declare(incident: Incident, idem: IncidentIdempotency): Promise<Incident | undefined> {
    const key = `${idem.accountRef}\n${idem.operation}\n${idem.key}`;
    const hash = Buffer.from(idem.requestHash).toString('hex');
    const seen = this.#idempotency.get(key);
    if (seen) {
      if (seen.hash !== hash) throw idempotencyKeyReused();
      return this.#rows.get(seen.incidentId);
    }
    if (incident.commandId !== undefined && [...this.#rows.values()].some((r) => r.commandId === incident.commandId)) return undefined;
    this.#rows.set(incident.incidentId, incident);
    this.#idempotency.set(key, { hash, incidentId: incident.incidentId });
    await this.audit.append(declaredAuditOf(incident));
    return incident;
  }

  async get(incidentId: string): Promise<Incident | undefined> {
    return this.#rows.get(incidentId);
  }

  async list(q: { sinceMs: number; eventId?: string }): Promise<readonly Incident[]> {
    return [...this.#rows.values()].filter((r) => r.occurredAtMs >= q.sinceMs && isOf(q.eventId, r.eventId)).sort((a, b) => b.occurredAtMs - a.occurredAtMs);
  }

  async unsent(limit: number): Promise<readonly Incident[]> {
    return [...this.#rows.values()].filter((r) => r.sentAtMs === undefined).slice(0, limit);
  }

  async markSent(incidentId: string, atMs: number): Promise<void> {
    const row = this.#rows.get(incidentId);
    if (row) this.#rows.set(incidentId, { ...row, sentAtMs: atMs });
  }
}

const NOT_EXECUTED: ReadonlySet<string> = new Set(['DRAFTED', 'DRY_RUN', 'PENDING_APPROVAL', 'REJECTED']);
const isTrigger = (c: Command): boolean =>
  (INCIDENT_COMMAND_TYPES as readonly string[]).includes(c.type) && !NOT_EXECUTED.has(c.state) && c.requestedRole !== 'system' && (c.params as { mode?: unknown }).mode !== 'PAYMENT_ENTRY_RELEASE';
const isCommandOf = (eventId: string | undefined, c: Command): boolean => isOf(eventId, c.eventId) || (eventId !== undefined && eventIdsOf(c.params).includes(eventId));
const triggerOf = (c: Command, askedEventId?: string): TriggerCommand => ({ commandId: c.commandId, type: c.type as IncidentCommandType, eventId: c.eventId === undefined ? null : (askedEventId ?? c.eventId), requestedAtMs: c.createdAtMs });

const STORE_MAX = 1_000;

/** 메모리 명령 저장소에서 읽는다 */
export class StoredIncidentCommands implements IncidentCommands {
  constructor(private readonly store: CommandStore) {}

  async triggers(q: { sinceMs: number; eventId?: string }): Promise<readonly TriggerCommand[]> {
    const { items } = await this.store.list({ limit: STORE_MAX });
    return items.filter((c) => isTrigger(c) && c.createdAtMs >= q.sinceMs && isCommandOf(q.eventId, c)).map((c) => triggerOf(c, q.eventId));
  }

  async trigger(commandId: string): Promise<TriggerCommand | undefined> {
    const found = await this.store.find(commandId);
    return found && isTrigger(found) ? triggerOf(found) : undefined;
  }

  async events(q: { eventId?: string; fromMs: number; toMs: number; limit: number }): Promise<readonly TimelineLine[]> {
    const { items } = await this.store.list({ limit: STORE_MAX });
    const lines: TimelineLine[] = [];
    for (const c of items.filter((x) => isCommandOf(q.eventId, x))) {
      for (const e of (await this.store.timelineOf?.(c.commandId)) ?? []) {
        if (TIMELINE_STAGES.includes(e.type) && e.createdAtMs >= q.fromMs && e.createdAtMs < q.toMs) lines.push({ kind: 'COMMAND', at: new Date(e.createdAtMs).toISOString(), commandId: c.commandId, commandType: c.type, stage: e.type, actorRole: e.actorRole });
      }
    }
    return lines.sort((a, b) => (a.at < b.at ? -1 : 1)).slice(0, q.limit);
  }
}
