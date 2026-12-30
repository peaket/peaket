// 등록 정보 고치기의 회차(openapi PATCH /v1/partner/events/{eventId}, ADR-0507 결정 1·4, ADR-0696). React·브라우저를 모르는 순수 함수만 둔다.
import type { PartnerEventCreateBody, PartnerEventUpdateBody, PartnerHomeEvent } from '../../../shared/api/partner-live.ts';
import { blankRound, LOBBY_TEXT, lobbyIssue, possibleOpenText, QUEUE_FLAGS, queueOrderOf, type QueueOrder, type RoundDraft, type SeatAssignment } from './form.ts';
import { kstInput, ROUND_TIME_FIELDS, roundTimeIssues, toInstant, type RoundTimeField } from './round-times.ts';

/** 회차 하나의 모든 고칠 칸. 등록 화면에서는 뒤의 넷을 모든 회차에 한 번에 정하고, 고칠 때는 회차마다 정한다 */
export interface RoundEditDraft extends RoundDraft {
  queueOrder: QueueOrder;
  seatAssignment: SeatAssignment;
  perPersonLimit: number;
  virtualAccountAllowed: boolean;
}

const EDIT_FIELDS = [...ROUND_TIME_FIELDS, 'lobbyMinutes', 'queueOrder', 'seatAssignment', 'perPersonLimit', 'virtualAccountAllowed'] as const;
export type RoundEditField = (typeof EDIT_FIELDS)[number];

const inputOf = (iso: string | null): string => (iso === null ? '' : kstInput(Date.parse(iso)));

/** 서버의 회차 → 칸 값(key는 회차 ID). 승인을 기다리는 고침이 있으면 그 값에서 이어 고친다 */
export function roundDraftOf(event: PartnerHomeEvent): RoundEditDraft {
  const now = { ...event, ...event.pendingChange };
  return {
    key: event.eventId,
    openAt: inputOf(now.openAt),
    lobbyMinutes: now.lobbyMinutes,
    entryOpensAt: inputOf(now.entryOpensAt),
    startsAt: inputOf(now.startsAt),
    endsAt: inputOf(now.endsAt),
    reentryAllowed: event.reentryAllowed,
    queueOrder: queueOrderOf(now),
    seatAssignment: now.seatAssignment,
    perPersonLimit: now.perPersonLimit,
    virtualAccountAllowed: now.virtualAccountAllowed ?? true,
  };
}

/** 더할 회차의 처음 값. 시각은 비우고 나머지 설정은 앞 회차를 따른다 */
export function addedRoundDraft(like: PartnerHomeEvent | undefined): RoundEditDraft {
  const settings = like ? roundDraftOf(like) : { ...blankRound('new'), queueOrder: 'HYBRID' as const, seatAssignment: 'PICK' as const, perPersonLimit: 4, virtualAccountAllowed: true };
  return { ...settings, key: 'new', openAt: '', entryOpensAt: '', startsAt: '', endsAt: '' };
}

export const changedRoundFields = (before: RoundEditDraft, now: RoundEditDraft): RoundEditField[] => EDIT_FIELDS.filter((f) => before[f] !== now[f]);

function bodyOf(field: RoundEditField, draft: RoundEditDraft): PartnerEventUpdateBody {
  switch (field) {
    case 'queueOrder':
      return QUEUE_FLAGS[draft.queueOrder];
    case 'lobbyMinutes':
      return { lobbyMinutes: Number(draft.lobbyMinutes) };
    case 'seatAssignment':
    case 'perPersonLimit':
    case 'virtualAccountAllowed':
      return { [field]: draft[field] };
    default:
      return { [field]: toInstant(draft[field]) };
  }
}

const bodyOfFields = (fields: readonly RoundEditField[], draft: RoundEditDraft): PartnerEventUpdateBody => Object.assign({}, ...fields.map((f) => bodyOf(f, draft)));

/** 바뀐 칸만 담은 본문 */
export const roundPatch = (before: RoundEditDraft, now: RoundEditDraft): PartnerEventUpdateBody => bodyOfFields(changedRoundFields(before, now), now);

/** 회차 더하기 본문 */
export const roundCreateBody = (draft: RoundEditDraft): PartnerEventCreateBody => ({ ...(bodyOfFields(EDIT_FIELDS, draft) as Required<PartnerEventUpdateBody>), reentryAllowed: draft.reentryAllowed });

/** 회차를 고치지 못하는 까닭. 더한 회차(ADDED)는 승인 전에는 고치지 않고 지웠다가 다시 더한다 */
export type RoundLock = 'CANCELLED' | 'SUSPENDED' | 'ADMIN_ONLY' | 'ADDED';

export interface RoundAccess {
  hasApprovalHistory: boolean;
  isSuspended: boolean;
  /** 파트너 실무자인가 */
  isMember: boolean;
}

export function roundLock(event: Pick<PartnerHomeEvent, 'status' | 'pending'>, { hasApprovalHistory, isSuspended, isMember }: RoundAccess): RoundLock | null {
  if (event.status === 'CANCELLED') return 'CANCELLED';
  if (isSuspended) return 'SUSPENDED';
  if (hasApprovalHistory && isMember) return 'ADMIN_ONLY';
  return event.pending ? 'ADDED' : null;
}

const LOCKED_AFTER_OPEN: readonly RoundEditField[] = ['openAt', 'startsAt', 'queueOrder', 'seatAssignment'];

/** 승인된 공연이 오픈한 뒤 바꿀 수 없는 칸. 서버처럼 고친 값이 아니라 공개된 오픈 시각으로 본다 */
export const lockedFields = (event: Pick<PartnerHomeEvent, 'openAt'>, hasApprovalHistory: boolean, nowMs: number): readonly RoundEditField[] =>
  hasApprovalHistory && nowMs >= Date.parse(event.openAt) ? LOCKED_AFTER_OPEN : [];

/** 승인된 적이 없는 회차만 지운다. 승인된 공연에서는 더해 놓고 승인을 기다리는 회차다 */
export function canDeleteRound(event: Pick<PartnerHomeEvent, 'pending'>, { hasApprovalHistory, isSuspended, isMember }: RoundAccess): boolean {
  if (isSuspended) return false;
  return hasApprovalHistory ? event.pending && !isMember : true;
}

export interface RoundEditIssue {
  field: RoundEditField;
  message: string;
}

const isTimeField = (field: RoundEditField): field is RoundTimeField => (ROUND_TIME_FIELDS as readonly string[]).includes(field);

function lobbyIssues(draft: RoundEditDraft): RoundEditIssue[] {
  return lobbyIssue(draft.lobbyMinutes) ? [{ field: 'lobbyMinutes', message: LOBBY_TEXT }] : [];
}

/**
 * 고친 회차의 규칙(서버와 같다). 지금보다 뒤인지는 오픈을 고칠 때만, 새 규칙 둘은 공연 시작·입장 시작·종료 예정 가운데 하나라도 고칠 때 함께 본다.
 * 그때가 아니면 입장 시작이 없던 옛 회차의 빈 칸도 묻지 않는다
 */
export function validateRoundEdit(before: RoundEditDraft, now: RoundEditDraft, runningMinutes: string, nowMs: number): RoundEditIssue[] {
  const changed = changedRoundFields(before, now);
  if (changed.length === 0) return [];
  const skipDerived = !changed.some((f) => isTimeField(f) && f !== 'openAt');
  const issues = roundTimeIssues(now, { runningMinutes, skipDerived, now: changed.includes('openAt') ? nowMs : undefined });
  return [...issues.filter((x) => !(x.field === 'entryOpensAt' && now.entryOpensAt === '' && !changed.includes('entryOpensAt'))), ...lobbyIssues(now)];
}

/** 더할 회차의 규칙(등록 화면과 같다) */
export const validateAddedRound = (draft: RoundEditDraft, runningMinutes: string, nowMs: number): RoundEditIssue[] => [...roundTimeIssues(draft, { runningMinutes, now: nowMs }), ...lobbyIssues(draft)];

export interface RoundSaveProblem {
  text: string;
  /** 서버에서 새로 읽어야 이어서 고칠 수 있는가 */
  reload: boolean;
  /** 까닭이 있는 칸. 없으면 회차 전체의 문제다 */
  field: 'openAt' | 'perPersonLimit' | null;
  /** 다시 로그인해야 한다 */
  login?: true;
}

/** 회차 저장 실패 → 화면 문구. 서버의 title·detail 원문은 보이지 않는다. wasLost는 앞서 보낸 저장의 답을 잃은 적이 있는가다 */
export function roundSaveProblemOf(e: unknown, wasLost = false): RoundSaveProblem {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown; extensions?: { suggestedOpenAt?: unknown } | null };
  const status = typeof p.status === 'number' ? p.status : 0;
  const problem = (text: string, o: Partial<RoundSaveProblem> = {}): RoundSaveProblem => ({ text, reload: false, field: null, ...o });
  switch (p.type) {
    case 'open-too-close':
      return problem(`다른 공연과 5분 이상 떨어져야 합니다${possibleOpenText(p.extensions?.suggestedOpenAt)}`, { field: 'openAt' });
    case 'open-maintenance-window':
      return problem('수요일 03:00~06:30에는 오픈할 수 없습니다', { field: 'openAt' });
    case 'event-schedule-invalid':
      return problem('회차 시각을 다시 확인해 주세요');
    case 'sale-policy-invalid':
      return problem('판매 정책 규칙에 이보다 많은 매수를 허용한 것이 있습니다. 판매 정책에서 그 규칙을 먼저 고쳐 주세요', { field: 'perPersonLimit' });
    case 'sale-setting-locked':
      return problem('이미 오픈한 회차라 오픈 시각, 공연 시작, 대기열 정렬, 좌석 배정을 바꿀 수 없습니다. 다시 불러와 주세요', { reload: true });
    case 'production-suspended':
      return problem('판매가 중지된 공연은 회차를 고칠 수 없습니다. 파트너 지원에 문의해 주세요');
    case 'partner-admin-required':
      return problem('승인 기록이 있는 공연의 회차는 파트너 관리자만 고칠 수 있습니다');
  }
  if (status === 412 && wasLost) return problem('앞서 보낸 저장이 들어갔거나 다른 사람이 먼저 고친 회차입니다. 적은 값은 그대로 있습니다. 다시 불러오면 적은 값은 사라집니다', { reload: true });
  if (status === 412 || status === 428) return problem('다른 사람이 먼저 고친 회차입니다. 다시 불러온 뒤 고쳐 주세요', { reload: true });
  if (status === 409) return problem('지금 상태에서는 회차를 고칠 수 없습니다. 다시 불러와 주세요', { reload: true });
  if (status === 401) return problem('로그인이 끝났습니다. 다시 로그인한 뒤 저장해 주세요', { login: true });
  if (status === 403) return problem('이 회차를 고칠 권한이 없습니다');
  if (status === 404) return problem('회차를 찾지 못했습니다. 다시 불러와 주세요', { reload: true });
  if (status === 429) return problem('요청이 많습니다. 잠시 뒤 다시 저장해 주세요');
  if (status === 400 || status === 422) return problem('입력한 값을 서버가 받아들이지 않았습니다. 값을 다시 확인해 주세요');
  return problem('답을 받지 못했습니다. 이미 저장됐을 수 있습니다. 적은 값은 그대로 있으니 잠시 뒤 다시 저장해 주세요');
}

/** 회차 지우기 실패 → 화면 문구 */
export function roundDeleteProblemOf(e: unknown): RoundSaveProblem {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { type?: unknown; extensions?: { reason?: unknown } | null };
  const problem = (text: string, o: Partial<RoundSaveProblem> = {}): RoundSaveProblem => ({ text, reload: false, field: null, ...o });
  if (p.type === 'production-approved-not-deletable') return problem('판매 승인을 받은 회차는 지울 수 없습니다. 회차 취소 화면에서 취소를 요청해 주세요', { reload: true });
  if (p.type === 'production-delete-blocked') {
    switch (p.extensions?.reason) {
      case 'LAST_ROUND':
        return problem('하나 남은 회차는 지울 수 없습니다. 공연을 지우거나 다른 회차를 먼저 더해 주세요', { reload: true });
      case 'SALE_POLICY':
        return problem('이 회차에 거는 판매 정책 규칙이 있습니다. 판매 정책에서 그 규칙을 먼저 고쳐 주세요');
      case 'LINKED_PRODUCTS':
        return problem('이 회차에 이어 둔 상품이 있습니다. 상품에서 회차를 먼저 바꿔 주세요');
      default:
        return problem('먼저 정리할 것이 있어 지울 수 없습니다', { reload: true });
    }
  }
  return roundSaveProblemOf(e);
}
