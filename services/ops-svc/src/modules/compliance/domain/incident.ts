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

/** 의무 하나의 기한. dueAtMs가 null이면 계기(추가 사실·미유출 확인)가 있어야 하는 의무다 */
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
      { duty: 'RELIEF_14D', dueAtMs: awareAtMs + 14 * DAY_MS },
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

/** 아직 하지 않은 의무 가운데 가장 가까운 기한 */
export function nextDueAtOf(incident: IncidentRecord, filings: readonly IncidentFilingRecord[]): number | null {
  if (incident.status === 'CLOSED') return null;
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
