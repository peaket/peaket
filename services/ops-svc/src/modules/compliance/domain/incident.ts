// 보안 사고 한 건의 순수 규칙(FR-063, ADR-0049, control-tower §9.1).
// 인지 시각에서 의무별 기한을 만들고, 해당 판단·신고·통지 기록·종결의 조건을 정한다.
import { cleanDataRequestText, DAY_MS, HOUR_MS } from './data-request.js';

export const INCIDENT_KINDS = ['INTRUSION', 'PERSONAL_DATA', 'PERSONAL_DATA_POSSIBLE'] as const;
export const INCIDENT_STATUSES = ['OPEN', 'CLOSED'] as const;
export const INCIDENT_DECISIONS = ['APPLICABLE', 'UNDECIDED', 'NOT_APPLICABLE'] as const;
export const INCIDENT_DUTIES = [
  'KISA_REPORT_24H',
  'ADDITIONAL_24H',
  'USER_NOTICE',
  'RELIEF_14D',
  'SUBJECT_NOTICE_72H',
  'PIPC_REPORT_72H',
  'POSSIBILITY_NOTICE_72H',
  'NOT_LEAKED_NOTICE',
] as const;

export type IncidentKind = (typeof INCIDENT_KINDS)[number];
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export type IncidentDecision = (typeof INCIDENT_DECISIONS)[number];
export type IncidentDuty = (typeof INCIDENT_DUTIES)[number];

/** 의무 하나의 기한. dueAtMs가 null이면 계기(추가 사실·미유출 확인·피해구제 조치의 앞선 신고)가 있어야 하는 의무다 */
export interface IncidentDutyRecord {
  readonly duty: IncidentDuty;
  readonly dueAtMs: number | null;
}

export interface IncidentRecord {
  readonly incidentId: string;
  /** 등록한 관리 계정 ID. (createdBy, idempotencyKey)가 멱등 범위다 */
  readonly createdBy: string;
  readonly idempotencyKey: string;
  /** 같은 키의 다른 본문을 가려내는 SHA-256(hex). 공개하지 않는다 */
  readonly requestHash: string;
  readonly kind: IncidentKind;
  readonly awareAtMs: number;
  readonly affectedCount?: number;
  readonly sensitiveOrUnique: boolean;
  readonly externalAccess: boolean;
  readonly summary: string;
  readonly outageStartedAtMs?: number;
  readonly outageEndedAtMs?: number;
  readonly decision?: IncidentDecision;
  readonly decisionReason?: string;
  readonly decidedBy?: string;
  readonly decidedAtMs?: number;
  /** 해당 판단의 멱등 범위(같은 키·같은 본문은 같은 200) */
  readonly decisionIdempotencyKey?: string;
  readonly decisionRequestHash?: string;
  readonly status: IncidentStatus;
  /** 종결의 멱등 범위(같은 키·같은 본문은 같은 200) */
  readonly closureIdempotencyKey?: string;
  readonly closureRequestHash?: string;
  readonly closedAtMs?: number;
  readonly duties: readonly IncidentDutyRecord[];
  readonly version: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface IncidentFilingRecord {
  readonly filingId: string;
  readonly incidentId: string;
  readonly duty: IncidentDuty;
  /** 그 의무의 기한(계기가 있어야 하는 의무는 null) */
  readonly dueAtMs?: number;
  readonly channel: string;
  readonly doneAtMs: number;
  readonly summary: string;
  readonly createdAtMs: number;
}

/** 요약·신고 경로·판단 사유의 글자 수 상한(요약·신고 경로는 0047 DB CHECK, 판단 사유는 openapi 본문과 같다) */
export const INCIDENT_SUMMARY_MAX = 2_000;
export const INCIDENT_CHANNEL_MAX = 200;
export const INCIDENT_REASON_MAX = 2_000;

/**
 * 종류별 의무와 기한. 기한이 없는 의무(추가 사실 신고·미유출 확인)는 계기가 생겼을 때만 기록한다.
 * 개인정보 72시간 신고는 1천 명 이상·민감정보나 고유식별정보·외부 불법 접근 가운데 하나일 때 생긴다(control-tower §9).
 */
export function dutiesOf(kind: IncidentKind, awareAtMs: number, o: { affectedCount?: number; sensitiveOrUnique: boolean; externalAccess: boolean }): IncidentDutyRecord[] {
  if (kind === 'INTRUSION') {
    return [
      { duty: 'KISA_REPORT_24H', dueAtMs: awareAtMs + DAY_MS },
      { duty: 'ADDITIONAL_24H', dueAtMs: null },
      { duty: 'USER_NOTICE', dueAtMs: awareAtMs },
      // 피해구제 조치 제출은 신고일부터 14일이다. 신고를 기록할 때 기한이 생긴다(afterFiling)
      { duty: 'RELIEF_14D', dueAtMs: null },
    ];
  }
  if (kind === 'PERSONAL_DATA') {
    const duties: IncidentDutyRecord[] = [{ duty: 'SUBJECT_NOTICE_72H', dueAtMs: awareAtMs + 72 * HOUR_MS }];
    if ((o.affectedCount ?? 0) >= 1_000 || o.sensitiveOrUnique || o.externalAccess) {
      duties.push({ duty: 'PIPC_REPORT_72H', dueAtMs: awareAtMs + 72 * HOUR_MS });
    }
    return duties;
  }
  return [
    { duty: 'POSSIBILITY_NOTICE_72H', dueAtMs: awareAtMs + 72 * HOUR_MS },
    { duty: 'NOT_LEAKED_NOTICE', dueAtMs: null },
  ];
}

/** 신고·통지 기록이 다른 의무의 기한을 만드는 경우. 침해사고 신고를 기록하면 피해구제 조치 제출 기한이 신고일 + 14일이 된다(control-tower §9, 시행령 §60의16). 바뀐 것이 없으면 undefined */
export function dutiesAfterFiling(duties: readonly IncidentDutyRecord[], filed: IncidentDuty, doneAtMs: number): readonly IncidentDutyRecord[] | undefined {
  if (filed !== 'KISA_REPORT_24H' || !duties.some((d) => d.duty === 'RELIEF_14D' && d.dueAtMs === null)) return undefined;
  return duties.map((d) => (d.duty === 'RELIEF_14D' ? { ...d, dueAtMs: doneAtMs + 14 * DAY_MS } : d));
}

/** 지표 이름표 값(docs/observability.md §5 '보안 사고 법정 기한 신호', 경보 규칙 ops-100-legal과 같은 값) */
export const INCIDENT_DUTY_SIGNALS: Readonly<Record<IncidentDuty, string>> = {
  KISA_REPORT_24H: 'breach_report',
  ADDITIONAL_24H: 'additional_facts_report',
  USER_NOTICE: 'user_notice',
  RELIEF_14D: 'relief_submission',
  SUBJECT_NOTICE_72H: 'personal_data_subject_notice',
  PIPC_REPORT_72H: 'leak_report',
  POSSIBILITY_NOTICE_72H: 'leak_possible_notice',
  NOT_LEAKED_NOTICE: 'not_leaked_notice',
};

export interface IncidentSignalSnapshot {
  readonly open: Readonly<Record<IncidentKind, number>>;
  /** 남은 의무마다 가장 이른 기한까지 남은 시간(ms). 기한이 지났으면 음수, 남은 의무가 없으면 없음 */
  readonly dueInMs: ReadonlyMap<IncidentDuty, number>;
  /** 기한까지 기록하지 못한 의무 수의 누적. 줄지 않는다: 늦게 기록하거나 뒤에 '해당 없음'으로 판단해도 넘긴 사실은 남는다 */
  readonly breached: Readonly<Record<IncidentDuty, number>>;
}

/** 법정 기한 지표 값(FR-063). 이용자 통지는 '지체 없이'라 숫자 기한이 없으므로 기한 넘김으로 세지 않는다 */
export function incidentSignalsOf(incidents: readonly IncidentRecord[], filings: readonly IncidentFilingRecord[], nowMs: number): IncidentSignalSnapshot {
  const open: Record<IncidentKind, number> = { INTRUSION: 0, PERSONAL_DATA: 0, PERSONAL_DATA_POSSIBLE: 0 };
  const breached = Object.fromEntries(INCIDENT_DUTIES.map((d) => [d, 0])) as Record<IncidentDuty, number>;
  const dueInMs = new Map<IncidentDuty, number>();
  for (const i of incidents) {
    const isOpen = i.status === 'OPEN';
    if (isOpen) open[i.kind] += 1;
    // '해당 없음'으로 판단한 뒤에는 의무가 없다. 판단 전에 넘긴 기한만 남는다
    const endedAtMs = i.decision === 'NOT_APPLICABLE' ? (i.decidedAtMs ?? nowMs) : nowMs;
    for (const d of i.duties) {
      if (d.dueAtMs === null) continue;
      const recordedAtMs = filings.filter((f) => f.incidentId === i.incidentId && f.duty === d.duty).reduce((min, f) => Math.min(min, f.createdAtMs), Number.POSITIVE_INFINITY);
      const waiting = isOpen && i.decision !== 'NOT_APPLICABLE' && recordedAtMs === Number.POSITIVE_INFINITY;
      if (waiting) dueInMs.set(d.duty, Math.min(dueInMs.get(d.duty) ?? Number.POSITIVE_INFINITY, d.dueAtMs - nowMs));
      if (d.duty !== 'USER_NOTICE' && Math.min(recordedAtMs, endedAtMs) > d.dueAtMs) breached[d.duty] += 1;
    }
  }
  return { open, dueInMs, breached };
}

/** 기한이 있는 의무만 종결 전에 기록을 요구한다. 기한 없는 의무는 계기가 있을 때만 남긴다 */
export function requiredDuties(duties: readonly IncidentDutyRecord[]): readonly IncidentDuty[] {
  return duties.filter((d) => d.dueAtMs !== null).map((d) => d.duty);
}

export function isIncidentFullView(role: string | undefined): boolean {
  return role === 'operator' || role === 'commander';
}

export function isIncidentReadRole(role: string | undefined): boolean {
  return isIncidentFullView(role) || role === 'viewer' || role === 'cs_agent' || role === 'cs_lead';
}

export function cleanIncidentText(raw: string): string {
  return cleanDataRequestText(raw);
}

/** 아직 하지 않은 의무 가운데 가장 가까운 기한. '해당 없음'으로 판단한 사고에는 할 의무가 없다 */
export function nextDueAtOf(incident: IncidentRecord, filings: readonly IncidentFilingRecord[]): number | null {
  if (incident.status === 'CLOSED' || incident.decision === 'NOT_APPLICABLE') return null;
  const done = new Set(filings.map((f) => f.duty));
  let best: number | null = null;
  for (const d of incident.duties) {
    if (d.dueAtMs === null || done.has(d.duty)) continue;
    if (best === null || d.dueAtMs < best) best = d.dueAtMs;
  }
  return best;
}

/** 신고·통지 기록이 없는 기한 있는 의무. 비어 있으면 종결할 수 있다 */
export function missingDuties(incident: IncidentRecord, filings: readonly IncidentFilingRecord[]): readonly IncidentDuty[] {
  const done = new Set(filings.map((f) => f.duty));
  return requiredDuties(incident.duties).filter((d) => !done.has(d));
}
