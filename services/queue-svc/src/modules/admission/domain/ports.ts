// 입장 확정 컨텍스트의 포트: 입장 저장소(대기열 Redis), 우선 구매 권리 사본, 입장 토큰 서명, 지표.
import type { AdmitResult, Claim, LobbySeat, Precheck } from './admission.js';
import type { BookingRestrictionApply, BookingRestrictionCopy } from './booking-restriction.js';
import type { PriorityGrantCopy, PriorityGrantSetInput } from './priority-grant.js';

export const ADMISSION_STORE = Symbol('queue.AdmissionStore');
/**
 * 입장 확정(§6, ADR-0183): ① 회차 슬롯 확인 → ② 사람 슬롯 q:adm → ③ 회차 슬롯 입장 → ④ 사람 슬롯 마무리.
 * 사람 키(q:adm·q:dup)와 회차 키는 해시 슬롯이 달라 한 Lua로 묶지 못한다. 이름은 명세 specs/queue.qnt의 admit을 나눈 것이다
 */
export interface AdmissionStore {
  /**
   * ① 읽기만: 판매 상태, 빠진 번호·추가 검증(VERIFYING이면 VERIFYING, PASSED면 받음, BLOCKED면 removeReason을 단 REMOVED), 건너뛴 구간 세대, 차례 전,
   * 차례 시각과 유예 graceMs(차례와 통과 가운데 늦은 때부터, 곧 입장 대기열에 있거나 이 대기표의 자리가 살아 있으면 세지 않음)
   */
  precheck(i: { eventId: string; seq: number; gen: number; ticketHash: string; graceMs: number }): Promise<Precheck>;
  /** ② q:adm이 비었으면 {해시}:{요청 표지}로 채운다(수명 = 판매 종료). 같은 대기표면 SAME, 다른 대기표면 DUP */
  claim(i: { pid: string; eventId: string; ticketHash: string; nonce: string; expireAtMs: number }): Promise<Claim>;
  /**
   * ③ 이 대기표의 살아 있는 자리(slot_of)가 있으면 같은 jti를 다시 준다(again, 첫 사용 기한을 지금부터로 올림). 아니면 빈자리(지금 목표 − 만료 전 자리) >
   * soon에서 내 앞 번호 수일 때 freshJti로 자리를 잡고, 아니면 곧 입장 대기열에 넣는다. 처음 요청은 번호마다 한 번(req 비트) 그 번호를 부른 전진에 센다
   */
  admit(i: {
    eventId: string;
    seq: number;
    ticketHash: string;
    freshJti: string;
    /** 처음 요청을 셀 전진을 고르는 차례 시각 칸(없으면 세지 않음) */
    turnAtMs?: number;
    /** 건너뛴 구간 안의 옛 세대 번호(처음 요청을 세지 않는다) */
    skipped: boolean;
    /** 회차 키 수명(판매 종료 + 1일)과 곧 입장 키 수명(판매 종료) */
    keepUntilMs: number;
    soonExpireAtMs: number;
    /** 입장 토큰 `lst`의 후보 명단 키와 계정 ID(설정이 틀리면 넘기지 않는다). ADMITTED일 때 그 계정이 든 키만 돌려준다 */
    eligibility?: { accountId: string; listKeys: readonly string[] };
  }): Promise<AdmitResult>;
  /**
   * 입장 토큰 `lst`의 후보 명단 키 가운데 이 계정이 든 키만 글자 차례·중복 없이 돌려준다(우선 구매 입장 GAT-135, ADR-0265 결정 7).
   * 후보는 candidateEligibilityLists가 만든 회차 해시 태그가 같은 키들이다. 없으면 빈 배열이다.
   */
  eligibilityLists(i: { eventId: string; accountId: string; listKeys: readonly string[] }): Promise<string[]>;
  /** ④ ADMITTED: q:adm이 없거나 같은 대기표면 이 요청의 표지로 다시 쓰고(없으면 수명 = 판매 종료) q:dup을 지운다. RELEASE: 값이 이 요청이 채운 그대로일 때만 지운다 */
  settle(i: { pid: string; eventId: string; ticketHash: string; outcome: 'ADMITTED' | 'RELEASE'; nonce: string; expireAtMs: number }): Promise<void>;
  /** 15분 만료: q:dup 값이 이 대기표의 {번호}:{세대}:로 시작하면 지운다(참가 토큰이면 dupPrefix로 준 LOBBY:{토큰 해시}:로). 이 회차에 입장한 적이 있는지(q:adm이 있는지)를 준다 */
  expire(i: { pid: string; eventId: string; seq: number; gen: number; dupPrefix?: string }): Promise<{ admittedBefore: boolean }>;
  /** 로비 셔플 결과 q:lobby:{토큰 해시}. 없으면 회차 슬롯의 pub:lobby와 참가자 목록을 본다. 게시 전 PENDING, 참가자인데 결과가 없으면 repair:lobby를 쓰고 REPAIRING, 참가자가 아니면 GONE */
  lobbySeat(i: { eventId: string; tokenHash: string; nowMs: number }): Promise<LobbySeat>;
  /**
   * 1인 1순번 위반으로 거절한 번호를 빠진 번호 비트맵에 켜고, 그 대기표의 verify 칸이 PASSED·VERIFYING이면 지운다(queue-admission §7, docs/data.md §5 경합 ④).
   * BLOCKED·ORPHAN과 다른 대기표의 칸은 두며, 지운 칸이 있으면 verifyCleared
   */
  markRemoved(i: { eventId: string; seq: number; ticketHash: string; expireAtMs: number }): Promise<{ verifyCleared: boolean }>;
  /** 구매 세션 시작: jti 자리가 남아 있을 때만 점수를 최대 체류 시각으로 올린다(ZADD XX GT). 바꿨으면 true */
  sessionStarted(i: { eventId: string; jti: string; maxStayUntilMs: number }): Promise<boolean>;
  /**
   * 입장 토큰 jti와 사람 슬롯(q:adm)을 잇는 표를 남긴다. 구매 세션이 끝났을 때 sessionEnded가 그 사람의 `이미 입장함` 기록을 지워
   * 같은 회차에 다시 줄 설 수 있게 한다(진행 중인 세션의 1인 1순번은 그대로 지킨다)
   */
  remember(i: { eventId: string; jti: string; ticketHash: string; pids: readonly string[]; seq: number }): Promise<void>;
  /** 구매 세션 종료: 자리를 빼고, 그 세션이 현재 입장이라면 사람 슬롯 q:adm도 지운다. 자리를 뺐으면 true */
  sessionEnded(i: { eventId: string; jti: string }): Promise<boolean>;
}

export const PRIORITY_GRANTS = Symbol('queue.PriorityGrantStore');
/** 우선 구매 권리 사본(`q:prio:{account}:E`, docs/data.md). 판 번호가 클 때만 바꾼다 */
export interface PriorityGrantStore {
  set(i: PriorityGrantSetInput): Promise<{ changed: boolean }>;
  /** 그 계정·회차의 사본. 권리 ID가 다르거나 망가졌으면 undefined */
  get(i: { accountId: string; eventId: string; grantId: string }): Promise<PriorityGrantCopy | undefined>;
}

export const BOOKING_RESTRICTIONS = Symbol('queue.BookingRestrictions');
/** 예매 제한 사본(`q:rst:{account}`). 입장 확정이 ACTIVE이고 끝 전이면 403 booking-restricted로 막는다 */
export interface BookingRestrictions {
  read(accountId: string): Promise<BookingRestrictionCopy | undefined>;
  /** 판 번호가 저장한 판보다 클 때만 반영한다. 반영했으면 changed true, 옛 판이면 false */
  apply(input: BookingRestrictionApply): Promise<{ changed: boolean }>;
}

export const PURCHASE_QUOTAS = Symbol('queue.PurchaseQuotas');
/** purchase-svc 1인 한도 확인. 입장 확정이 claim·admit으로 자리를 잡기 전에 부른다. 실패는 fail-open(좌석 홀드·판매 확정이 다시 막는다) */
export interface PurchaseQuotas {
  /** pids: 지금 pid와 옛 pid. 탈퇴한 앞 계정으로 산 수까지 보게 한다(ADR-0633) */
  check(input: { accountId: string; eventId: string; pids: readonly string[] }): Promise<{ exhausted: boolean; limit: number; used: number }>;
}

/** purchase-svc 한도 확인을 받지 못했다. 입장 확정은 이 오류를 fail-open으로 처리한다 */
export class PurchaseQuotaUnavailable extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PurchaseQuotaUnavailable';
  }
}

/** 입장 확정 규칙 값(조립에서 바꿀 수 있다. 시험은 기본값과 다른 값으로도 돈다) */
export const ADMISSION_POLICY = Symbol('queue.AdmissionPolicy');
export interface AdmissionPolicy {
  /** 차례(또는 추가 검증 통과) 뒤 입장 확정을 받는 시간(기본 TURN_GRACE_MS) */
  turnGraceMs?: number;
}

export const ADMISSION_TOKENS = Symbol('queue.AdmissionTokens');
/** 입장 토큰 서명(ES256, typ admission+jwt, aud purchase). exp = iat + 최대 체류 */
export interface AdmissionTokens {
  /** firstIssuedAtMs: 같은 jti를 다시 줄 때 첫 발급 시각. exp를 그 시각 + 최대 체류로 둔다(없으면 nowMs 기준). iat는 늘 nowMs다.
   * lists: 판매 자격 명단 키(그 계정이 든 것만). 있으면 클레임 `lst`에 싣는다(ADR-0265 결정 7)
   * priorityGrantId: 우선 구매 입장이면 클레임 `prio`에 싣는다(GAT-135, ADR-0171) */
  sign(c: {
    jti: string;
    accountId: string;
    sessionId: string;
    eventId: string;
    jny: string;
    nowMs: number;
    firstIssuedAtMs?: number;
    lists?: string[];
    priorityGrantId?: string;
  }): { token: string; expiresAtMs: number };
  /** 입장 확정 응답의 서버 ECDH 공개키(설정이 없으면 undefined, BOT-100) */
  serverEcdhPublicKey(): Record<string, string> | undefined;
  /**
   * 입장 토큰 공개키 묶음(GET /internal/jwks/admission.json, docs/features/queue-admission.md §6 '입장 토큰 공개키 묶음과 게이트웨이 확인', ADR-0288 결정 2):
   * 지금 키, 다음 키, 그리고 nowMs ≤ 옛 키 끝 시각일 때만 옛 키(peaket_until). 원소에 개인 성분은 없다
   */
  jwks(nowMs: number): { keys: AdmissionJwk[] };
}

/** 입장 토큰 공개키 묶음의 원소(공개 부분만). 옛 키 원소에만 peaket_until(끝 시각, 초 NumericDate)이 있다 */
export interface AdmissionJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  kid: string;
  alg: 'ES256';
  use: 'sig';
  peaket_until?: number;
}

export const ADMISSION_SIGNALS = Symbol('queue.AdmissionSignals');
/** 입장 확정 지표(docs/observability.md §5 대기 순서 신호·입장 루프 신호) */
export interface AdmissionSignals {
  /** 차례 전 입장(0건 불변식) */
  admittedBeforeTurn(): void;
  /** 차례가 온 뒤 입장 실패(user: 15분 만료, system: 차례 확인 뒤 저장소 일시 장애) */
  turnEntryFailed(cause: 'user' | 'system'): void;
  arrivalDelay(seconds: number): void;
  soonWait(seconds: number): void;
  etaError(ratio: number): void;
}

/** 지표를 버리는 구현(시험·지표를 달지 않은 조립) */
export const ADMISSION_COUNTS = Symbol('queue.AdmissionCounts');
/** 관제 1초 대기 집계(QueueAggregate, F-04-20)의 입장 확정·곧 입장 응답·빠진 번호 세기. 동기이고 던지지 않는다(관측은 업무 경로를 막지 않는다) */
export interface AdmissionCounts {
  admitted(eventId: string): void;
  soon(eventId: string): void;
  removed(eventId: string): void;
}
export const noAdmissionCounts: AdmissionCounts = { admitted: () => undefined, soon: () => undefined, removed: () => undefined };

export const ADMISSION_FUNNEL = Symbol('queue.AdmissionFunnel');
/**
 * 퍼널 단계 admitted 셈(docs/observability.md §5 '처리량 급감 신호', OPS-140). 처음 입장 확정이 정해질 때 한 번 센다.
 * 같은 대기표의 다시 부름·차례 전·실패는 세지 않는다. 동기이고 던지지 않는다(@peaket/platform FunnelStageSignals)
 */
export interface AdmissionFunnel {
  count(eventId: string, stage: 'admitted'): void;
}
export const noAdmissionFunnel: AdmissionFunnel = { count: () => undefined };

export const noSignals: AdmissionSignals = {
  admittedBeforeTurn: () => undefined,
  turnEntryFailed: () => undefined,
  arrivalDelay: () => undefined,
  soonWait: () => undefined,
  etaError: () => undefined,
};
