// 지금 적용 중인 명령(d5 §7.3 위 줄 '적용 중 명령')과, 같은 회차·유형으로 진행 중인 명령. 목록(매개변수 없음)만으로 고른다.
import type { CommandDraft } from './command-form';
import { commandTypeOf, draftEventOf } from './command-form';
import type { CommandRow } from './commands';

/** 적용 중·진행 중인 명령을 한 번에 읽는 상태 */
export const ACTIVE_STATES = ['PENDING_APPROVAL', 'APPROVED', 'DISPATCHED', 'ACKED', 'REVERT_PENDING'] as const;

/** 운영자가 목표를 정하면 자동 조절이 멈추는 시간(docs/features/control-tower.md §6의 2) */
export const TARGET_HOLD_MS = 15 * 60_000;

/**
 * 걸어 둔 동안만 뜻이 있는 명령. 결제사 지정(12)은 회차의 설정이고 게시물 차단(10)은 법정 조치 화면이 맡아 여기 두지 않는다.
 * 뒤에 낸 명령이 앞의 것을 덮는 유형은 같은 회차의 가장 새것만 남긴다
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

export interface AppliedCommand extends CommandRow {
  /** 저절로 끝나는 시각. 사람이 되돌릴 때까지 이어지면 null. 입장 일시정지는 이 시각이 지나도 정상이 아니면 이어진다 */
  endsAtMs: number | null;
}

function endOf(c: CommandRow): number | null {
  const at = c.type === 'ADMISSION_TARGET' ? Date.parse(c.executedAt ?? c.createdAt) + TARGET_HOLD_MS : Date.parse(c.expiresAt ?? '');
  return Number.isFinite(at) ? at : null;
}

/** 끝날 시각이 지났다고 끝난 것은 아니다. 입장 일시정지는 정상으로 확인돼야 풀린다(ADR-0721) */
const isOver = (c: CommandRow, endsAtMs: number | null, nowMs: number): boolean => c.type !== 'ADMISSION_PAUSE' && endsAtMs !== null && endsAtMs <= nowMs;

/** rows는 최신순이다 */
export function appliedCommandsOf(rows: readonly CommandRow[], nowMs: number): AppliedCommand[] {
  const seen = new Set<string>();
  return rows.flatMap((c) => {
    const isReplaced = REPLACED_BY_NEXT[c.type];
    if (isReplaced === undefined || (c.state !== 'ACKED' && c.state !== 'REVERT_PENDING')) return [];
    const slot = `${c.type}:${c.eventId ?? ''}`;
    if (isReplaced && seen.has(slot)) return [];
    seen.add(slot);
    const endsAtMs = endOf(c);
    return isOver(c, endsAtMs, nowMs) ? [] : [{ ...c, endsAtMs }];
  });
}

/** 입장 일시정지가 끝나기 이만큼 전에 이어서 멈출지 묻는다(ADR-0062) */
export const PAUSE_PROMPT_MS = 60_000;

/** 끝나기 1분 전이거나 끝날 시각이 지났는데 풀리지 않은 입장 일시정지. 지켜보는 회차의 것이거나 내가 낸 것만 묻는다. 회차를 고르지 않았으면 모두 묻는다 */
export function expiringPauseOf(applied: readonly AppliedCommand[], o: { nowMs: number; eventId: string | null; myAccountId: string | null }): AppliedCommand | null {
  return (
    applied.find((c) => {
      const isMine = o.eventId === null || c.eventId === o.eventId || (o.myAccountId !== null && c.requestedBy.adminAccountId === o.myAccountId);
      return c.type === 'ADMISSION_PAUSE' && c.state === 'ACKED' && c.endsAtMs !== null && c.endsAtMs - o.nowMs <= PAUSE_PROMPT_MS && isMine;
    }) ?? null
  );
}

/**
 * 운영자가 정한 목표의 15분이 끝났는데 자동 조절로 돌리지 않은 명령. 그동안 자동 조절은 움직이지 않는다(POL-021 C-2).
 * 명령을 되돌리면 서버가 자동 조절을 다시 시작한다. rows는 최신순이라 그 회차의 마지막 목표만 본다
 */
export function endedTargetHoldOf(rows: readonly CommandRow[], eventId: string, nowMs: number): CommandRow | null {
  const last = rows.find((c) => c.type === 'ADMISSION_TARGET' && c.eventId === eventId);
  if (!last || last.state !== 'ACKED') return null;
  const endsAtMs = endOf(last);
  return endsAtMs !== null && endsAtMs <= nowMs ? last : null;
}

/** 자동 감축이 사람이 정한 목표의 15분을 끝냈을 수 있는 명령. 줄이기 전 인원이 그 목표와 같은지는 상세의 값으로 본다 */
export function cutTargetCandidateOf(rows: readonly CommandRow[], control: { eventId?: string; budgetHoldAt?: string }): CommandRow | null {
  const cutAtMs = Date.parse(control.budgetHoldAt ?? '');
  const last = rows.find((c) => c.type === 'ADMISSION_TARGET' && c.eventId === control.eventId);
  if (!last || last.state !== 'ACKED' || !Number.isFinite(cutAtMs)) return null;
  const setAtMs = Date.parse(last.executedAt ?? last.createdAt);
  return setAtMs <= cutAtMs && cutAtMs <= setAtMs + TARGET_HOLD_MS ? last : null;
}

const IN_FLIGHT = new Set(['PENDING_APPROVAL', 'APPROVED', 'DISPATCHED', 'REVERT_PENDING']);
/** 멈추는 명령은 다른 명령이 진행 중이어도 막지 않는다. 명령 6은 모드가 다르면 다른 일인데 목록에는 모드가 없다 */
const NEVER_LOCKED = new Set(['KILL_SWITCH', 'AUTOMATION_STOP', 'DEGRADED_MODE']);

export interface CommandLock {
  row: CommandRow;
  /** 앞 명령이 끝날 때까지 새로 내지 못하게 하는가. 거짓이면 알리기만 한다 */
  isBlocking: boolean;
}

/** 같은 유형·같은 회차로 이미 진행 중인 명령 */
export function lockOf(draft: CommandDraft, rows: readonly CommandRow[]): CommandLock | null {
  const type = commandTypeOf(draft.kind);
  const eventId = draftEventOf(draft);
  const row = rows.find((c) => c.type === type && IN_FLIGHT.has(c.state) && (c.eventId ?? null) === eventId);
  return row ? { row, isBlocking: !NEVER_LOCKED.has(type) } : null;
}
