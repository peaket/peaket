// SCR-031 감사 로그·인시던트 리플레이 모델(F-03-7).
// 정본: docs/design/d5-screen-blueprint.md §7.4, docs/features/control-tower.md §7(감사 원본·체크포인트·공개 앵커),
// openapi CommandState·AuditCheckpoint·AuditCheckpointVerification. 감사 원장 행 조회 경로가 아직 없어
// 명령 원장(GET /v1/ops/commands)을 행의 원천으로 쓴다(계획 1-1, 남은 위험 1). 정본 값은 옮겨 적지 않고 자리만 가리킨다.

import { checkpointReasonText } from '@/entities/audit-entry';
import { stateLabel, typeLabel, type RawDryRun } from '@/entities/command';
import { kstDateTime } from '@/shared/lib/kst';
import type { CommandAuditRecord } from '@peaket/api-client/model';

export type AuditRole = 'viewer' | 'operator' | 'commander' | (string & {});
export type AuditLayout = 'phone' | 'tablet' | 'desktop';
/** 런북 CLI로 낸 기록은 명령 원장에서 가려낼 값이 없어 고르는 칸에 두지 않는다 */
export type AuditActorFilter = 'ALL' | 'HUMAN' | 'SYSTEM';

/** 공개 앵커 게시 지연 기준(d5 §7.4 '공개 앵커 지연', 6시간 [가정]). ops-svc CheckpointSignalMonitor의 publishLagMs와 같다 */
export const ANCHOR_LATE_MS = 6 * 60 * 60_000;

export interface RawAuditCommand {
  commandId?: unknown;
  type?: unknown;
  state?: unknown;
  reason?: unknown;
  eventId?: unknown;
  requestedBy?: { adminAccountId?: unknown; role?: unknown } | null;
  approvals?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  ackedAt?: unknown;
  executedAt?: unknown;
}

export interface AuditRow {
  commandId: string;
  at: string;
  atMs: number;
  /** 요청한 관리 계정. 시스템 자동 조치이거나 보관 기한이 지나 대응을 지웠으면 빈 글 */
  actorId: string;
  /** 시스템 자동 조치면 'SYSTEM' */
  actorRole: string;
  type: string;
  typeLabel: string;
  reason: string;
  approverIds: readonly string[];
  result: string;
  state: string;
  eventId?: string;
  createdAtMs?: number;
  ackedAtMs?: number;
  /** 마지막으로 바뀐 시각. 되돌림·자동 만료의 시각은 이것뿐이다 */
  updatedAtMs?: number;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const timeOf = (v: unknown): number | undefined => {
  const t = Date.parse(text(v));
  return Number.isFinite(t) ? t : undefined;
};

/** 명령 원장 한 행 → 감사 행(d5 §7.4 표의 칸) */
export function auditRowOf(raw: RawAuditCommand): AuditRow {
  const state = text(raw.state);
  const type = text(raw.type);
  const role = text(raw.requestedBy?.role);
  // 자동 조치의 요청 역할은 'system'이다. 사람이 낸 명령이 자동으로 만료된 것은 사람의 기록이다
  const isSystem = role === '' || role.toLowerCase() === 'system';
  const at = text(raw.ackedAt) || text(raw.executedAt) || text(raw.createdAt);
  const createdAtMs = timeOf(raw.createdAt);
  const ackedAtMs = timeOf(raw.ackedAt) ?? timeOf(raw.executedAt);
  const updatedAtMs = timeOf(raw.updatedAt) ?? timeOf(raw.executedAt);
  return {
    commandId: text(raw.commandId),
    at,
    atMs: timeOf(at) ?? 0,
    actorId: isSystem ? '' : text(raw.requestedBy?.adminAccountId),
    actorRole: isSystem ? 'SYSTEM' : role,
    type,
    typeLabel: typeLabel(type),
    reason: text(raw.reason),
    approverIds: Array.isArray(raw.approvals) ? raw.approvals.map(text) : [],
    result: stateLabel(state),
    state,
    ...(text(raw.eventId) ? { eventId: text(raw.eventId) } : {}),
    ...(createdAtMs !== undefined ? { createdAtMs } : {}),
    ...(ackedAtMs !== undefined ? { ackedAtMs } : {}),
    ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
  };
}

export function auditRowsOf(list: readonly RawAuditCommand[]): AuditRow[] {
  return list.map(auditRowOf);
}

export interface AuditFilter {
  fromMs?: number;
  actor?: AuditActorFilter;
  type?: string | 'ALL';
  query?: string;
}

export function filterAuditRows(rows: readonly AuditRow[], f: AuditFilter = {}): AuditRow[] {
  const q = (f.query ?? '').trim().toLowerCase();
  return rows.filter((r) => {
    if (f.fromMs !== undefined && r.atMs < f.fromMs) return false;
    if (f.actor === 'SYSTEM' && r.actorRole !== 'SYSTEM') return false;
    if (f.actor === 'HUMAN' && r.actorRole === 'SYSTEM') return false;
    if (f.type && f.type !== 'ALL' && r.type !== f.type) return false;
    return q === '' || `${r.commandId} ${r.reason} ${r.eventId ?? ''} ${r.typeLabel}`.toLowerCase().includes(q);
  });
}

export interface RawCheckpoint {
  checkpointId?: unknown;
  createdAt?: unknown;
  signature?: unknown;
  publishedAt?: unknown;
  no?: unknown;
  otsState?: unknown;
  reason?: unknown;
}

/** 체크포인트를 다시 셈한 결과. 아직 받지 못했거나 읽지 못했으면 unknown이다 */
export type ChainCheck = 'valid' | 'broken' | 'unknown';

export interface ChainView {
  kind: 'empty' | 'verified' | 'unverified' | 'pending' | 'late' | 'broken';
  lastNo: number | null;
  anchor: 'none' | 'pending' | 'late';
  message: string;
}

/** 밖에 게시하는 체크포인트. 명령 실행 앞뒤의 내부 체크포인트에는 번호가 없고 서명하지도 않는다 */
export const publicCheckpointsOf = (checkpoints: readonly RawCheckpoint[]): RawCheckpoint[] => checkpoints.filter((c) => typeof c.no === 'number');

/** 아직 게시하지 않은 가장 오래된 체크포인트가 만들어진 지 얼마나 됐는가(ops-svc와 같은 기준) */
function publishLagMs(checkpoints: readonly RawCheckpoint[], nowMs: number): number {
  const waiting = checkpoints.filter((c) => text(c.publishedAt) === '').flatMap((c) => timeOf(c.createdAt) ?? []);
  return waiting.length > 0 ? nowMs - Math.min(...waiting) : 0;
}

/**
 * 공개 체크포인트 목록(최신순)과 최근 것들을 다시 셈한 결과 → 체인 배지·공개 앵커 띠.
 * 셈한 것 가운데 하나라도 어긋나면 변조이고, 하나라도 결과를 받지 못했으면 '검증됨'이라고 적지 않는다
 */
export function chainViewOf(checkpoints: readonly RawCheckpoint[], checks: readonly ChainCheck[], nowMs: number): ChainView {
  const latest = checkpoints[0];
  if (!latest) return { kind: 'empty', lastNo: null, anchor: 'none', message: '공개 체크포인트가 아직 없습니다. 하루에 한 번 만들어집니다.' };
  const isLate = publishLagMs(checkpoints, nowMs) >= ANCHOR_LATE_MS;
  const isPublished = text(latest.signature) !== '' && text(latest.publishedAt) !== '';
  const isStampPending = text(latest.otsState) === 'PENDING';
  const lastNo = typeof latest.no === 'number' ? latest.no : null;
  const no = `#${lastNo ?? '—'}`;
  const base = { lastNo, anchor: isLate ? 'late' : isStampPending ? 'pending' : 'none' } as const;

  if (checks.includes('broken')) return { ...base, kind: 'broken', message: '감사 체인 검증에 실패했습니다. 보안 사고로 기록하고, 엔지니어를 바로 부르세요.' };
  if (isLate) {
    const published = checkpoints.find((c) => text(c.publishedAt) !== '');
    const last = published ? `마지막 공개 체크포인트 #${String(published.no)} · ${kstDateTime(text(published.publishedAt))} 게시. ` : '';
    return { ...base, kind: 'late', message: `공개 앵커 게시가 6시간 넘게 밀렸습니다. ${last}내부 5분 앵커와 1시간마다 하는 감사 체인 검증은 계속됩니다. SEV3로 알렸습니다.` };
  }
  if (checks.length === 0 || checks.includes('unknown')) return { ...base, kind: 'unverified', message: '최근 체크포인트의 검증 결과를 아직 받지 못했습니다. 새로 고침 해 주세요.' };
  if (!isPublished) return { ...base, kind: 'pending', message: `마지막 체크포인트 ${no}의 서명과 게시를 기다리고 있습니다. 내용 검증은 통과했습니다.` };
  if (isStampPending) {
    return {
      ...base,
      kind: 'verified',
      message: `마지막 체크포인트 ${no}의 공개 타임스탬프 증명이 비트코인 확정 전이라 대기 중입니다(보통 몇 시간). 그동안 이 체크포인트의 검증 묶음에는 대기 중인 증명이 들어갑니다.`,
    };
  }
  return { ...base, kind: 'verified', message: `마지막 공개 체크포인트 ${no}까지 확인했습니다.` };
}

/** 기록 종류의 이름(ops-svc가 명령마다 남기는 감사 기록) */
const RECORD_LABELS: Record<string, string> = {
  COMMAND_CREATED: '접수',
  COMMAND_AUTO_ACTION: '시스템 자동 조치',
  COMMAND_APPROVED: '승인',
  COMMAND_REJECTED: '반려',
  COMMAND_EXECUTION_STARTED: '실행 시작',
  COMMAND_ACKED: '적용 확인',
  COMMAND_SUCCEEDED: '실행 완료',
  COMMAND_EXECUTION_FAILED: '실행 실패',
  COMMAND_REVERT_REQUESTED: '되돌리기 요청',
  COMMAND_REVERT_APPROVED: '되돌리기 승인',
  COMMAND_REVERT_REJECTED: '되돌리기 반려',
  COMMAND_REVERT_EXPIRED: '되돌리기 승인 기한 지남',
  COMMAND_REVERT_STARTED: '되돌리기 시작',
  COMMAND_REVERTED: '되돌림',
  COMMAND_REVERT_FAILED: '되돌리기 실패',
  COMMAND_EXTENDED: '연장',
  COMMAND_EXTEND_ACKED: '연장 적용 확인',
  COMMAND_EXTEND_FAILED: '연장 실패',
  COMMAND_AUTO_EXPIRED: '자동 만료',
  COMMAND_DRY_RUN_COMPARED: '미리보기와 실제 비교',
  POST_REVIEW_OPENED: '사후 검토 시작',
};

/** 기록을 덮는 공개 체크포인트(openapi CommandAuditRecord.checkpoint) */
export interface RecordCheckpoint {
  checkpointId: string;
  no: number;
  fromSeq: number;
  toSeq: number;
  signed: boolean;
}

/** 명령이 감사 체인에 남긴 기록 한 줄(openapi CommandAuditRecord) */
export interface AuditRecordRef {
  seq: number;
  label: string;
  createdAt: string;
  checkpoint: RecordCheckpoint | null;
}

/** 번호를 모르는 줄은 버린다(다른 번호로 대신하지 않는다) */
function auditRecordsOf(raw: unknown): AuditRecordRef[] {
  if (!Array.isArray(raw)) return [];
  return (raw as (Partial<CommandAuditRecord> | null)[]).flatMap((r) => {
    if (!r || typeof r.seq !== 'number') return [];
    return [{ seq: r.seq, label: RECORD_LABELS[text(r.recordType)] ?? '그 밖의 기록', createdAt: text(r.createdAt), checkpoint: r.checkpoint ?? null }];
  });
}

/** 명령 상세에서 화면이 쓰는 칸. 값이 없으면 빈 글로 둔다 */
export interface AuditDetail {
  commandId: string;
  type: string;
  state: string;
  reason: string;
  eventId: string | null;
  requesterId: string;
  requesterRole: string;
  createdAt: string;
  ackedAt: string;
  approvals: readonly string[];
  /** 이 명령이 남긴 감사 기록(차례대로). 실리지 않으면 비었다 */
  auditRecords: readonly AuditRecordRef[];
  params: unknown;
  dryRun: RawDryRun | null;
  /** 받는 쪽이 적용했다고 알린 수. 전파 전이거나 전파하지 않는 명령이면 null */
  delivery: { acked: number; target: number } | null;
}

const objectOf = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

export function auditDetailOf(answer: unknown): AuditDetail {
  const raw = objectOf(answer);
  const requester = objectOf(raw.requestedBy);
  const { ackedCount, targetCount } = objectOf(raw.delivery);
  return {
    commandId: text(raw.commandId),
    type: text(raw.type),
    state: text(raw.state),
    reason: text(raw.reason),
    eventId: text(raw.eventId) || null,
    requesterId: text(requester.adminAccountId),
    requesterRole: text(requester.role),
    createdAt: text(raw.createdAt),
    ackedAt: text(raw.ackedAt),
    approvals: Array.isArray(raw.approvals) ? raw.approvals.map(text) : [],
    auditRecords: auditRecordsOf(raw.auditRecords),
    params: raw.params ?? null,
    dryRun: (raw.dryRun as RawDryRun | undefined) ?? null,
    delivery: typeof ackedCount === 'number' && typeof targetCount === 'number' ? { acked: ackedCount, target: targetCount } : null,
  };
}

/** 검증 묶음으로 낼 기록과, 그 기록을 덮는 서명된 체크포인트 */
export interface BundleTarget {
  record: AuditRecordRef;
  checkpoint: RecordCheckpoint;
}

/** 낼 수 있는 기록이거나, 낼 수 없는 까닭이다. 다른 기록으로 대신하지 않는다(ADR-0612) */
export type BundleChoice = { ok: true; target: BundleTarget } | { ok: false; reason: string };

const blocked = (reason: string): BundleChoice => ({ ok: false, reason });

/** 고른 명령의 상세와 그 안에서 고른 기록(seq) → 낼 묶음. detail이 null이면 고르지 않았거나 아직 받지 못했다 */
export function bundleChoiceOf(detail: AuditDetail | null, pickedSeq: number | null): BundleChoice {
  if (!detail) return blocked('표에서 명령을 고르세요');
  if (detail.auditRecords.length === 0) return blocked('이 명령의 감사 기록 번호를 받지 못해 검증 묶음을 낼 수 없습니다');
  const record = detail.auditRecords.find((r) => r.seq === pickedSeq);
  if (!record) return blocked('내보낼 감사 기록을 고르세요');
  const { checkpoint } = record;
  if (!checkpoint) return blocked('이 기록을 묶은 공개 체크포인트가 아직 없습니다. 다음 체크포인트가 만들어진 뒤 새로 고침 해 주세요');
  if (!checkpoint.signed) return blocked('이 기록을 묶은 체크포인트가 아직 서명되지 않았습니다. 서명된 뒤 새로 고침 해 주세요');
  return { ok: true, target: { record, checkpoint } };
}

export type ReplayKind = 'CHECKPOINT' | 'REQUEST' | 'DISPATCH' | 'ACK' | 'FAIL' | 'REVERT' | 'EXPIRE';

export interface ReplayEvent {
  atMs: number;
  kind: ReplayKind;
  label: string;
  detail?: string;
}

const KIND_ORDER: Record<ReplayKind, number> = { CHECKPOINT: 0, REQUEST: 1, DISPATCH: 2, ACK: 3, FAIL: 4, REVERT: 5, EXPIRE: 6 };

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

/** 명령 원장 행·체크포인트 → 시간축 사건. 체크포인트는 고른 기간(fromMs) 안의 것만 놓는다. 사건 시각이 없는 승인은 그리지 않는다 */
export function replayTimelineOf(rows: readonly AuditRow[], checkpoints: readonly RawCheckpoint[], fromMs = 0): ReplayEvent[] {
  const sealed = checkpoints.flatMap((cp): ReplayEvent[] => {
    const atMs = timeOf(cp.createdAt);
    if (atMs === undefined || atMs < fromMs) return [];
    return [{ atMs, kind: 'CHECKPOINT', label: `감사 체크포인트${typeof cp.no === 'number' ? ` #${cp.no}` : ''}`, detail: checkpointReasonText(text(cp.reason)) }];
  });
  return [...sealed, ...rows.flatMap(rowEvents)].sort((a, b) => a.atMs - b.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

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

/** 검증 묶음을 낼 수 없는 까닭. 낼 수 있으면 null */
export function exportBlockOf({ role, layout }: { role: AuditRole; layout: AuditLayout }): string | null {
  if (role !== 'commander') return '검증 묶음은 commander만 내보낼 수 있습니다';
  return layout === 'phone' ? '검증 묶음 내보내기는 태블릿이나 데스크톱에서 합니다' : null;
}
