// 보안 사고 유스케이스(F-07-11, FR-063, ADR-0049, control-tower §9.1).
// 등록하면 인지 시각에서 의무별 기한을 만들고, commander의 해당 판단 뒤에만 신고·통지 기록을 받는다.
// 판단 전이거나 남은 의무가 있으면 종결은 409다. 판단·종결은 Idempotency-Key로 다시 보내도 같은 결과다.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import {
  cleanIncidentText,
  dutiesAfterFiling,
  dutiesOf,
  INCIDENT_DUTIES,
  isIncidentFullView,
  missingDuties,
  type IncidentDecision,
  type IncidentDuty,
  type IncidentFilingRecord,
  type IncidentKind,
  type IncidentRecord,
} from '../domain/incident.js';
import type { ComplianceAlerts, ComplianceAudit, ComplianceRecordsStore } from '../domain/ports.js';
import { incidentFullView, incidentSummaryView, isoOf } from './compliance-views.js';

export interface ComplianceIncidentActor {
  readonly accountId: string;
  readonly role: string;
}

export interface IncidentCreateInput {
  readonly kind: IncidentKind;
  readonly awareAt: string;
  readonly affectedCount?: number;
  readonly sensitiveOrUnique: boolean;
  readonly externalAccess: boolean;
  readonly summary?: string;
}

export interface IncidentFilingInput {
  readonly duty: IncidentDuty;
  readonly channel: string;
  readonly doneAt: string;
  readonly summary: string;
}

export interface IncidentsDeps {
  readonly records: ComplianceRecordsStore;
  readonly audit: ComplianceAudit;
  readonly clock: Clock;
  /** 등록 SEV1(FR-063). 앱 조립이 넘긴다. 없으면(앱 조립 밖 시험) 경보를 열지 않는다 */
  readonly alerts?: ComplianceAlerts;
}

/** 보안 사고 등록 경보의 종류. 종결하면 푼다 */
export const INCIDENT_ALERT_KIND = 'security-incident';

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-invalid', status: 400, title: '멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다' });
const reusedKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
const invalidBody = (detail: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail });
const stateConflict = (detail: string): ProblemError => new ProblemError({ type: 'security-incident-state-conflict', status: 409, title: '지금 보안 사고 상태에서는 할 수 없습니다', detail });
const dutyInvalid = (): ProblemError => new ProblemError({ type: 'incident-duty-invalid', status: 422, title: '이 사고의 의무가 아닙니다' });

const hashOf = (value: unknown): string => createHash('sha256').update(canonicalize(value) ?? '', 'utf8').digest('hex');
const emit = async (audit: ComplianceAudit, input: Parameters<NonNullable<ComplianceAudit['event']>>[0]): Promise<void> => {
  if (audit.event) await audit.event(input);
};

/**
 * 신고 기록의 ID. 표에 멱등 키 칸이 없어 사고·계정·키에서 ID를 만들고, 같은 요청이 겹치면 기본 키가 막게 한다(UUIDv8, RFC 9562 §5.8).
 * 같은 키의 다른 본문은 저장된 행의 내용과 견줘 가려낸다
 */
function filingIdOf(incidentId: string, accountId: string, idempotencyKey: string): string {
  const h = hashOf({ incidentId, accountId, idempotencyKey });
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const isSameFiling = (a: IncidentFilingRecord, b: IncidentFilingRecord): boolean =>
  a.duty === b.duty && a.channel === b.channel && a.doneAtMs === b.doneAtMs && a.summary === b.summary;

export class Incidents {
  constructor(private readonly d: IncidentsDeps) {}

  /** 등록은 멱등 키가 필수다. 같은 키·같은 본문은 기존 사고를 돌려주고, 같은 키·다른 본문은 422다. */
  async create(input: IncidentCreateInput, actor: ComplianceIncidentActor, rawKey: string | undefined): Promise<{ incidentId: string }> {
    if (!rawKey) throw invalidKey();
    const requestHash = hashOf(input);
    const existing = await this.d.records.findIncidentByIdempotency(actor.accountId, rawKey);
    if (existing) {
      if (existing.requestHash !== requestHash) throw reusedKey();
      // 앞 요청이 등록만 하고 경보를 열지 못했을 수 있다. 여는 일은 멱등이다
      if (existing.status === 'OPEN') await this.#raise(existing);
      return { incidentId: existing.incidentId };
    }
    const now = this.d.clock.now();
    const awareAtMs = Date.parse(input.awareAt);
    const incident: IncidentRecord = {
      incidentId: uuidv7(this.d.clock),
      createdBy: actor.accountId,
      idempotencyKey: rawKey,
      requestHash,
      kind: input.kind,
      awareAtMs,
      ...(input.affectedCount !== undefined ? { affectedCount: input.affectedCount } : {}),
      sensitiveOrUnique: input.sensitiveOrUnique,
      externalAccess: input.externalAccess,
      summary: cleanIncidentText(input.summary ?? ''),
      duties: dutiesOf(input.kind, awareAtMs, { ...(input.affectedCount !== undefined ? { affectedCount: input.affectedCount } : {}), sensitiveOrUnique: input.sensitiveOrUnique, externalAccess: input.externalAccess }),
      status: 'OPEN',
      version: 1,
      createdAtMs: now,
      updatedAtMs: now,
    };
    try {
      await this.d.records.insertIncident(incident);
    } catch (e) {
      const again = await this.d.records.findIncidentByIdempotency(actor.accountId, rawKey);
      if (again && again.requestHash === requestHash) return { incidentId: again.incidentId };
      throw e;
    }
    await this.#raise(incident);
    await emit(this.d.audit, {
      action: 'SECURITY_INCIDENT_CREATED',
      recordId: incident.incidentId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { kind: incident.kind, duties: incident.duties.map((x) => x.duty).join(',') },
    });
    return { incidentId: incident.incidentId };
  }

  /** 등록하면 SEV1이다. 요약 글은 사람이 적은 글이라 경보에 싣지 않는다 */
  async #raise(incident: IncidentRecord): Promise<void> {
    await this.d.alerts?.handle({
      eventKey: incident.incidentId,
      kind: INCIDENT_ALERT_KIND,
      severity: 'SEV1',
      source: 'compliance',
      reason: '보안 사고가 등록됐습니다. 신고·통지 기한을 확인하세요(RB-20)',
      detail: { incidentKind: incident.kind, awareAt: isoOf(incident.awareAtMs), duties: incident.duties.map((d) => d.duty).join(',') },
    });
  }

  async list(q: { statuses?: readonly ('OPEN' | 'CLOSED')[]; sort: 'DUE_ASC' | 'LATEST'; cursor?: string; limit: number }, role: string): Promise<{ items: unknown[]; nextCursor: string | null }> {
    const all = await this.d.records.listIncidents({ ...(q.statuses ? { statuses: q.statuses } : {}) });
    const filings = await this.d.records.filingsOfIncidents(all.map((i) => i.incidentId));
    const rows = all.map((i) => {
      const own = filings.filter((f) => f.incidentId === i.incidentId);
      const due = incidentSummaryView(i, own).nextDueAt;
      return { incident: i, filings: own, dueMs: due === null ? null : Date.parse(due) };
    });
    rows.sort((a, b) => {
      if (q.sort === 'LATEST') return b.incident.createdAtMs - a.incident.createdAtMs;
      if (a.dueMs === null && b.dueMs === null) return b.incident.createdAtMs - a.incident.createdAtMs;
      if (a.dueMs === null) return 1;
      if (b.dueMs === null) return -1;
      return a.dueMs - b.dueMs;
    });
    // 커서는 사고 ID다. 정렬(DUE_ASC·LATEST)이 바뀌어도 같은 커서로 이어 볼 수 있게 ID로 찾는다.
    const at = q.cursor ? rows.findIndex((r) => r.incident.incidentId === q.cursor) : -1;
    const start = at >= 0 ? at + 1 : 0;
    const page = rows.slice(start, start + q.limit);
    const nextCursor = start + page.length < rows.length ? (page.at(-1)?.incident.incidentId ?? null) : null;
    const full = isIncidentFullView(role);
    return {
      items: page.map((r) => (full ? incidentFullView(r.incident, r.filings) : incidentSummaryView(r.incident, r.filings))),
      nextCursor,
    };
  }

  async detail(incidentId: string, actor: ComplianceIncidentActor): Promise<unknown> {
    const incident = await this.d.records.findIncident(incidentId);
    if (!incident) throw notFound();
    const filings = await this.d.records.filingsOf(incidentId);
    await emit(this.d.audit, {
      action: 'SECURITY_INCIDENT_VIEWED',
      recordId: incidentId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: this.d.clock.now(),
      detail: { view: isIncidentFullView(actor.role) ? 'FULL' : 'SUMMARY' },
    });
    return isIncidentFullView(actor.role) ? incidentFullView(incident, filings) : incidentSummaryView(incident, filings);
  }

  /** 신고·통지는 commander가 '해당'으로 판단한 뒤에만 기록한다. 의무별 기한은 등록 때 계산해 둔다. 같은 키·같은 본문은 한 줄만 남긴다 */
  async file(incidentId: string, input: IncidentFilingInput, actor: ComplianceIncidentActor, rawKey: string | undefined): Promise<void> {
    if (!rawKey) throw invalidKey();
    const incident = await this.d.records.findIncident(incidentId);
    if (!incident) throw notFound();
    const channel = cleanIncidentText(input.channel);
    const summary = cleanIncidentText(input.summary);
    if (!channel || !summary) throw invalidBody('기관·방법과 내용 요약은 비울 수 없습니다');
    const now = this.d.clock.now();
    const due = incident.duties.find((d) => d.duty === input.duty)?.dueAtMs;
    const filing: IncidentFilingRecord = {
      filingId: filingIdOf(incidentId, actor.accountId, rawKey),
      incidentId,
      duty: input.duty,
      ...(due !== null && due !== undefined ? { dueAtMs: due } : {}),
      channel,
      doneAtMs: Date.parse(input.doneAt),
      summary,
      createdAtMs: now,
    };
    // 답을 잃은 사이 사고가 종결됐어도 이미 남긴 기록은 성공으로 답해야 해서 상태보다 먼저 본다
    if (await this.#isReplay(filing)) return;
    if (incident.status === 'CLOSED') throw stateConflict('이미 종결된 사고입니다');
    if (!incident.decision) throw stateConflict('commander의 해당 판단이 기록되기 전에는 신고·통지를 기록할 수 없습니다');
    if (incident.decision === 'NOT_APPLICABLE') throw stateConflict('해당 없음으로 판단한 사고에는 신고·통지를 기록하지 않습니다');
    if (!incident.duties.some((d) => d.duty === input.duty)) throw dutyInvalid();
    try {
      await this.d.records.insertIncidentFiling(filing);
    } catch (e) {
      // 같은 키의 첫 요청이 커밋 전에 겹치면 기본 키가 막는다. 다시 읽어 같은 요청이면 그 결과를 준다
      if (await this.#isReplay(filing)) return;
      throw e;
    }
    await this.#openFollowUp(incidentId, input.duty, filing.doneAtMs);
    await emit(this.d.audit, { action: 'SECURITY_INCIDENT_FILING_RECORDED', recordId: incidentId, actorId: actor.accountId, role: actor.role, atMs: now, detail: { duty: input.duty } });
  }

  /** 이미 남긴 같은 요청인가. 같은 키의 다른 본문이면 422다 */
  async #isReplay(filing: IncidentFilingRecord): Promise<boolean> {
    const saved = (await this.d.records.filingsOf(filing.incidentId)).find((f) => f.filingId === filing.filingId);
    if (!saved) return false;
    if (!isSameFiling(saved, filing)) throw reusedKey();
    // 앞 요청이 줄만 남기고 다음 의무의 기한을 적지 못했을 수 있다. 적는 일은 멱등이다
    await this.#openFollowUp(filing.incidentId, filing.duty, filing.doneAtMs);
    return true;
  }

  /** 신고 기록이 만드는 다음 의무의 기한을 사고에 적는다. 다른 쓰기와 겹치면 다시 읽어 한 번 더 한다 */
  async #openFollowUp(incidentId: string, duty: IncidentDuty, doneAtMs: number): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await this.d.records.findIncident(incidentId);
      const duties = current ? dutiesAfterFiling(current.duties, duty, doneAtMs) : undefined;
      if (!current || !duties) return;
      if (await this.d.records.saveIncident({ ...current, duties, version: current.version + 1, updatedAtMs: this.d.clock.now() }, current.version)) return;
    }
    throw stateConflict('다른 요청이 먼저 처리했습니다');
  }

  async determine(incidentId: string, input: { outcome: IncidentDecision; reason: string }, actor: ComplianceIncidentActor, rawKey: string | undefined): Promise<{ incidentId: string; decidedAt: string }> {
    if (!rawKey) throw invalidKey();
    const incident = await this.d.records.findIncident(incidentId);
    if (!incident) throw notFound();
    const requestHash = hashOf(input);
    if (incident.decision) {
      if (incident.decisionIdempotencyKey === rawKey) {
        if (incident.decisionRequestHash !== requestHash) throw reusedKey();
        return { incidentId, decidedAt: isoOf(incident.decidedAtMs ?? this.d.clock.now()) };
      }
      throw stateConflict('이미 판단한 사고입니다');
    }
    if (incident.status === 'CLOSED') throw stateConflict('이미 종결된 사고입니다');
    const reason = cleanIncidentText(input.reason);
    if (!reason) throw invalidBody('판단 사유는 비울 수 없습니다');
    const now = this.d.clock.now();
    const next: IncidentRecord = {
      ...incident,
      decision: input.outcome,
      decisionReason: reason,
      decidedBy: actor.accountId,
      decidedAtMs: now,
      decisionIdempotencyKey: rawKey,
      decisionRequestHash: requestHash,
      version: incident.version + 1,
      updatedAtMs: now,
    };
    if (!(await this.d.records.saveIncident(next, incident.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, { action: 'SECURITY_INCIDENT_DETERMINED', recordId: incidentId, actorId: actor.accountId, role: actor.role, atMs: now, detail: { outcome: input.outcome } });
    return { incidentId, decidedAt: isoOf(now) };
  }

  /** 종결은 판단과 남은 의무가 모두 끝나야 한다. '해당 없음' 판단이면 의무 없이 닫는다. */
  async close(incidentId: string, actor: ComplianceIncidentActor, rawKey: string | undefined): Promise<{ incidentId: string; closedAt: string }> {
    if (!rawKey) throw invalidKey();
    const incident = await this.d.records.findIncident(incidentId);
    if (!incident) throw notFound();
    const requestHash = hashOf({ incidentId });
    if (incident.status === 'CLOSED') {
      if (incident.closureIdempotencyKey === rawKey) {
        if (incident.closureRequestHash !== requestHash) throw reusedKey();
        return { incidentId, closedAt: isoOf(incident.closedAtMs ?? this.d.clock.now()) };
      }
      throw stateConflict('이미 종결된 사고입니다');
    }
    if (!incident.decision) throw stateConflict('commander의 해당 판단이 기록되기 전에는 종결할 수 없습니다');
    if (incident.decision !== 'NOT_APPLICABLE') {
      const filings = await this.d.records.filingsOf(incidentId);
      const missing = missingDuties(incident, filings);
      if (missing.length > 0) throw stateConflict(`남은 의무가 있습니다: ${missing.join(', ')}`);
    }
    const now = this.d.clock.now();
    const next: IncidentRecord = {
      ...incident,
      status: 'CLOSED',
      closedAtMs: now,
      closureIdempotencyKey: rawKey,
      closureRequestHash: requestHash,
      version: incident.version + 1,
      updatedAtMs: now,
    };
    if (!(await this.d.records.saveIncident(next, incident.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await this.d.alerts?.resolve({ eventKey: incidentId, kind: INCIDENT_ALERT_KIND, reason: '보안 사고를 종결했습니다' });
    await emit(this.d.audit, { action: 'SECURITY_INCIDENT_CLOSED', recordId: incidentId, actorId: actor.accountId, role: actor.role, atMs: now });
    return { incidentId, closedAt: isoOf(now) };
  }
}

export { INCIDENT_DUTIES };
