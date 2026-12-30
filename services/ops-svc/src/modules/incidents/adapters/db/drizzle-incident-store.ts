// 인시던트 선언 저장소(ops 0151, docs/data.md ops_incident). 멱등 기록 → 행 → 감사 체인을 한 트랜잭션에 쓴다.
import { IdempotencyStore, type Clock, type Database } from '@peaket/platform';
import { and, asc, desc, eq, gte, isNull, or } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { appendAuditIn } from '../../../audit/index.js';
import type { DetectionPath, Incident } from '../../domain/incident.js';
import { declaredAuditOf } from '../../domain/incident-audit.js';
import type { IncidentIdempotency, IncidentStore } from '../../domain/ports.js';

const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const incident = pgTable('ops_incident', {
  id: uuid('id').primaryKey(),
  eventId: uuid('event_id'),
  commandId: uuid('command_id'),
  summary: text('summary').notNull(),
  detectionPath: text('detection_path').notNull(),
  occurredAt: time('occurred_at').notNull(),
  noticedAt: time('noticed_at').notNull(),
  firstAlertAt: time('first_alert_at'),
  declaredBy: uuid('declared_by').notNull(),
  declaredAt: time('declared_at').notNull(),
  alertSentAt: time('alert_sent_at'),
});
/** 명령 종류는 명령 표에서 읽는다(선언에 옮겨 적지 않는다) */
const command = pgTable('ops_command', { id: uuid('id').primaryKey(), type: text('type').notNull() });

const LIST_MAX = 100;
/** 같은 명령을 두 사람이 함께 선언했다 */
class CommandAlreadyDeclared extends Error {}

const toIncident = (r: typeof incident.$inferSelect, commandType: string | null): Incident => ({
  incidentId: r.id,
  eventId: r.eventId,
  ...(r.commandId !== null ? { commandId: r.commandId } : {}),
  ...(commandType !== null ? { commandType } : {}),
  summary: r.summary,
  detectionPath: r.detectionPath as DetectionPath,
  occurredAtMs: r.occurredAt.getTime(),
  noticedAtMs: r.noticedAt.getTime(),
  ...(r.firstAlertAt !== null ? { firstAlertAtMs: r.firstAlertAt.getTime() } : {}),
  declaredBy: r.declaredBy,
  declaredAtMs: r.declaredAt.getTime(),
});

export class DrizzleIncidentStore implements IncidentStore {
  readonly #idem: IdempotencyStore;

  constructor(
    private readonly database: Database,
    clock: Clock,
  ) {
    this.#idem = new IdempotencyStore({ clock });
  }

  async declare(i: Incident, idem: IncidentIdempotency): Promise<Incident | undefined> {
    try {
      const incidentId = await this.database.transaction((tx) =>
        this.#idem.run<string>(tx, idem, {
          execute: async () => {
            const inserted = await tx
              .insert(incident)
              .values({
                id: i.incidentId,
                eventId: i.eventId,
                commandId: i.commandId ?? null,
                summary: i.summary,
                detectionPath: i.detectionPath,
                occurredAt: new Date(i.occurredAtMs),
                noticedAt: new Date(i.noticedAtMs),
                firstAlertAt: i.firstAlertAtMs === undefined ? null : new Date(i.firstAlertAtMs),
                declaredBy: i.declaredBy,
                declaredAt: new Date(i.declaredAtMs),
              })
              .onConflictDoNothing()
              .returning({ id: incident.id });
            // 멱등 기록까지 되돌리려고 던진다
            if (inserted.length === 0) throw new CommandAlreadyDeclared();
            await appendAuditIn(tx, declaredAuditOf(i));
            return { resultRef: i.incidentId, value: i.incidentId };
          },
          replay: async (resultRef) => resultRef,
        }),
      );
      return incidentId === i.incidentId ? i : await this.get(incidentId);
    } catch (e) {
      if (e instanceof CommandAlreadyDeclared) return undefined;
      throw e;
    }
  }

  async get(incidentId: string): Promise<Incident | undefined> {
    const [row] = await this.#select().where(eq(incident.id, incidentId)).limit(1);
    return row && toIncident(row.incident, row.commandType);
  }

  async list(q: { sinceMs: number; eventId?: string }): Promise<readonly Incident[]> {
    const rows = await this.#select()
      .where(and(gte(incident.occurredAt, new Date(q.sinceMs)), q.eventId === undefined ? undefined : or(eq(incident.eventId, q.eventId), isNull(incident.eventId))))
      .orderBy(desc(incident.occurredAt), desc(incident.id))
      .limit(LIST_MAX);
    return rows.map((r) => toIncident(r.incident, r.commandType));
  }

  async unsent(limit: number): Promise<readonly Incident[]> {
    const rows = await this.#select().where(isNull(incident.alertSentAt)).orderBy(asc(incident.declaredAt)).limit(limit);
    return rows.map((r) => toIncident(r.incident, r.commandType));
  }

  async markSent(incidentId: string, atMs: number): Promise<void> {
    await this.database.db.update(incident).set({ alertSentAt: new Date(atMs) }).where(eq(incident.id, incidentId));
  }

  #select() {
    return this.database.db.select({ incident, commandType: command.type }).from(incident).leftJoin(command, eq(command.id, incident.commandId));
  }
}
