// 운영 명령 표에서 선언 기준에 든 명령과 명령 사건을 읽는다(ops_command·command_event, 색인 ops_command_event_idx).
import { and, asc, desc, eq, gte, inArray, isNull, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { TimelineLine } from '../../../reports/index.js';
import { INCIDENT_COMMAND_TYPES, TIMELINE_STAGES, type IncidentCommandType, type TriggerCommand } from '../../domain/incident.js';
import type { IncidentCommands } from '../../domain/ports.js';

const command = pgTable('ops_command', {
  id: uuid('id').primaryKey(),
  type: text('type').notNull(),
  state: text('state').notNull(),
  params: jsonb('params').notNull(),
  requestedRole: text('requested_role').notNull(),
  eventId: uuid('event_id'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});
const commandEvent = pgTable('command_event', {
  commandId: uuid('command_id').notNull(),
  seq: integer('seq').notNull(),
  type: text('type').notNull(),
  actorRole: text('actor_role').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
});

/** 아직 실행하지 않았거나 반려된 상태 */
const NOT_EXECUTED = ['DRAFTED', 'DRY_RUN', 'PENDING_APPROVAL', 'REJECTED'];
const TRIGGERS_MAX = 100;

/** 사람이 실행한, 선언 기준에 든 명령. 결제 진입을 다시 여는 갈래는 푸는 일이라 뺀다(ADR-0366 결정 8) */
const isTrigger = (): SQL | undefined =>
  and(
    inArray(command.type, [...INCIDENT_COMMAND_TYPES]),
    notInArray(command.state, NOT_EXECUTED),
    sql`${command.requestedRole} <> 'system'`,
    sql`coalesce(${command.params} ->> 'mode', '') <> 'PAYMENT_ENTRY_RELEASE'`,
  );
/** 회차를 여럿 고른 명령은 event_id에 첫 회차만 있다. 나머지는 params.eventIds에서 찾는다 */
const ofEvent = (eventId: string | undefined): SQL | undefined => (eventId === undefined ? undefined : or(eq(command.eventId, eventId), isNull(command.eventId), sql`strpos(lower(${command.params} ->> 'eventIds'), ${eventId.toLowerCase()}) > 0`));

const TRIGGER_COLUMNS = { id: command.id, type: command.type, eventId: command.eventId, createdAt: command.createdAt };
/** 회차를 묻고 읽었으면 그 회차의 할 일로 보인다 */
const triggerOf = (r: { id: string; type: string; eventId: string | null; createdAt: Date }, askedEventId?: string): TriggerCommand => ({ commandId: r.id, type: r.type as IncidentCommandType, eventId: r.eventId === null ? null : (askedEventId ?? r.eventId), requestedAtMs: r.createdAt.getTime() });

export class DrizzleIncidentCommands implements IncidentCommands {
  constructor(private readonly database: Database) {}

  async triggers(q: { sinceMs: number; eventId?: string }): Promise<readonly TriggerCommand[]> {
    const rows = await this.database.db
      .select(TRIGGER_COLUMNS)
      .from(command)
      .where(and(isTrigger(), gte(command.createdAt, new Date(q.sinceMs)), ofEvent(q.eventId)))
      .orderBy(desc(command.createdAt), desc(command.id))
      .limit(TRIGGERS_MAX);
    return rows.map((r) => triggerOf(r, q.eventId));
  }

  async trigger(commandId: string): Promise<TriggerCommand | undefined> {
    const [row] = await this.database.db.select(TRIGGER_COLUMNS).from(command).where(and(eq(command.id, commandId), isTrigger())).limit(1);
    return row && triggerOf(row);
  }

  async events(q: { eventId?: string; fromMs: number; toMs: number; limit: number }): Promise<readonly TimelineLine[]> {
    const rows = await this.database.db
      .select({ commandId: command.id, commandType: command.type, stage: commandEvent.type, actorRole: commandEvent.actorRole, at: commandEvent.createdAt })
      .from(command)
      .innerJoin(commandEvent, eq(commandEvent.commandId, command.id))
      // 명령은 사건보다 먼저 생긴다. 앞서 만든 명령의 뒤늦은 사건(되돌리기 등)도 그 시간에 있었으면 든다
      .where(and(inArray(commandEvent.type, [...TIMELINE_STAGES]), gte(commandEvent.createdAt, new Date(q.fromMs)), lt(commandEvent.createdAt, new Date(q.toMs)), lt(command.createdAt, new Date(q.toMs)), ofEvent(q.eventId)))
      .orderBy(asc(commandEvent.createdAt), asc(command.id), asc(commandEvent.seq))
      .limit(q.limit);
    return rows.map((r) => ({ kind: 'COMMAND', at: r.at.toISOString(), commandId: r.commandId, commandType: r.commandType, stage: r.stage, actorRole: r.actorRole }));
  }
}
