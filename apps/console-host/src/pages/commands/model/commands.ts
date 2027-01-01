// SCR-030 운영 명령 목록의 화면 모델(BAT-465 GAT-300·GAT-310, d5 §7.3).
// API 값을 화면 표기로 바꾸는 순수 함수만 둔다. 실제 호출은 command-sync.ts·command-actions.ts가 @peaket/api-client로 한다.
import type { CommandReleaseHold } from '@peaket/api-client/model';
import { COMMAND_STATES, COMMAND_TYPES, typeLabel, type CommandStateValue } from '@/entities/command';

export interface RawCommand {
  commandId?: string;
  type?: string;
  state?: CommandStateValue;
  reason?: string;
  requestedBy?: { adminAccountId?: string; displayName?: string | null; role?: string };
  eventId?: string | null;
  params?: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
  ackedAt?: string | null;
  /** 만료가 있는 명령(2·4·8)의 만료 시각. 명령 2는 연장하면 바뀐다 */
  expiresAt?: string | null;
  /** 명령 2를 끝날 시각에 열지 않고 멈춘 채 둔 까닭 */
  releaseHold?: CommandReleaseHold;
  approvalExpiresAt?: string | null;
  approvals?: readonly string[];
  attempts?: number;
  lastError?: string | null;
  executedAt?: string | null;
  canApprove?: boolean;
}

export interface CommandRow {
  commandId: string;
  type: string;
  state: CommandStateValue;
  reason: string;
  requestedBy: { adminAccountId: string; role: string };
  eventId?: string;
  createdAt: string;
  executedAt?: string;
  expiresAt?: string;
  releaseHold?: CommandReleaseHold;
}

export interface CommandPage {
  items: CommandRow[];
  nextCursor: string | null;
}

/** 목록 응답을 화면 행으로. 명령 ID가 없는 항목은 버린다 */
export function mapCommandList(raw: { items?: readonly RawCommand[]; nextCursor?: string | null }): CommandPage {
  const items = (raw.items ?? []).flatMap((c) => {
    if (!c.commandId) return [];
    return [
      {
        commandId: c.commandId,
        type: c.type ?? '',
        state: c.state ?? 'DRAFTED',
        reason: c.reason ?? '',
        requestedBy: { adminAccountId: c.requestedBy?.adminAccountId ?? '', role: c.requestedBy?.role ?? '' },
        createdAt: c.createdAt ?? '',
        ...(c.eventId ? { eventId: c.eventId } : {}),
        ...(c.executedAt ? { executedAt: c.executedAt } : {}),
        ...(c.expiresAt ? { expiresAt: c.expiresAt } : {}),
        ...(c.releaseHold ? { releaseHold: c.releaseHold } : {}),
      } satisfies CommandRow,
    ];
  });
  return { items, nextCursor: raw.nextCursor ?? null };
}

/** 다시 읽은 첫 쪽에, 더 불러온 오래된 명령을 이어 둔다. 새 명령이 들어와 첫 쪽에서 밀려난 줄도 여기로 남는다 */
export function mergeFirstPage(prev: CommandPage | null, first: CommandPage): CommandPage {
  if (!prev || first.nextCursor === null) return first;
  const inFirst = new Set(first.items.map((c) => c.commandId));
  const oldest = first.items.at(-1)?.createdAt ?? '';
  const older = prev.items.filter((c) => !inFirst.has(c.commandId) && c.createdAt <= oldest);
  return older.length === 0 ? first : { items: [...first.items, ...older], nextCursor: prev.nextCursor };
}

export function appendPage(prev: CommandPage, next: CommandPage): CommandPage {
  const known = new Set(prev.items.map((c) => c.commandId));
  return { items: [...prev.items, ...next.items.filter((c) => !known.has(c.commandId))], nextCursor: next.nextCursor };
}

/** 상태 거르기. WAITING은 승인을 기다리는 두 상태(새 명령·되돌리기)를 함께 본다 */
export type StateFilter = CommandStateValue | 'ALL' | 'WAITING';
const WAITING_STATES: readonly CommandStateValue[] = ['PENDING_APPROVAL', 'REVERT_PENDING'];

export interface CommandFilter {
  state: StateFilter;
  type: string;
}
export const ALL_COMMANDS: CommandFilter = { state: 'ALL', type: 'ALL' };

/** 거르기 값 → 서버 목록 조건. 'ALL'이면 싣지 않는다 */
export function serverFilterOf({ state, type }: CommandFilter): { state?: readonly CommandStateValue[]; type?: string } {
  const states = state === 'WAITING' ? WAITING_STATES : [state as CommandStateValue];
  return { ...(state === 'ALL' ? {} : { state: states }), ...(type === 'ALL' ? {} : { type }) };
}

/**
 * 목록 주소의 state·type 쿼리를 거르기 값으로 읽는다(F-07-4 T2: SCR-048·SCR-046에서 바로 오는 길). 둘 다 없으면 null이다.
 * 고르기 칸이 보이지 못하는 조합(상태 여럿, 유형 여럿)은 '전체'로 둔다. 보이지 않는 조건으로 거르지 않는다.
 */
export function commandFilterOf(sp: Pick<URLSearchParams, 'get'>): CommandFilter | null {
  const list = (key: string): string[] => (sp.get(key) ?? '').split(',').flatMap((v) => v.trim().toUpperCase() || []);
  const states = list('state').filter((v) => (COMMAND_STATES as readonly string[]).includes(v)) as CommandStateValue[];
  const types = list('type').filter((v) => (COMMAND_TYPES as readonly string[]).includes(v));
  if (states.length === 0 && types.length === 0) return null;
  const isWaiting = states.length === 2 && WAITING_STATES.every((s) => states.includes(s));
  return { state: isWaiting ? 'WAITING' : states.length === 1 ? states[0]! : 'ALL', type: types.length === 1 ? types[0]! : 'ALL' };
}

/** 상태·유형·검색어로 거른다. 검색어는 사유·명령 ID·유형 이름을 본다 */
export function filterCommands(items: readonly CommandRow[], { state, type, query }: CommandFilter & { query: string }): CommandRow[] {
  const q = query.trim().toLowerCase();
  const states = serverFilterOf({ state, type }).state;
  return items.filter((c) => {
    if (states && !states.includes(c.state)) return false;
    if (type !== 'ALL' && c.type !== type) return false;
    return q === '' || [c.reason, c.commandId, typeLabel(c.type)].some((v) => v.toLowerCase().includes(q));
  });
}
