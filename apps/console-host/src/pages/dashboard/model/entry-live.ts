// GAT-360 관제 입장 탭의 실제 값 해석(F-05-8). 서버가 준 계약 칸만 옮기고 모르는 칸은 버린다.
// - 입장 일정: ops-svc GET /v1/ops/events/{eventId}/readiness의 stage·schedule.
// - 스캐너 신선도: GET /v1/ops/alerts의 sourceKind `scanner-freshness:<deviceId>`(SEV2, ticket-svc O-T20).
// - 중복 입장 급증: 같은 목록의 sourceKind `duplicate-surge:<eventId>`(SEV3).
// 경보 목록 REST(openapi OpsAlert)는 detail을 싣지 않는다. 기기 이름·구역·동기화 경과·건수는 계약에 없으므로
// 화면은 그 칸을 '원천 없음'으로 두고, 응답에 있는 status·severity·title·startsAt만 쓴다.
// 값이 없거나 늦으면 화면이 '세지 못함'/'늦음'과 까닭을 보인다.
export interface EntrySchedule {
  stage: string | null;
  entryOpensAt: string | null;
  entryClosedAt: string | null;
  unavailable?: string;
}

export type EntryStage = 'before' | 'open' | 'closed' | 'unknown';

export interface EntryAlert {
  kind: 'SCANNER_STALE' | 'DUPLICATE_SURGE';
  alertId: string;
  severity: string;
  title: string;
  startsAt: string | null;
  sourceKind: string | null;
}

/** 원천 하나를 읽은 결과(서버 값 캐시의 질의에서 이 화면이 보는 칸). 다시 읽다 실패하면 앞서 받은 data와 error가 함께 있다 */
export interface EntrySourceRead {
  data: unknown;
  error: unknown;
  /** data를 받은 시각(ms). 받은 적이 없으면 0 */
  dataUpdatedAt: number;
}

/** 두 원천에서 읽은 값. 어느 한쪽이라도 요청이 실패하면 그 까닭을 같은 자리에 남긴다 */
export interface EntryLiveSnapshot {
  schedule: EntrySchedule | null;
  scheduleError: string | null;
  alerts: EntryAlert[] | null;
  alertsError: string | null;
  /** 값을 읽은 시각(ms, 두 원천 가운데 오래된 쪽). 화면의 '마지막 갱신'과 '오래된 값' 판정에 쓴다 */
  updatedAt: number;
}

/** 이 시간을 넘으면 화면이 '오래된 값'으로 표시한다(자동 갱신 30초의 두 배) */
export const ENTRY_LIVE_STALE_MS = 60_000;

const STAGES = new Set(['t30', 't0', 'live', 'after', 'entry', 'none']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isoOf = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** readiness 응답 → 입장 일정. 값이 없으면 unavailable에 그 까닭을 남긴다(화면은 '세지 못함') */
export function entryScheduleOf(raw: unknown): EntrySchedule {
  if (!isRecord(raw)) return { stage: null, entryOpensAt: null, entryClosedAt: null, unavailable: '회차 단계를 읽지 못했습니다' };
  const schedule = isRecord(raw.schedule) ? raw.schedule : undefined;
  const entryOpensAt = schedule ? isoOf(schedule.entryOpensAt) : null;
  const entryClosedAt = schedule ? isoOf(schedule.entryClosedAt) : null;
  const stageText = textOf(raw.stage);
  const stage = stageText !== null && STAGES.has(stageText) ? stageText : null;
  if (stage === null) {
    return { stage, entryOpensAt, entryClosedAt, unavailable: stageText ? '회차 단계 값이 계약에 없습니다' : '회차 단계를 읽지 못했습니다' };
  }
  if (!schedule) return { stage, entryOpensAt, entryClosedAt, unavailable: '입장 일정을 읽지 못했습니다' };
  if (!entryOpensAt) return { stage, entryOpensAt, entryClosedAt, unavailable: '입장 시작 시각을 읽지 못했습니다' };
  return { stage, entryOpensAt, entryClosedAt };
}

/** 입장 창 안인가. 시작과 같으면 열림, 마감과 같으면 닫힘(경계 포함). 시각이 없으면 서버 단계로 대신 가른다 */
export function entryStageOf(s: EntrySchedule, nowMs: number): EntryStage {
  if (s.entryOpensAt) {
    const opens = Date.parse(s.entryOpensAt);
    if (Number.isFinite(opens)) {
      if (nowMs < opens) return 'before';
      if (s.entryClosedAt) {
        const closed = Date.parse(s.entryClosedAt);
        if (Number.isFinite(closed) && nowMs >= closed) return 'closed';
      }
      return 'open';
    }
  }
  if (s.entryClosedAt) {
    const closed = Date.parse(s.entryClosedAt);
    if (Number.isFinite(closed) && nowMs >= closed) return 'closed';
  }
  if (s.stage === 'entry') return 'open';
  if (s.stage === 't30' || s.stage === 't0' || s.stage === 'live' || s.stage === 'after') return 'before';
  return 'unknown';
}

/**
 * 경보 목록 응답 → 입장 탭이 보는 두 종류만. 걸린(status firing) 경보만 남기고 풀린 경보는 뺀다.
 * 응답 모양이 계약과 다르면 null(화면은 '세지 못함')이다. detail은 계약에 없으므로 읽지 않는다.
 */
export function entryAlertsOf(raw: unknown): EntryAlert[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  const out: EntryAlert[] = [];
  for (const item of raw.items) {
    if (!isRecord(item) || item.status !== 'firing') continue;
    const sourceKind = textOf(item.sourceKind);
    let kind: EntryAlert['kind'] | null = null;
    if (sourceKind?.startsWith('scanner-freshness:')) kind = 'SCANNER_STALE';
    else if (sourceKind?.startsWith('duplicate-surge:')) kind = 'DUPLICATE_SURGE';
    if (kind === null) continue;
    out.push({
      kind,
      alertId: textOf(item.alertId) ?? '',
      severity: textOf(item.severity) ?? '',
      title: textOf(item.title) ?? '',
      startsAt: isoOf(item.startsAt),
      sourceKind,
    });
  }
  return out;
}

/** 원천 요청 실패(5xx·네트워크·403)를 사람이 읽는 문장으로. type은 api-client가 주소의 끝 경로로 준다 */
export function entrySourceErrorText(what: string, e: unknown): string {
  const p = (typeof e === 'object' && e !== null ? e : null) as { status?: unknown; type?: unknown } | null;
  const status = typeof p?.status === 'number' ? p.status : null;
  if (p?.type === 'readiness-source-unavailable') return `${what} 원천(core-svc 판매 설정)을 읽지 못했습니다(HTTP 503)`;
  if (status !== null && status >= 500) return `${what} 원천이 서버 오류(HTTP ${status})로 응답했습니다`;
  if (status === 403) return `${what}을 볼 권한이 없습니다(HTTP 403)`;
  if (status !== null) return `${what} 요청이 거부되었습니다(HTTP ${status})`;
  return `${what} 원천에 닿지 못했습니다(네트워크 오류)`;
}

/** 두 원천의 결과를 한 화면 값으로. 한쪽이 실패해도 다른 쪽 값은 살리고, 다시 읽지 못한 쪽은 앞서 받은 값을 그대로 둔다 */
export function entrySnapshotOf(readiness: EntrySourceRead, alerts: EntrySourceRead): EntryLiveSnapshot {
  const alertsValue = alerts.data === undefined ? null : entryAlertsOf(alerts.data);
  const isAlertsShapeWrong = alerts.data !== undefined && alertsValue === null;
  const readAt = [readiness, alerts].filter(({ data }) => data !== undefined).map(({ dataUpdatedAt }) => dataUpdatedAt);
  return {
    schedule: readiness.data === undefined ? null : entryScheduleOf(readiness.data),
    scheduleError: readiness.error ? entrySourceErrorText('회차 단계', readiness.error) : null,
    alerts: alertsValue,
    alertsError: alerts.error ? entrySourceErrorText('입장 경보', alerts.error) : isAlertsShapeWrong ? '입장 경보 목록의 모양을 읽지 못했습니다' : null,
    updatedAt: readAt.length > 0 ? Math.min(...readAt) : 0,
  };
}

/** 다시 읽지 못해 앞서 받은 값을 보이는 중인가 */
export const isEntryLiveHeld = (...reads: readonly EntrySourceRead[]): boolean => reads.some(({ data, error }) => data !== undefined && Boolean(error));

/** 일정이나 경보 중 하나라도 실제로 읽었는가. 빈 경보 목록([])도 읽은 값이다 */
export function entryLiveHasAny(s: EntryLiveSnapshot | null): boolean {
  if (s === null) return false;
  const scheduleUsable = s.schedule !== null && (s.schedule.stage !== null || s.schedule.entryOpensAt !== null || s.schedule.entryClosedAt !== null);
  return scheduleUsable || s.alerts !== null;
}

/** 두 원천이 모두 쓸 값이 없을 때 보일 한 줄 */
export function entryLiveFailureText(s: EntryLiveSnapshot): string {
  const parts = [
    s.scheduleError,
    s.schedule !== null && s.schedule.stage === null && s.schedule.entryOpensAt === null && s.schedule.entryClosedAt === null
      ? (s.schedule.unavailable ?? '회차 단계를 읽지 못했습니다')
      : null,
    s.alertsError,
  ].filter((x): x is string => typeof x === 'string' && x.length > 0);
  return parts.length > 0 ? parts.join(' · ') : '입장 값을 읽지 못했습니다';
}

/** 지난 시간 글. 값이 없거나 음수면 '세지 못함' */
export function ageText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '세지 못함';
  if (ms < 1_000) return '방금';
  const seconds = Math.floor(ms / 1_000);
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 ${seconds % 60}초 전`;
  const hours = Math.floor(minutes / 60);
  return `${hours}시간 ${minutes % 60}분 전`;
}

/** 경보 시작 시각에서 지금까지. 시각이 없으면 '시각을 읽지 못함' */
export function elapsedText(iso: string | null, nowMs: number): string {
  if (!iso) return '시각을 읽지 못함';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '시각을 읽지 못함';
  return ageText(nowMs - at);
}

/** 마지막으로 읽은 값이 기준(60초)보다 오래되었는가 */
export const isEntryLiveStale = (updatedAt: number, nowMs: number): boolean => nowMs - updatedAt > ENTRY_LIVE_STALE_MS;
