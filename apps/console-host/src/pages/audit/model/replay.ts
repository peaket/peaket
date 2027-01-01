// SCR-031 인시던트 리플레이 모델: 경보 → 명령 → 회복을 한 시간축에 놓는다(docs/features/control-tower.md §7, d5 §7.4).
// 원천은 지난 경보(GET /v1/ops/alert-records), 명령 원장(GET /v1/ops/commands), 공개 체크포인트다. 사건 시각이 없는 승인은 그리지 않는다.
import { checkpointReasonText } from '@/entities/audit-entry';
import { kstExact } from '@/shared/lib/kst';
import type { OpsAlert } from '@peaket/api-client/model';
import type { AuditRow, RawCheckpoint } from './audit';

export type ReplayKind = 'CHECKPOINT' | 'ALERT' | 'REQUEST' | 'DISPATCH' | 'ACK' | 'FAIL' | 'REVERT' | 'EXPIRE' | 'RECOVER';

export interface ReplayEvent {
  atMs: number;
  kind: ReplayKind;
  label: string;
  detail?: string;
}

/** 걸려 있던 동안. 끝나지 않았으면 toMs가 null이다 */
interface Span {
  fromMs: number;
  toMs: number | null;
}

/** 경보가 한 번 걸려 있던 동안. 고른 기간보다 먼저 걸렸으면 fromMs는 기간의 시작이다 */
export interface AlertSpan extends Span {
  alertId: string;
  severity: OpsAlert['severity'];
  title: string;
  startedAtMs: number;
}

/** 걸어 둔 동안만 뜻이 있는 명령이 걸려 있던 동안 */
export interface HeldCommand extends Span {
  commandId: string;
  label: string;
}

export interface ReplayScene {
  events: readonly ReplayEvent[];
  alerts: readonly AlertSpan[];
  commands: readonly HeldCommand[];
  /** 시간축의 처음과 끝. 사건이 없으면 둘 다 0이다 */
  startMs: number;
  endMs: number;
}

/** 같은 시각이면 원인(경보)이 대응(명령)보다 먼저, 풀림이 마지막이다 */
const KIND_ORDER: Record<ReplayKind, number> = { CHECKPOINT: 0, ALERT: 1, REQUEST: 2, DISPATCH: 3, ACK: 4, FAIL: 5, REVERT: 6, EXPIRE: 7, RECOVER: 8 };

function rowEvents(r: AuditRow): ReplayEvent[] {
  if (r.atMs === 0) return [];
  const appliedAt = r.ackedAtMs ?? r.atMs;
  const endedAt = r.updatedAtMs ?? r.atMs;
  const request: ReplayEvent = { atMs: r.createdAtMs ?? r.atMs, kind: 'REQUEST', label: `${r.typeLabel} 접수`, detail: r.reason };
  const ack: ReplayEvent = { atMs: appliedAt, kind: 'ACK', label: `${r.typeLabel} 적용 확인` };
  switch (r.state) {
    case 'ACKED':
    case 'REVERT_PENDING':
      return [request, ack];
    case 'SUCCEEDED':
      return [request, { ...ack, label: `${r.typeLabel} 실행 완료` }];
    case 'REVERTED':
      return [request, ack, { atMs: endedAt, kind: 'REVERT', label: `${r.typeLabel} 되돌림` }];
    case 'AUTO_EXPIRED':
      return [request, ack, { atMs: endedAt, kind: 'EXPIRE', label: `${r.typeLabel} 자동 만료` }];
    case 'DISPATCHED':
      return [request, { atMs: endedAt, kind: 'DISPATCH', label: `${r.typeLabel} 전파 시작` }];
    case 'FAILED':
      return [request, { atMs: appliedAt, kind: 'FAIL', label: `${r.typeLabel} 전파 실패` }];
    default:
      return [request];
  }
}

function alertEvents({ severity, title, startedAtMs, fromMs, toMs }: AlertSpan): ReplayEvent[] {
  const wasFiring = startedAtMs < fromMs;
  const start: ReplayEvent = {
    atMs: fromMs,
    kind: 'ALERT',
    label: wasFiring ? `${severity} 이미 걸려 있던 경보` : `${severity} 경보 시작`,
    detail: wasFiring ? `${title} (${kstExact(new Date(startedAtMs).toISOString())}부터)` : title,
  };
  return toMs === null ? [start] : [start, { atMs: toMs, kind: 'RECOVER', label: `${severity} 경보 풀림`, detail: title }];
}

/** 지난 경보 → 걸려 있던 동안. 고른 기간(fromMs)보다 먼저 걸린 것은 기간의 시작부터 놓는다 */
export function alertSpansOf(alerts: readonly OpsAlert[], fromMs = 0): AlertSpan[] {
  return alerts.flatMap(({ alertId, severity, title, startsAt, endsAt }) => {
    const startedAtMs = Date.parse(startsAt);
    const toMs = endsAt === undefined ? null : Date.parse(endsAt);
    if (toMs !== null && toMs <= fromMs) return [];
    return [{ alertId, severity, title, startedAtMs, fromMs: Math.max(startedAtMs, fromMs), toMs }];
  });
}

/** 운영자가 목표를 정하면 자동 조절이 멈추는 시간(docs/features/control-tower.md §6의 2) */
const TARGET_HOLD_MS = 15 * 60_000;
/**
 * 걸어 둔 동안만 뜻이 있는 명령과, 뒤에 낸 같은 회차의 명령이 앞의 것을 덮는가. 나머지(판매 중지, 환불 등)는 한 번 하면 끝이다.
 * 운영 명령 화면의 '적용 중 명령'(pages/commands/model/applied-commands.ts)과 같은 표라 함께 고친다
 */
const REPLACED_BY_NEXT: Record<string, boolean> = {
  ADMISSION_TARGET: true,
  ADMISSION_PAUSE: true,
  KILL_SWITCH: false,
  BLOCK_ASN_IP: false,
  BOT_LEVEL: true,
  DEGRADED_MODE: false,
  LOBBY_BANNER: true,
  LOG_LEVEL: false,
  FEATURE_OFF: false,
  AUTOMATION_STOP: true,
};
const HELD_STATES = new Set(['ACKED', 'REVERT_PENDING', 'REVERTED', 'AUTO_EXPIRED']);

function ownEndOf(r: AuditRow, appliedAtMs: number): number | null {
  if (r.state === 'REVERTED' || r.state === 'AUTO_EXPIRED') return r.updatedAtMs ?? r.atMs;
  // 정상으로 확인돼 풀리면 AUTO_EXPIRED가 된다. 그 전에는 끝날 시각이 지나도 걸려 있다(ADR-0721)
  if (r.type === 'ADMISSION_PAUSE') return null;
  if (r.type === 'ADMISSION_TARGET') return appliedAtMs + TARGET_HOLD_MS;
  return r.expiresAtMs ?? null;
}

/** 명령 원장 행 → 명령이 걸려 있던 동안(시작한 차례) */
export function heldCommandsOf(rows: readonly AuditRow[]): HeldCommand[] {
  const held = rows
    .filter((r) => r.type in REPLACED_BY_NEXT && HELD_STATES.has(r.state) && r.atMs !== 0)
    .map((r) => ({ row: r, fromMs: r.ackedAtMs ?? r.atMs }))
    .sort((a, b) => a.fromMs - b.fromMs);
  return held.map(({ row, fromMs }, i) => {
    const next = REPLACED_BY_NEXT[row.type] ? held.slice(i + 1).find((o) => o.row.type === row.type && o.row.eventId === row.eventId) : undefined;
    const ends = [ownEndOf(row, fromMs), next?.fromMs ?? null].filter((ms) => ms !== null);
    return { commandId: row.commandId, label: row.typeLabel, fromMs, toMs: ends.length > 0 ? Math.min(...ends) : null };
  });
}

/** 명령 원장 행·체크포인트·경보 → 시간 순서의 사건. 체크포인트는 고른 기간(fromMs) 안의 것만 놓는다 */
export function replayTimelineOf(rows: readonly AuditRow[], checkpoints: readonly RawCheckpoint[], fromMs = 0, alerts: readonly AlertSpan[] = []): ReplayEvent[] {
  const sealed = checkpoints.flatMap((cp): ReplayEvent[] => {
    const atMs = typeof cp.createdAt === 'string' ? Date.parse(cp.createdAt) : Number.NaN;
    if (Number.isNaN(atMs) || atMs < fromMs) return [];
    const reason = typeof cp.reason === 'string' ? cp.reason : '';
    return [{ atMs, kind: 'CHECKPOINT', label: `감사 체크포인트${typeof cp.no === 'number' ? ` #${cp.no}` : ''}`, detail: checkpointReasonText(reason) }];
  });
  return [...sealed, ...alerts.flatMap(alertEvents), ...rows.flatMap(rowEvents)].sort((a, b) => a.atMs - b.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

export interface ReplaySource {
  /** 시간축에 점으로 놓을 명령(고른 거르기) */
  rows: readonly AuditRow[];
  /** 걸려 있던 명령을 셀 기록. 기간보다 먼저 걸려 그동안 이어진 명령도 들어야 한다 */
  heldRows: readonly AuditRow[];
  checkpoints: readonly RawCheckpoint[];
  alerts: readonly OpsAlert[];
  fromMs: number;
  /** 마지막으로 받은 시각. 아직 걸려 있는 경보의 막대는 여기까지 이어진다 */
  nowMs: number;
}

export function replaySceneOf({ rows, heldRows, checkpoints, alerts, fromMs, nowMs }: ReplaySource): ReplayScene {
  const spans = alertSpansOf(alerts, fromMs);
  const events = replayTimelineOf(rows, checkpoints, fromMs, spans);
  const lastMs = events.at(-1)?.atMs ?? 0;
  const isFiringNow = spans.some((a) => a.toMs === null);
  return { events, alerts: spans, commands: heldCommandsOf(heldRows), startMs: events[0]?.atMs ?? 0, endMs: isFiringNow ? Math.max(lastMs, nowMs) : lastMs };
}

/** 그 시각에 걸려 있던 것. 풀린 순간부터는 걸려 있지 않다 */
export const heldAt = <T extends Span>(spans: readonly T[], tMs: number): T[] => spans.filter(({ fromMs, toMs }) => fromMs <= tMs && (toMs === null || tMs < toMs));

export interface AlertLane {
  alertId: string;
  severity: OpsAlert['severity'];
  title: string;
  spans: readonly AlertSpan[];
}

/** 같은 경보가 여러 번 걸렸으면 한 줄에 놓는다. 처음 걸린 차례다 */
export function alertLanesOf(alerts: readonly AlertSpan[]): AlertLane[] {
  const byId = new Map<string, AlertSpan[]>();
  for (const a of alerts) byId.set(a.alertId, [...(byId.get(a.alertId) ?? []), a]);
  return [...byId.values()].map((spans) => {
    const { alertId, severity, title } = spans.at(-1)!;
    return { alertId, severity, title, spans };
  });
}

/** 재생 위치까지 지나간 사건의 수와 마지막으로 지나간 사건 */
export function replayAt(timeline: readonly ReplayEvent[], tMs: number): { index: number; atMs: number; done: number } {
  let done = 0;
  for (const e of timeline) if (e.atMs <= tMs) done += 1;
  return { index: done - 1, atMs: tMs, done };
}

/**
 * 감사 리플레이의 Space 재생·정지(d5 §3.3 단축키 표). 플레이어에 초점이 있을 때만이고(스위치와 상관없다),
 * 입력 칸·단추 같은 조작 요소에 초점이 있으면 그 요소의 기본 동작을 지킨다. IME 조합 중에는 받지 않는다.
 */
export function replayKeyToggles(e: { key: string; isComposing?: boolean; target?: { tagName?: string; isContentEditable?: boolean } | null }): boolean {
  if (e.isComposing) return false;
  const key = e.key === 'Spacebar' ? ' ' : e.key;
  if (key !== ' ') return false;
  const tag = (e.target?.tagName ?? '').toUpperCase();
  if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'SUMMARY'].includes(tag) || e.target?.isContentEditable) return false;
  return true;
}
