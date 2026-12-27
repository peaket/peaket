// SCR-031 감사 로그·인시던트 리플레이 모델(F-03-7).
// 정본: docs/design/d5-screen-blueprint.md §7.4, docs/features/control-tower.md §7(감사 원본·체크포인트·공개 앵커),
// openapi CommandState·AuditCheckpoint·AuditCheckpointVerification. 감사 원장 행 조회 경로가 아직 없어
// 명령 원장(GET /v1/ops/commands)을 행의 원천으로 쓴다(계획 1-1, 남은 위험 1). 정본 값은 옮겨 적지 않고 자리만 가리킨다.

import type { CommandAuditRecord } from '@peaket/api-client/model';

export type AuditRole = 'viewer' | 'operator' | 'commander' | (string & {});
export type AuditLayout = 'phone' | 'tablet' | 'desktop';
export type AuditActorFilter = 'ALL' | 'HUMAN' | 'SYSTEM' | 'RUNBOOK';

/** 공개 앵커 게시 지연 기준(d5 §7.4 '공개 앵커 지연', 6시간 [가정]) */
export const ANCHOR_LATE_MS = 6 * 60 * 60_000;

export type CommandTypeLabel = string;

const TYPE_LABELS: Record<string, string> = {
  ADMISSION_TARGET: '동시 입장 목표',
  ADMISSION_PAUSE: '입장 일시정지',
  KILL_SWITCH: '판매 일시정지',
  BLOCK_ASN_IP: 'ASN·IP 대역 차단',
  BOT_LEVEL: '봇 판정 강도',
  DEGRADED_MODE: 'Degraded Mode',
  LOBBY_BANNER: '대기실 공지',
  LOG_LEVEL: '로그 레벨',
  FEATURE_OFF: '비핵심 기능 끄기',
  TAKEDOWN: '게시물 노출 차단',
  AUTOMATION_STOP: '자동화 정지',
  PG_ASSIGN: '결제사 지정',
  EVENT_CANCEL: '회차 취소',
  EVENT_REFUND_PAUSE: '일괄 환불 멈춤',
  EVENT_REFUND_RESUME: '일괄 환불 재개',
  SCALE_CHANGE: '회차 규모 올리기',
  SALE_STOP: '판매 중지',
  SALE_RESUME: '판매 재개',
};

const STATE_LABELS: Record<string, string> = {
  DRAFTED: '작성',
  DRY_RUN: '모의',
  PENDING_APPROVAL: '승인 대기',
  APPROVED: '승인됨',
  REJECTED: '반려',
  DISPATCHED: '전파 중',
  ACKED: '적용 확인',
  SUCCEEDED: '완료',
  FAILED: '실패',
  REVERT_PENDING: '재개 승인 대기',
  REVERTED: '되돌림',
  AUTO_EXPIRED: '자동 만료',
};

export interface RawAuditCommand {
  commandId?: unknown;
  type?: unknown;
  state?: unknown;
  reason?: unknown;
  eventId?: unknown;
  requestedBy?: { adminAccountId?: unknown; displayName?: unknown; role?: unknown } | null;
  approvals?: unknown;
  dryRun?: {
    approvalMode?: unknown;
    reauthRequired?: unknown;
    counted?: unknown;
    predicted?: unknown;
    unavailable?: unknown;
  } | null;
  createdAt?: unknown;
  ackedAt?: unknown;
  executedAt?: unknown;
  lastError?: unknown;
}

export interface AuditRow {
  commandId: string;
  at: string;
  atMs: number;
  actor: string;
  actorRole: string;
  type: string;
  typeLabel: string;
  reason: string;
  approver: string;
  /** `known`은 목록 응답에 dryRun이 실렸는지다. 목록 계약은 dryRun을 빼므로 모르는 값을 0으로 그리지 않는다 */
  dryRun: { known: boolean; approval: 'none' | 'one' | 'two' | 'unknown'; reauth: boolean; counted: number; predicted: number; unavailable: number };
  result: string;
  state: string;
  eventId?: string;
  createdAtMs?: number;
  ackedAtMs?: number;
  executedAtMs?: number;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** 명령 원장 한 행 → 감사 행(d5 §7.4 표의 칸). 값이 없으면 '—'로 두고 0으로 만들지 않는다 */
export function auditRowOf(raw: RawAuditCommand): AuditRow {
  const state = text(raw.state);
  const requestedBy = raw.requestedBy ?? undefined;
  const system = state === 'AUTO_EXPIRED';
  const runbook = !system && text(requestedBy?.role) === 'RUNBOOK';
  const actor = system ? '시스템' : runbook ? text(requestedBy?.displayName) || '런북 CLI' : text(requestedBy?.displayName) || text(requestedBy?.role) || '—';
  const actorRole = system ? 'SYSTEM' : runbook ? 'RUNBOOK' : text(requestedBy?.role) || '—';
  const rawApprovals = Array.isArray(raw.approvals) ? raw.approvals : [];
  const approver = rawApprovals.length > 0 ? rawApprovals.map((x) => text(x) || '—').join(', ') : '—';
  const mode = text(raw.dryRun?.approvalMode);
  const approval = mode === 'NONE' ? 'none' : mode === 'ONE' ? 'one' : mode === 'TWO' ? 'two' : 'unknown';
  const at = text(raw.ackedAt) || text(raw.executedAt) || text(raw.createdAt);
  const atMs = Number.isFinite(Date.parse(at)) ? Date.parse(at) : 0;
  const ackedAt = text(raw.ackedAt);
  const executedAt = text(raw.executedAt);
  const createdAt = text(raw.createdAt);
  const type = text(raw.type);
  return {
    commandId: text(raw.commandId),
    at,
    atMs,
    actor,
    actorRole,
    type,
    typeLabel: TYPE_LABELS[type] ?? (type || '—'),
    reason: text(raw.reason),
    approver,
    dryRun: {
      known: raw.dryRun !== undefined && raw.dryRun !== null,
      approval,
      reauth: raw.dryRun?.reauthRequired === true,
      counted: count(raw.dryRun?.counted),
      predicted: count(raw.dryRun?.predicted),
      unavailable: count(raw.dryRun?.unavailable),
    },
    result: STATE_LABELS[state] ?? (state || '—'),
    state,
    ...(text(raw.eventId) ? { eventId: text(raw.eventId) } : {}),
    ...(Number.isFinite(Date.parse(createdAt)) ? { createdAtMs: Date.parse(createdAt) } : {}),
    ...(Number.isFinite(Date.parse(ackedAt)) ? { ackedAtMs: Date.parse(ackedAt) } : {}),
    ...(Number.isFinite(Date.parse(executedAt)) ? { executedAtMs: Date.parse(executedAt) } : {}),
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
    if (f.actor === 'RUNBOOK' && r.actorRole !== 'RUNBOOK') return false;
    if (f.actor === 'HUMAN' && (r.actorRole === 'SYSTEM' || r.actorRole === 'RUNBOOK')) return false;
    if (f.type && f.type !== 'ALL' && r.type !== f.type) return false;
    if (q !== '') {
      const hay = `${r.commandId} ${r.reason} ${r.eventId ?? ''} ${r.typeLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface RawCheckpoint {
  checkpointId?: unknown;
  fromSeq?: unknown;
  toSeq?: unknown;
  createdAt?: unknown;
  signature?: unknown;
  publishedAt?: unknown;
  no?: unknown;
  otsState?: unknown;
  kind?: unknown;
  reason?: unknown;
}

export interface ChainView {
  kind: 'empty' | 'verified' | 'pending' | 'late' | 'broken';
  lastNo: number | null;
  lastPublishedAt: string | null;
  anchor: 'none' | 'pending' | 'late';
  message: string;
}

const CHAIN_MESSAGES: Record<ChainView['kind'], string> = {
  empty: '감사 체크포인트가 아직 없습니다',
  verified: '감사 체인 검증됨',
  pending: '마지막 체크포인트가 아직 서명·게시되지 않았습니다',
  late: '공개 앵커 게시가 6시간 넘게 밀렸습니다',
  broken: '감사 체인 검증에 실패했습니다. 보안 사고로 기록합니다',
};

/** 체크포인트 목록(최신순)과 검증 결과 → 체인 배지·공개 앵커 띠 */
export function chainViewOf(
  checkpoints: readonly RawCheckpoint[],
  verifications: Readonly<Record<string, { valid?: unknown } | undefined>>,
  nowMs: number,
): ChainView {
  const latest = checkpoints[0];
  if (!latest) return { kind: 'empty', lastNo: null, lastPublishedAt: null, anchor: 'none', message: CHAIN_MESSAGES.empty };
  const id = text(latest.checkpointId);
  const publishedAt = text(latest.publishedAt);
  const createdAt = text(latest.createdAt);
  const no = typeof latest.no === 'number' ? latest.no : null;
  const v = id ? verifications[id] : undefined;
  const publishedAgeMs = publishedAt ? nowMs - Date.parse(publishedAt) : createdAt ? nowMs - Date.parse(createdAt) : 0;

  const anchor: ChainView['anchor'] =
    text(latest.signature) !== '' && (!publishedAt ? publishedAgeMs > ANCHOR_LATE_MS : false)
      ? 'late'
      : publishedAt && publishedAgeMs > ANCHOR_LATE_MS
        ? 'late'
        : text(latest.otsState) === 'PENDING'
          ? 'pending'
          : 'none';

  let kind: ChainView['kind'];
  if (v && v.valid === false) kind = 'broken';
  else if (text(latest.signature) === '' || publishedAt === '') kind = 'pending';
  else if (publishedAgeMs > ANCHOR_LATE_MS) kind = 'late';
  else kind = 'verified';

  const message =
    kind === 'broken'
      ? CHAIN_MESSAGES.broken
      : anchor === 'late'
        ? `${CHAIN_MESSAGES.late}. 내부 5분 앵커와 1시간마다 하는 감사 체인 검증은 계속됩니다. SEV3로 알렸습니다.`
        : anchor === 'pending'
          ? '마지막 체크포인트의 공개 타임스탬프 증명이 비트코인 확정 전이라 대기 중입니다(보통 몇 시간). 그동안 검증 묶음에는 대기 중인 증명이 들어갑니다.'
          : CHAIN_MESSAGES[kind];
  return { kind, lastNo: no, lastPublishedAt: publishedAt || null, anchor, message };
}

/** 기록 종류의 이름. 여기 없는 종류는 서버가 준 이름 그대로 보인다 */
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
  COMMAND_DRY_RUN_COMPARED: 'dry-run 비교',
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
    const recordType = text(r.recordType);
    return [{ seq: r.seq, label: RECORD_LABELS[recordType] ?? recordType, createdAt: text(r.createdAt), checkpoint: r.checkpoint ?? null }];
  });
}

/** 명령 상세에서 화면이 쓰는 칸. 값이 없으면 빈 글로 둔다 */
export interface AuditDetail {
  commandId: string;
  type: string;
  state: string;
  reason: string;
  createdAt: string;
  ackedAt: string;
  approvals: readonly unknown[];
  /** 이 명령이 남긴 감사 기록(차례대로). 실리지 않으면 비었다 */
  auditRecords: readonly AuditRecordRef[];
  params: unknown;
  dryRun: unknown;
  delivery: unknown;
}

export function auditDetailOf(answer: unknown): AuditDetail {
  const raw = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  return {
    commandId: text(raw.commandId),
    type: text(raw.type),
    state: text(raw.state),
    reason: text(raw.reason),
    createdAt: text(raw.createdAt),
    ackedAt: text(raw.ackedAt),
    approvals: Array.isArray(raw.approvals) ? raw.approvals : [],
    auditRecords: auditRecordsOf(raw.auditRecords),
    params: raw.params ?? null,
    dryRun: raw.dryRun ?? null,
    delivery: raw.delivery ?? null,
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
  if (!detail) return blocked('왼쪽에서 기록을 고르세요');
  if (detail.auditRecords.length === 0) return blocked('이 명령의 감사 기록 번호를 받지 못해 검증 묶음을 낼 수 없습니다');
  const record = detail.auditRecords.find((r) => r.seq === pickedSeq);
  if (!record) return blocked('내보낼 감사 기록을 고르세요');
  const { checkpoint } = record;
  if (!checkpoint) return blocked('이 기록을 묶은 공개 체크포인트가 아직 없습니다. 다음 체크포인트가 만들어진 뒤 새로 고침 해 주세요');
  if (!checkpoint.signed) return blocked('이 기록을 묶은 체크포인트가 아직 서명되지 않았습니다. 서명된 뒤 새로 고침 해 주세요');
  return { ok: true, target: { record, checkpoint } };
}

export type ReplayKind = 'CHECKPOINT' | 'REQUEST' | 'APPROVAL' | 'DISPATCH' | 'ACK' | 'REVERT' | 'EXPIRE';

export interface ReplayEvent {
  atMs: number;
  kind: ReplayKind;
  label: string;
  detail?: string;
}

const KIND_ORDER: Record<ReplayKind, number> = { CHECKPOINT: 0, REQUEST: 1, APPROVAL: 2, DISPATCH: 3, ACK: 4, REVERT: 5, EXPIRE: 6 };

/** 명령 원장 행·체크포인트 → 시간축 사건. 사건 시각이 없는 승인은 그리지 않는다(0으로 만들지 않는다) */
export function replayTimelineOf(rows: readonly AuditRow[], checkpoints: readonly RawCheckpoint[]): ReplayEvent[] {
  const out: ReplayEvent[] = [];
  for (const cp of checkpoints) {
    const at = text(cp.createdAt);
    const atMs = Date.parse(at);
    if (!Number.isFinite(atMs)) continue;
    const no = typeof cp.no === 'number' ? `#${cp.no}` : '';
    out.push({ atMs, kind: 'CHECKPOINT', label: `체크포인트 ${no}`.trim(), ...(text(cp.reason) ? { detail: text(cp.reason) } : {}) });
  }
  for (const r of rows) {
    if (r.atMs > 0) out.push({ atMs: r.createdAtMs ?? r.atMs, kind: 'REQUEST', label: `${r.typeLabel} 접수`, detail: r.reason });
    if (r.state === 'ACKED' || r.state === 'REVERTED' || r.state === 'SUCCEEDED') {
      out.push({ atMs: r.ackedAtMs ?? r.executedAtMs ?? r.atMs, kind: 'ACK', label: '받는 쪽 적용 확인' });
    }
    if (r.state === 'REVERTED') out.push({ atMs: r.executedAtMs ?? r.atMs, kind: 'REVERT', label: '되돌림' });
    if (r.state === 'AUTO_EXPIRED') out.push({ atMs: r.executedAtMs ?? r.atMs, kind: 'EXPIRE', label: '자동 만료' });
    if (r.state === 'DISPATCHED') out.push({ atMs: r.executedAtMs ?? r.atMs, kind: 'DISPATCH', label: '받는 쪽으로 전파' });
  }
  return out.sort((a, b) => a.atMs - b.atMs || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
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

export interface ExportAvailability {
  bundle: boolean;
  raw: boolean;
  reason?: string;
}

export function exportAvailability(o: { role: AuditRole; layout: AuditLayout }): ExportAvailability {
  if (o.layout === 'phone') return { bundle: false, raw: false, reason: '검증 묶음 내보내기는 태블릿이나 데스크톱에서 합니다' };
  if (o.role !== 'commander') return { bundle: false, raw: false, reason: '검증 묶음 내보내기는 commander만 할 수 있습니다' };
  return { bundle: true, raw: false, reason: '원본 로그 내보내기 경로가 아직 서버에 없습니다(원천 연결 전)' };
}
