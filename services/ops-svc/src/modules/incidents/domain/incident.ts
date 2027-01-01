// 인시던트 선언의 순수 규칙(POL-022, docs/features/control-tower.md §7, C-T34, ADR-0704).
// 선언할 일은 저장하지 않는다. 선언 기준에 든 명령(입장 일시정지·판매 일시정지·비상 운영)을 실행했는데 선언하지 않은 것이 할 일이다.
export const INCIDENT_COMMAND_TYPES = ['ADMISSION_PAUSE', 'KILL_SWITCH', 'DEGRADED_MODE'] as const;
export type IncidentCommandType = (typeof INCIDENT_COMMAND_TYPES)[number];

/** 시간순 기록에 남기는 명령 사건. 모의 실행·보냄·사후 검토는 명령의 효과를 되짚는 데 쓸모가 없어 뺀다 */
export const TIMELINE_STAGES: readonly string[] = ['CREATED', 'APPROVED', 'REJECTED', 'ACKED', 'SUCCEEDED', 'FAILED', 'EXTENDED', 'REVERT_REQUESTED', 'REVERTED', 'AUTO_EXPIRED', 'RELEASE_HELD'];

export type DetectionPath = 'ALERT' | 'HUMAN' | 'EXTERNAL';

/** 선언 기준에 든, 실행한 명령 */
export interface TriggerCommand {
  readonly commandId: string;
  readonly type: IncidentCommandType;
  readonly eventId: string | null;
  readonly requestedAtMs: number;
}

export interface Incident {
  readonly incidentId: string;
  readonly eventId: string | null;
  readonly commandId?: string;
  readonly commandType?: string;
  readonly summary: string;
  readonly detectionPath: DetectionPath;
  readonly occurredAtMs: number;
  /** 사람이 이상을 안 때 */
  readonly noticedAtMs: number;
  readonly firstAlertAtMs?: number;
  readonly declaredBy: string;
  readonly declaredAtMs: number;
}

export const SUMMARY_MAX = 500;
/** 사람이 안 때보다 이만큼 앞의 경보까지 그 일의 경보로 본다 [가정] */
export const ALERT_LOOKBACK_MS = 60 * 60_000;
/** 목록에 보이는 기간 30일 [가정] */
export const INCIDENT_LIST_MS = 30 * 24 * 60 * 60_000;

/** 줄바꿈까지 지운 한 줄. 비었거나 길면 undefined */
export function summaryOf(raw: string): string | undefined {
  const clean = raw.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  return clean.length > 0 && clean.length <= SUMMARY_MAX ? clean : undefined;
}

/** 밖에서 먼저 알렸으면 외부, 첫 경보가 사람이 안 때와 같거나 앞이면 경보, 아니면 사람이다 */
export function detectionPathOf(i: { readonly noticedAtMs: number; readonly firstAlertAtMs?: number; readonly isReportedFromOutside: boolean }): DetectionPath {
  if (i.isReportedFromOutside) return 'EXTERNAL';
  return i.firstAlertAtMs !== undefined && i.firstAlertAtMs <= i.noticedAtMs ? 'ALERT' : 'HUMAN';
}

/** openapi OpsIncident와 같은 모양 */
export interface IncidentView {
  incidentId?: string;
  status: 'TODO' | 'DECLARED';
  origin: 'COMMAND' | 'MANUAL';
  eventId: string | null;
  commandId?: string;
  commandType?: string;
  occurredAt: string;
  noticedAt?: string;
  firstAlertAt?: string;
  detectionPath?: DetectionPath;
  summary?: string;
  declaredAt?: string;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export const todoViewOf = (c: TriggerCommand): IncidentView => ({ status: 'TODO', origin: 'COMMAND', eventId: c.eventId, commandId: c.commandId, commandType: c.type, occurredAt: iso(c.requestedAtMs) });

export const incidentViewOf = (i: Incident): IncidentView => ({
  incidentId: i.incidentId,
  status: 'DECLARED',
  origin: i.commandId === undefined ? 'MANUAL' : 'COMMAND',
  eventId: i.eventId,
  ...(i.commandId !== undefined ? { commandId: i.commandId } : {}),
  ...(i.commandType !== undefined ? { commandType: i.commandType } : {}),
  occurredAt: iso(i.occurredAtMs),
  noticedAt: iso(i.noticedAtMs),
  ...(i.firstAlertAtMs !== undefined ? { firstAlertAt: iso(i.firstAlertAtMs) } : {}),
  detectionPath: i.detectionPath,
  summary: i.summary,
  declaredAt: iso(i.declaredAtMs),
});
