// 등록 정보 고치기의 회차 시각(openapi PATCH /v1/partner/events/{eventId}, ADR-0507 결정 1·4). React·브라우저를 모르는 순수 함수만 둔다.
import type { PartnerEventTimesUpdate, PartnerHomeEvent } from '../../../shared/api/partner-live.ts';
import { possibleOpenText, type RoundDraft } from './form.ts';
import { kstInput, ROUND_TIME_FIELDS, roundTimeIssues, toInstant, type RoundTimeField, type RoundTimeIssue, type RoundTimes } from './round-times.ts';

const inputOf = (iso: string | null): string => (iso === null ? '' : kstInput(Date.parse(iso)));

/** 서버의 회차 → 등록 화면과 같은 꼴의 칸 값(key는 회차 ID) */
export function roundDraftOf(event: PartnerHomeEvent): RoundDraft {
  return {
    key: event.eventId,
    openAt: inputOf(event.openAt),
    lobbyMinutes: event.lobbyMinutes,
    entryOpensAt: inputOf(event.entryOpensAt),
    startsAt: inputOf(event.startsAt),
    endsAt: inputOf(event.endsAt),
    reentryAllowed: event.reentryAllowed,
  };
}

export const changedTimes = (before: RoundTimes, now: RoundTimes): RoundTimeField[] => ROUND_TIME_FIELDS.filter((f) => before[f] !== now[f]);

/** 바뀐 시각 칸만 담은 본문 */
export function roundPatch(before: RoundTimes, now: RoundTimes): PartnerEventTimesUpdate {
  return Object.fromEntries(changedTimes(before, now).map((f) => [f, toInstant(now[f])]));
}

export type RoundLock = 'APPROVED' | 'CANCELLED';

/** 고칠 수 없는 까닭. 고칠 수 있으면 null. 승인 뒤 고친 값은 상세 조회에 보이지 않아 고치게 두지 않는다 */
export function roundLock(event: Pick<PartnerHomeEvent, 'status'>, approved: boolean): RoundLock | null {
  if (event.status === 'CANCELLED') return 'CANCELLED';
  return approved ? 'APPROVED' : null;
}

/**
 * 고친 회차의 규칙(서버와 같다). 지금보다 뒤인지는 오픈을 고칠 때만, 새 규칙 둘은 공연 시작·입장 시작·종료 예정 가운데 하나라도 고칠 때 함께 본다.
 * 그때가 아니면 입장 시작이 없던 옛 회차의 빈 칸도 묻지 않는다
 */
export function validateRoundEdit(before: RoundTimes, now: RoundTimes, runningMinutes: string, nowMs: number): RoundTimeIssue[] {
  const changed = changedTimes(before, now);
  if (changed.length === 0) return [];
  const skipDerived = changed.every((f) => f === 'openAt');
  const issues = roundTimeIssues(now, { runningMinutes, skipDerived, now: changed.includes('openAt') ? nowMs : undefined });
  return issues.filter((x) => !(x.field === 'entryOpensAt' && now.entryOpensAt === '' && !changed.includes('entryOpensAt')));
}

export interface RoundSaveProblem {
  text: string;
  /** 서버에서 새로 읽어야 이어서 고칠 수 있는가 */
  reload: boolean;
  /** 까닭이 있는 칸. 없으면 회차 전체의 문제다 */
  field: 'openAt' | null;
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
    case 'sale-setting-locked':
      return problem('이미 오픈한 회차라 오픈 시각과 공연 시작을 바꿀 수 없습니다. 다시 불러와 주세요', { reload: true });
    case 'production-suspended':
      return problem('판매가 중지된 공연은 회차 시각을 고칠 수 없습니다. 파트너 지원에 문의해 주세요');
    case 'partner-admin-required':
      return problem('승인 기록이 있는 공연의 회차는 파트너 관리자만 고칠 수 있습니다');
  }
  if (status === 412 && wasLost) return problem('앞서 보낸 저장이 들어갔거나 다른 사람이 먼저 고친 회차입니다. 적은 값은 그대로 있습니다. 다시 불러오면 적은 값은 사라집니다', { reload: true });
  if (status === 412 || status === 428) return problem('다른 사람이 먼저 고친 회차입니다. 다시 불러온 뒤 고쳐 주세요', { reload: true });
  if (status === 409) return problem('지금 상태에서는 회차 시각을 고칠 수 없습니다. 다시 불러와 주세요', { reload: true });
  if (status === 401) return problem('로그인이 끝났습니다. 다시 로그인한 뒤 저장해 주세요', { login: true });
  if (status === 403) return problem('이 회차를 고칠 권한이 없습니다');
  if (status === 404) return problem('회차를 찾지 못했습니다. 다시 불러와 주세요', { reload: true });
  if (status === 429) return problem('요청이 많습니다. 잠시 뒤 다시 저장해 주세요');
  if (status === 400 || status === 422) return problem('입력한 시각을 서버가 받아들이지 않았습니다. 시각을 다시 확인해 주세요');
  return problem('답을 받지 못했습니다. 이미 저장됐을 수 있습니다. 적은 값은 그대로 있으니 잠시 뒤 다시 저장해 주세요');
}
