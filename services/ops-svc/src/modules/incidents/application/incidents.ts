// 인시던트 목록·선언·초안(openapi /v1/ops/incidents*, POL-022, C-T34, ADR-0704).
import { ProblemError, uuidv7 } from '@peaket/platform';
import type { TimelineLine, TimelineLookup, TimelineQuery } from '../../reports/index.js';
import { ALERT_LOOKBACK_MS, detectionPathOf, INCIDENT_LIST_MS, incidentViewOf, summaryOf, todoViewOf, type Incident, type IncidentView } from '../domain/incident.js';
import type { EventNames, IncidentAlerts, IncidentCommands, IncidentIdempotency, IncidentStore } from '../domain/ports.js';
import { postmortemDraftOf } from '../domain/postmortem.js';

/** 초안에 싣는 시간순 기록의 줄 수 [가정] */
const DRAFT_TIMELINE_LIMIT = 300;
/** 초안이 선언 뒤 이만큼까지의 기록을 싣는다(끝난 때를 모르므로) [가정] */
const DRAFT_AFTER_MS = 6 * 60 * 60_000;
const ALERT_SCAN_LIMIT = 500;

export interface DeclareInput {
  readonly commandId?: string;
  readonly eventId?: string;
  readonly summary: string;
  readonly noticedAtMs?: number;
  readonly isReportedFromOutside: boolean;
}

export interface IncidentsDeps {
  readonly store: IncidentStore;
  readonly commands: IncidentCommands;
  readonly alerts: IncidentAlerts;
  readonly events?: EventNames;
  readonly clock: { now(): number; monotonicMs(): number };
}

const invalidBody = (detail: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail });
const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const alreadyDeclared = (): ProblemError => new ProblemError({ type: 'incident-already-declared', status: 409, title: '이미 선언한 인시던트입니다' });

const byTime = (a: TimelineLine, b: TimelineLine): number => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
const isPaging = (line: TimelineLine): boolean => line.severity === 'SEV1' || line.severity === 'SEV2';

export class Incidents implements TimelineLookup {
  constructor(private readonly d: IncidentsDeps) {}

  /** 선언한 것과 선언할 일을 최신순으로 */
  async list(eventId?: string): Promise<IncidentView[]> {
    const q = { sinceMs: this.d.clock.now() - INCIDENT_LIST_MS, ...(eventId !== undefined ? { eventId: eventId.toLowerCase() } : {}) };
    const [declared, triggers] = await Promise.all([this.d.store.list(q), this.d.commands.triggers(q)]);
    const done = new Set(declared.map((i) => i.commandId));
    const todos = triggers.filter((c) => !done.has(c.commandId)).map(todoViewOf);
    return [...declared.map(incidentViewOf), ...todos].sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1));
  }

  async declare(input: DeclareInput, declaredBy: string, idem: IncidentIdempotency): Promise<IncidentView> {
    const now = this.d.clock.now();
    const summary = summaryOf(input.summary);
    if (summary === undefined) throw invalidBody('무슨 일인지 500자 안으로 적습니다');
    if (input.commandId !== undefined && input.eventId !== undefined) throw invalidBody('명령을 고르면 회차는 그 명령에서 옵니다');
    if (input.noticedAtMs !== undefined && input.noticedAtMs > now) throw invalidBody('안 시각이 지금보다 뒤입니다');

    const command = input.commandId === undefined ? undefined : await this.d.commands.trigger(input.commandId.toLowerCase());
    if (input.commandId !== undefined && !command) throw notFound();
    const noticedAtMs = input.noticedAtMs ?? command?.requestedAtMs ?? now;
    const eventId = command ? command.eventId : (input.eventId?.toLowerCase() ?? null);
    const firstAlertAtMs = await this.#firstAlertAt(eventId, noticedAtMs, now);

    const incident: Incident = {
      incidentId: uuidv7(this.d.clock),
      eventId,
      ...(command ? { commandId: command.commandId, commandType: command.type } : {}),
      summary,
      detectionPath: detectionPathOf({ noticedAtMs, isReportedFromOutside: input.isReportedFromOutside, ...(firstAlertAtMs !== undefined ? { firstAlertAtMs } : {}) }),
      occurredAtMs: command?.requestedAtMs ?? noticedAtMs,
      noticedAtMs,
      ...(firstAlertAtMs !== undefined ? { firstAlertAtMs } : {}),
      declaredBy,
      declaredAtMs: now,
    };
    const saved = await this.d.store.declare(incident, idem);
    if (!saved) throw alreadyDeclared();
    return incidentViewOf(saved);
  }

  /** 초안은 읽을 때마다 기록에서 새로 만든다 */
  async draft(incidentId: string): Promise<string> {
    const incident = await this.d.store.get(incidentId.toLowerCase());
    if (!incident) throw notFound();
    const from = Math.min(incident.noticedAtMs, incident.firstAlertAtMs ?? incident.noticedAtMs) - ALERT_LOOKBACK_MS;
    const timeline = await this.between({
      ...(incident.eventId !== null ? { eventId: incident.eventId } : {}),
      fromMs: from,
      toMs: Math.min(this.d.clock.now(), incident.declaredAtMs + DRAFT_AFTER_MS),
      limit: DRAFT_TIMELINE_LIMIT,
    });
    return postmortemDraftOf(incident, await this.#eventName(incident.eventId), timeline);
  }

  /** 명령과 경보를 한 시간축에(공연 리포트의 시간순 기록도 이것을 읽는다) */
  async between(q: TimelineQuery): Promise<readonly TimelineLine[]> {
    const [commands, alerts] = await Promise.all([this.d.commands.events(q), this.d.alerts.overlapping(q)]);
    return [...commands, ...alerts].sort(byTime).slice(0, q.limit);
  }

  async #firstAlertAt(eventId: string | null, noticedAtMs: number, nowMs: number): Promise<number | undefined> {
    const fromMs = noticedAtMs - ALERT_LOOKBACK_MS;
    const alerts = await this.d.alerts.overlapping({ ...(eventId !== null ? { eventId } : {}), fromMs, toMs: nowMs, limit: ALERT_SCAN_LIMIT });
    // 겹친 경보에는 며칠 전에 울려 아직 풀리지 않은 것도 있다. 이 일을 알린 경보는 한 시간 안에 울린 것이다(ADR-0704 결정 4)
    const first = alerts.find((a) => isPaging(a) && Date.parse(a.at) >= fromMs);
    return first ? Date.parse(first.at) : undefined;
  }

  /** 이름을 읽지 못해도 초안은 낸다(회차 ID를 적는다) */
  async #eventName(eventId: string | null): Promise<string | undefined> {
    if (eventId === null) return undefined;
    try {
      return await this.d.events?.nameOf(eventId);
    } catch {
      return undefined;
    }
  }
}
