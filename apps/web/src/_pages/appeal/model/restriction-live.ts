// SCR-042 예매 제한 소명의 실제 API 화면 모델(ADR-0213 결정 3, openapi getMyBookingRestriction·createAppeal·listAppeals·getAppeal).
// 주소의 id는 제한 ID(restrictionId)이고, 제한 하나에 소명 하나다(ADR-0213 결정 3). 이미 낸 소명이 있으면 다시 쓰지 않고 상태를 보인다.
// 부정 예매 소명(FRAUD_CASE)은 FraudAppealLive가 맡는다. 양도 회수(RECLAIM)의 id는 회수 예고 ID이고 listReclaimAppealRequests로 찾는다(ADR-0623).
// 이 파일은 node --test가 타입 지우기로 그대로 읽는다(타입 import만 쓴다). 값은 서버가 주고 여기서는 판정·글 모양만 만든다.
import type { Appeal, BookingRestrictionStatus, ReclaimAppealRequest } from '@peaket/api-client/model';
import { dateTimeText, kstParts, parseTime } from '../../../shared/lib/kst.ts';

const HOUR = 3_600_000;

/** 사유 코드 이름표. 원본(ops DB booking_restriction)이 쓰는 코드는 FRAUD와 ABUSE다(docs/data.md §3, ADR-0171·0422). */
const REASON_LABEL: Readonly<Record<string, string>> = { FRAUD: '부정 예매 이용 제한', ABUSE: '잦은 취소 또는 현장 확인' };

/** 서버가 준 사유 코드를 화면 글자로. 모르는 코드는 숨기지 않고 코드를 함께 적는다 */
export function restrictionReasonText(code: string | null | undefined): string {
  if (!code) return '예매 제한';
  return REASON_LABEL[code] ?? `예매 제한(${code})`;
}

/** GET /v1/booking-restrictions/me 응답을 화면 값으로. LIFTED·EXPIRED는 서버가 NONE으로 준다 */
export interface BookingRestrictionLive {
  status: 'ACTIVE' | 'NONE';
  restrictionId: string | null;
  reasonCode: string | null;
  reasonText: string;
  startsAtMs: number | null;
  endsAtMs: number | null;
  dueAtMs: number | null;
  dueText: string;
  remainingHours: number | null;
}

export function mapRestriction(raw: BookingRestrictionStatus, nowMs: number): BookingRestrictionLive {
  const status: 'ACTIVE' | 'NONE' = raw.status === 'ACTIVE' ? 'ACTIVE' : 'NONE';
  const dueAtMs = parseTime(raw.appealDueAt) ?? null;
  return {
    status,
    restrictionId: typeof raw.restrictionId === 'string' && raw.restrictionId !== '' ? raw.restrictionId : null,
    reasonCode: typeof raw.reasonCode === 'string' && raw.reasonCode !== '' ? raw.reasonCode : null,
    reasonText: restrictionReasonText(raw.reasonCode),
    startsAtMs: parseTime(raw.startsAt) ?? null,
    endsAtMs: parseTime(raw.endsAt) ?? null,
    dueAtMs,
    dueText: dueAtMs === null ? '안내 없음' : dateTimeText(dueAtMs),
    remainingHours: dueAtMs === null ? null : Math.max(0, Math.floor((dueAtMs - nowMs) / HOUR)),
  };
}

/** GET /v1/reclaim-appeal-requests의 한 건(ADR-0623) */
export interface ReclaimRequestLive {
  requestId: string;
  seatLabel: string | null;
  dueAtMs: number | null;
  dueText: string;
  remainingHours: number | null;
  outcome: 'NOT_RECLAIMED' | 'RECLAIMED' | null;
}

export function mapReclaimRequest(raw: ReclaimAppealRequest, nowMs: number): ReclaimRequestLive {
  const dueAtMs = parseTime(raw.dueAt) ?? null;
  return {
    requestId: raw.requestId,
    seatLabel: raw.seatLabel || null,
    dueAtMs,
    dueText: dueAtMs === null ? '' : dateTimeText(dueAtMs),
    remainingHours: dueAtMs === null ? null : Math.max(0, Math.floor((dueAtMs - nowMs) / HOUR)),
    outcome: raw.status === 'OPEN' ? null : raw.status,
  };
}

/** 소명을 내지 않은 회수 예고의 화면: 작성 · 기한 지남 · 결과 */
export function reclaimScreenMode(r: ReclaimRequestLive, nowMs: number): 'form' | 'overdue' | 'result' {
  if (r.outcome) return 'result';
  return r.dueAtMs !== null && nowMs >= r.dueAtMs ? 'overdue' : 'form';
}

/** '남은 시간 51시간' · 기한이 1시간 안이면 '남은 시간 1시간 미만' · 기한을 모르면 없다 */
export function remainingHoursText(hours: number | null): string | undefined {
  if (hours === null) return undefined;
  return hours > 0 ? `남은 시간 ${hours}시간` : '남은 시간 1시간 미만';
}

export type AppealKindLive = 'RESTRICTION' | 'RECLAIM' | 'FRAUD_CASE';
export type AppealStatusLive = 'SUBMITTED' | 'DECIDED' | 'INVALID';
export type AppealResultLive = 'LIFTED' | 'KEPT' | 'NOT_RECLAIMED' | 'RECLAIMED' | 'ACCEPTED' | 'REJECTED';

/** GET /v1/appeals·GET /v1/appeals/{appealId} 응답. 서버가 아직 사유·기한 칸을 주지 않아도(null) 화면이 견딘다 */
export interface AppealLiveView {
  appealId: string;
  kind: AppealKindLive;
  targetId: string;
  status: AppealStatusLive;
  result: AppealResultLive | null;
  resultNote: string | null;
  reasonCode: string | null;
  dueAtMs: number | null;
  resultDueAtMs: number | null;
  submittedAtMs: number | null;
  decidedAtMs: number | null;
}

const isAppealKind = (v: unknown): v is AppealKindLive => v === 'RESTRICTION' || v === 'RECLAIM' || v === 'FRAUD_CASE';
const isAppealResult = (v: unknown): v is AppealResultLive =>
  v === 'LIFTED' || v === 'KEPT' || v === 'NOT_RECLAIMED' || v === 'RECLAIMED' || v === 'ACCEPTED' || v === 'REJECTED';

export function mapAppeal(raw: Appeal): AppealLiveView {
  return {
    appealId: typeof raw.appealId === 'string' ? raw.appealId : '',
    kind: isAppealKind(raw.kind) ? raw.kind : 'RESTRICTION',
    targetId: typeof raw.targetId === 'string' ? raw.targetId : '',
    status: raw.status === 'DECIDED' || raw.status === 'INVALID' ? raw.status : 'SUBMITTED',
    result: isAppealResult(raw.result) ? raw.result : null,
    resultNote: typeof raw.resultNote === 'string' && raw.resultNote !== '' ? raw.resultNote : null,
    reasonCode: typeof raw.reasonCode === 'string' && raw.reasonCode !== '' ? raw.reasonCode : null,
    dueAtMs: parseTime(raw.dueAt) ?? null,
    resultDueAtMs: parseTime(raw.resultDueAt) ?? null,
    submittedAtMs: parseTime(raw.submittedAt) ?? null,
    decidedAtMs: parseTime(raw.decidedAt) ?? null,
  };
}

/** 이 제한(또는 소명 ID)의 소명 건. 제출 전이면 없고, 제출했으면 하나다(ADR-0213 결정 3) */
export function findRestrictionAppeal(id: string, appeals: readonly AppealLiveView[]): AppealLiveView | null {
  return appeals.find((a) => a.kind !== 'FRAUD_CASE' && (a.appealId === id || a.targetId === id)) ?? null;
}

/** 이 사건 ID(또는 소명 ID)의 부정 예매 소명 건 */
export function findFraudAppeal(id: string, appeals: readonly AppealLiveView[]): AppealLiveView | null {
  return appeals.find((a) => a.kind === 'FRAUD_CASE' && (a.appealId === id || a.targetId === id)) ?? null;
}

/**
 * 이 주소가 어느 실제 화면인가. 제한/양도 회수 소명이면 restriction, 부정 예매 소명이면 fraud,
 * 어느 쪽도 아니면 other(부정 예매 목록을 한 번 더 읽어 없는 소명과 구분한다)
 */
export type AppealTargetKind = 'restriction' | 'fraud' | 'other';

export function resolveAppealTarget(id: string, restriction: BookingRestrictionLive, appeals: readonly AppealLiveView[]): AppealTargetKind {
  if (findRestrictionAppeal(id, appeals)) return 'restriction';
  if (findFraudAppeal(id, appeals)) return 'fraud';
  if (restriction.status === 'ACTIVE' && restriction.restrictionId === id) return 'restriction';
  return 'other';
}

/** 제한 소명 화면 하나의 모양. 소명이 있으면 상태·결과가 먼저이고, 없으면 작성·기한 지남이다 */
export type RestrictionScreen =
  | { mode: 'form'; restriction: BookingRestrictionLive }
  | { mode: 'overdue'; restriction: BookingRestrictionLive }
  | { mode: 'submitted'; appeal: AppealLiveView; restriction: BookingRestrictionLive | null }
  | { mode: 'result'; appeal: AppealLiveView; restriction: BookingRestrictionLive | null }
  | { mode: 'closed'; appeal: AppealLiveView; restriction: BookingRestrictionLive | null }
  | { mode: 'empty' };

/**
 * 제한 소명 화면의 모양을 정한다. 이미 낸 소명이 있으면 그 상태(접수됨·결과·무효)가 먼저이고,
 * 없을 때만 제한이 살아 있는지와 기한을 보고 작성·기한 지남·빈 화면을 고른다.
 * 제한이 끝났어도 지난 소명은 결과 화면으로 남는다.
 */
export function resolveRestrictionScreen(
  id: string,
  restriction: BookingRestrictionLive,
  appeals: readonly AppealLiveView[],
  nowMs: number,
): RestrictionScreen {
  const appeal = findRestrictionAppeal(id, appeals);
  const inForce =
    restriction.status === 'ACTIVE' &&
    restriction.restrictionId === id &&
    (restriction.endsAtMs === null || restriction.endsAtMs > nowMs)
      ? restriction
      : null;
  if (appeal) {
    if (appeal.status === 'INVALID') return { mode: 'closed', appeal, restriction: inForce };
    if (appeal.status === 'DECIDED') return { mode: 'result', appeal, restriction: inForce };
    // 이미 낸 소명이 있으면 제한이 아직 ACTIVE여도 다시 쓰지 못한다
    return { mode: 'submitted', appeal, restriction: inForce };
  }
  if (inForce) {
    if (inForce.dueAtMs !== null && nowMs > inForce.dueAtMs) return { mode: 'overdue', restriction: inForce };
    return { mode: 'form', restriction: inForce };
  }
  return { mode: 'empty' };
}

/** 이 화면이 내는 소명. targetId는 예매 제한 ID이거나 회수 예고 ID다 */
export interface AppealTarget {
  kind: 'RESTRICTION' | 'RECLAIM';
  targetId: string;
  dueAtMs: number | null;
}

/** POST /v1/appeals 본문 */
export function createAppealBody(target: Pick<AppealTarget, 'kind' | 'targetId'>, text: string): { kind: AppealTarget['kind']; targetId: string; body: string } {
  return { kind: target.kind, targetId: target.targetId, body: text.trim() };
}

const REVIEW = '기한 안에 소명하면 담당자가 검토합니다';

/** 작성 화면의 처리 일정. 결과 안내 날짜는 서버가 resultDueAt을 줄 때만 적는다(3영업일 [가정]) */
export function restrictionScheduleText(): string {
  return `${REVIEW}. 결과는 3영업일 안에 알려 드립니다`;
}

export const RECLAIM_SCHEDULE_TEXT = `${REVIEW}. 소명이 합리적이면 회수하지 않습니다`;

/** 제출 뒤 처리 일정. 예매 제한은 결과 3영업일 [가정], 양도 회수는 그 승인 업무의 기한(입장 시작 전)이다(d5 §5.24) */
export function appealScheduleText(a: AppealLiveView): string {
  if (a.kind === 'RECLAIM') return `${REVIEW}. 결과는 입장이 시작되기 전에 알려 드립니다`;
  const due = resultDueDateText(a.resultDueAtMs);
  return due ? `${REVIEW}. 결과는 3영업일 안(${due}까지)에 알려 드립니다` : `${REVIEW}. 결과는 3영업일 안에 알려 드립니다`;
}

/** '10/28(수)' · 없으면 undefined */
export function resultDueDateText(ms: number | null): string | undefined {
  if (ms === null) return undefined;
  const k = kstParts(ms);
  return `${k.m}/${k.d}(${k.wd})`;
}

/** '10/25(일) 15:20' · 없으면 undefined */
export function appealSubmittedText(ms: number | null): string | undefined {
  return ms === null ? undefined : dateTimeText(ms);
}

/** 제출 카드의 상태 배지: 접수됨 · 검토 완료 · 닫힘 */
export function appealStatusText(a: AppealLiveView): string {
  if (a.status === 'INVALID') return '닫힘';
  if (a.status === 'DECIDED') return '검토 완료';
  return '접수됨';
}

/** 제출 카드의 검토 결과 칸: 처리 중 · 검토 결과 */
export function appealReviewText(a: AppealLiveView): string {
  if (a.status === 'SUBMITTED') return '처리 중';
  if (a.status === 'INVALID') return '소명 닫힘';
  return '검토 결과';
}

export interface AppealResultBadge {
  text: string;
  tone: 'success' | 'danger' | 'neutral';
}

/** 결과 배지(d5 §5.24 <제한 해제>·<제한 유지>·<회수하지 않음>·<회수됨>) */
export function appealResultBadge(a: Pick<AppealLiveView, 'status' | 'result'>): AppealResultBadge | null {
  if (a.status !== 'DECIDED') return null;
  switch (a.result) {
    case 'LIFTED':
      return { text: '제한 해제', tone: 'success' };
    case 'KEPT':
      return { text: '제한 유지', tone: 'danger' };
    case 'NOT_RECLAIMED':
      return { text: '회수하지 않음', tone: 'success' };
    case 'RECLAIMED':
      return { text: '회수됨', tone: 'danger' };
    case 'ACCEPTED':
      return { text: '인정', tone: 'success' };
    case 'REJECTED':
      return { text: '불인정', tone: 'danger' };
    default:
      return { text: '검토 완료', tone: 'neutral' };
  }
}

/** 결과 카드의 설명. 검토 사유(resultNote)는 따로 보인다 */
export function appealResultText(a: Pick<AppealLiveView, 'status' | 'result'>): string | null {
  if (a.status !== 'DECIDED') return null;
  switch (a.result) {
    case 'LIFTED':
      return '예매 제한을 풀었습니다. 이제 다시 예매할 수 있습니다';
    case 'KEPT':
      return '담당자가 검토한 결과 예매 제한을 그대로 둡니다';
    case 'NOT_RECLAIMED':
      return '표를 회수하지 않습니다. 그대로 쓰실 수 있습니다';
    case 'RECLAIMED':
      return '계정 보호 절차로 결제한 분에게 표가 돌아갔습니다';
    case 'ACCEPTED':
      return '소명이 인정되었습니다';
    case 'REJECTED':
      return '소명이 받아들여지지 않았습니다';
    default:
      return '담당자의 검토가 끝났습니다';
  }
}

export type AppealLiveProblemKind = 'auth' | 'conflict' | 'not-found' | 'invalid' | 'unavailable' | 'offline' | 'error';

export interface AppealLiveProblem {
  kind: AppealLiveProblemKind;
  message: string;
  /** [다시 시도]를 둘 수 있는가. 로그인·기한·없는 소명·내용 오류는 다시 보내도 같다 */
  retry: boolean;
}

/** API 오류(Problem·연결 끊김)를 화면 문구로. action은 첫 조회(load)와 제출(submit)을 구분한다 */
export function appealLiveProblem(e: unknown, action: 'load' | 'submit' = 'load'): AppealLiveProblem {
  const status =
    typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number'
      ? (e as { status: number }).status
      : 0;
  if (status === 401) return { kind: 'auth', message: '로그인한 뒤 다시 시도해 주세요', retry: false };
  if (status === 409) return { kind: 'conflict', message: '소명 기한이 지났거나 이미 접수된 소명이 있습니다', retry: false };
  if (status === 404) return { kind: 'not-found', message: '소명을 찾을 수 없습니다', retry: false };
  if (status === 400 || status === 422) return { kind: 'invalid', message: '소명 내용을 확인해 주세요', retry: false };
  if (status === 429) return { kind: 'unavailable', message: '요청이 많습니다. 잠시 뒤 다시 시도해 주세요', retry: true };
  if (status >= 500) return { kind: 'unavailable', message: '잠시 뒤 다시 시도해 주세요', retry: true };
  if (status === 0) return { kind: 'offline', message: '연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요', retry: true };
  return { kind: 'error', message: action === 'submit' ? '소명을 내지 못했습니다' : '소명을 불러오지 못했습니다', retry: true };
}
