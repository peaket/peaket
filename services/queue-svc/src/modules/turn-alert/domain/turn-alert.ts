// 차례 임박 웹 푸시(ADR-0533, docs/features/queue-admission.md §4 '차례 임박 웹 푸시')의 값과 포트.
// 신청한 사람만 회차 정렬 집합 하나에 두고, 파드 하나가 몇 초마다 임박한 앞부분만 훑는다. 진입·폴링·입장 확정 경로에는 아무 일도 더하지 않는다.
import type { HeldRecord } from '../../entry/index.js';

/** 예상 대기가 이 초 안이면 차례 임박이다 [가정]. 탭 안 알림(ADR-0212 결정 4)과 같은 값이다 */
export const TURN_ALERT_WITHIN_S = 60;
/** 훑는 간격 [가정]. core 발송 바퀴(5초)를 더해도 60초보다 넉넉히 짧다 */
export const TURN_ALERT_EVERY_MS = 5_000;
/** 회차 잠금 수명 [가정]. 간격보다 조금 짧게 두어 죽은 파드의 잠금이 다음 바퀴를 막지 않게 한다 */
export const TURN_ALERT_LOCK_MS = 4_500;
/** 한 번에 읽는 신청 수 [가정] */
export const TURN_ALERT_PAGE = 500;
/** 한 번에 core-svc로 넘기는 수 [가정](core.proto SendTurnAlertsRequest) */
export const TURN_ALERT_SEND_BATCH = 100;

/** 신청 하나. 계정·사람·진입 요청으로 대기 참여 하나를 가리킨다 */
export interface TurnAlertEntry {
  readonly accountId: string;
  readonly pid: string;
  readonly requestId: string;
}

/** 정렬 집합 멤버 `{계정}|{pid}|{진입 요청 ID}`. 세 값에는 '|'가 들어가지 않는다 */
export const memberOf = (e: TurnAlertEntry): string => `${e.accountId}|${e.pid}|${e.requestId}`;
export function entryOf(member: string): TurnAlertEntry | null {
  const [accountId, pid, requestId, ...rest] = member.split('|');
  return accountId && pid && requestId && rest.length === 0 ? { accountId, pid, requestId } : null;
}

/**
 * 한 사람의 지금 대기 참여.
 * WAITING: 줄에 있다(number가 null이면 로비·묶음 결과 전). HOLD: 추가 검증 중이라 아직 차례가 없다.
 * ADMITTED: 이미 입장했다. GONE: 떠났거나 번호가 빠졌거나 기록이 없다
 */
export type Participation =
  | { readonly state: 'WAITING'; readonly requestId: string; readonly number: number | null; /** 추가 검증 통과 시각(그 뒤 15분을 준다) */ readonly passedAtMs?: number }
  | { readonly state: 'HOLD'; readonly requestId: string; readonly number: number }
  | { readonly state: 'ADMITTED' }
  | { readonly state: 'GONE' };

/** 사람 키 기록·번호·빠진 번호 비트·verify 값에서 지금 참여를 정한다(입장 확정 PRECHECK와 같은 규칙) */
export function participationOf(i: { admitted: boolean; held: HeldRecord | null; number: number | null; removed: boolean; verify: string | null }): Participation {
  if (i.admitted) return { state: 'ADMITTED' };
  // 취소 중 표지(LEAVING)는 값과 원래 기록이 다르다
  if (!i.held || i.held.value !== i.held.plain) return { state: 'GONE' };
  const { requestId } = i.held;
  if (i.number === null || !i.removed) return { state: 'WAITING', requestId, number: i.number };
  const m = /^([A-Z]+):(\d+)/.exec(i.verify ?? '');
  if (m?.[1] === 'VERIFYING') return { state: 'HOLD', requestId, number: i.number };
  if (m?.[1] === 'PASSED') return { state: 'WAITING', requestId, number: i.number, passedAtMs: Number(m[2]) };
  return { state: 'GONE' };
}

export interface TurnAlertStore {
  participation(eventId: string, pid: string): Promise<Participation>;
  /** 신청을 넣는다(같은 멤버면 그대로). 번호를 모르면 0이다. 수명은 더 늦은 쪽으로만 늘린다 */
  add(i: { eventId: string; entry: TurnAlertEntry; number: number | null; expireAtMs: number }): Promise<void>;
  size(eventId: string): Promise<number>;
  /** 이번 바퀴에 그 회차를 맡을 파드 하나를 고른다 */
  lock(eventId: string, ttlMs: number): Promise<boolean>;
  /** 로비나 묶음 결과가 게시됐는가(그 전에는 번호 없는 신청을 볼 까닭이 없다) */
  published(eventId: string): Promise<boolean>;
  /** 번호 없는 신청(점수 0) */
  unnumbered(eventId: string, offset: number, limit: number): Promise<TurnAlertEntry[]>;
  /** 번호가 maxNumber 이하인 신청을 번호 순으로 */
  due(eventId: string, maxNumber: number, offset: number, limit: number): Promise<TurnAlertEntry[]>;
  setNumber(eventId: string, entry: TurnAlertEntry, number: number): Promise<void>;
  remove(eventId: string, entries: readonly TurnAlertEntry[]): Promise<void>;
  /** 매진·판매 종료: 그 회차의 신청을 모두 지운다 */
  clear(eventId: string): Promise<void>;
  /** 차례가 온 시각(serving_log). 모르면 undefined */
  turnAt(eventId: string, number: number): Promise<number | undefined>;
}

export interface TurnAlert {
  readonly accountId: string;
  readonly queueEntryId: string;
  /** 알림이 쓸모 있는 끝(밀리초) */
  readonly validUntilMs: number;
}
/** core-svc notify로 넘긴다(core.proto TurnAlertService). 실패하면 던지고 신청은 남아 다음 바퀴가 다시 본다 */
export interface TurnAlertSender {
  send(eventId: string, alerts: readonly TurnAlert[]): Promise<void>;
}

/** handed: core로 넘김, late: 차례 뒤 15분이 지나 버림, gone: 이미 입장·취소·번호 빠짐, failed: 넘기지 못함(다시 본다) */
export type TurnAlertResult = 'handed' | 'late' | 'gone' | 'failed';
export interface TurnAlertSignals {
  count(result: TurnAlertResult, n: number): void;
}
export const noTurnAlertSignals: TurnAlertSignals = { count: () => undefined };
