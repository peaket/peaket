// 좌석 홀드의 규칙 값과 타입(docs/features/seat-hold.md §3~§5, docs/data.md §3 좌석 키, BUILD_ORDER PRF-130 ①).
// 값의 출처: 홀드 TTL 7분(POL-012), 다시 잡기 30초 [가정](ADR-0161 결정 2), 좌석 수 1~10(openapi HoldRequest), 멱등 키 수명 = 홀드 TTL(guidelines §4, R-224).
import { createHash } from 'node:crypto';
import type { AutoAssignResult } from './auto.js';

/** 홀드 TTL 7분(POL-012). 홀드 Hash의 exp = heldAt + 이 값 */
export const HOLD_TTL_MS = 7 * 60_000;
/** 샤드 Pub/Sub 델타의 좌석 상태 값(docs/data.md §3 s:{event:E}:sec:{section}, docs/frontend.md §4.4.1): 1 = 다른 분 선택(홀드) */
export const SEAT_STATE_HELD = 1;
/** 샤드 Pub/Sub 델타의 좌석 상태 값 0 = 가능(해제·만료 Lua가 보낸다, docs/frontend.md §4.4.1) */
export const SEAT_STATE_AVAILABLE = 0;
/** 같은 계정이 방금 놓은 좌석을 다시 잡을 수 있을 때까지 30초 [가정](ADR-0161 결정 2). 해제·만료 Lua가 rel 점수로 쓴다(PRF-130 ①의 홀드 Lua는 읽기만) */
export const REHOLD_WAIT_MS = 30_000;
/** 요청 하나의 좌석 수 상한(openapi HoldRequest.seatIds maxItems) */
export const MAX_SEATS = 10;
/** 홀드 멱등 키 s:{event:E}:idem:{account}:{key}의 수명 7분(홀드 TTL과 같다, guidelines §4, R-224) */
export const IDEM_TTL_MS = HOLD_TTL_MS;
/** 회차 키(비트맵·홀드·보유 수·fence·expiry·epoch)의 수명 = 판매 종료 + 1일 [가정](docs/data.md §3) */
export const KEEP_AFTER_SALE_END_MS = 24 * 3600_000;
/** 좌석 저장소 503의 problem 이름과 제목. 홀드 응답 대응표(HOLD_PROBLEMS의 NOT_READY·STORE_UNAVAILABLE)와 구매 세션 확인 경로(StoredPurchaseSessions)가 같이 쓴다 */
export const SEAT_STORE_UNAVAILABLE_PROBLEM = { type: 'seat-store-unavailable', title: '좌석 정보를 잠시 쓸 수 없습니다' } as const;
/** 좌석 저장소 503(seat-store-unavailable)의 Retry-After 2초 [가정](ADR-0121) */
export const SEAT_STORE_RETRY_AFTER_SEC = 2;
/**
 * 요청 처리 중 좌석 Redis 호출 하나에 주는 마감의 상한(ms, guidelines §5, BUILD_ORDER PRF-135). 부를 때 마감 = min(남은 시간, 이 값).
 * 플랫폼 REDIS_CALL_DEADLINE_MS(100)와 같은 값이다
 */
export const SEAT_CALL_CAP_MS = 100;
/** 좌석 Redis를 부르기 전 남은 시간이 이보다 작으면 부르지 않고 504 deadline-exceeded로 끝낸다(5ms [가정], guidelines §5, BUILD_ORDER PRF-135) */
export const SEAT_CALL_MIN_REMAINING_MS = 5;

/** Redis 키의 해시 태그·구분자 안에 들어가는 값(회차 ID·계정 ID)의 모양. 받는 층이 이 모양만 넘긴다 */
export const KEY_PART = /^[A-Za-z0-9_-]{1,64}$/;
/** 좌석 ID의 모양(openapi HoldRequest.seatIds.items.pattern) */
export const SEAT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 좌석맵 판의 좌석 하나(좌석 ID를 비트맵 색인으로 바꾼 것, docs/data.md §3 좌석 키의 색인 뜻) */
export interface SeatRef {
  /** 좌석 ID(SEAT_ID_PATTERN) */
  seatId: string;
  /** 비트맵 색인(0부터, 회차 좌석 수 미만의 정수). 홀드 Hash s:{event:E}:hold:{색인}·만료 인덱스 멤버·Stream seatIdx */
  index: number;
  /** 구역 ID(Stream sectionId, HoldAttempt.sectionId) */
  sectionId: string;
  /** 구역 색인(0부터의 정수). secver의 칸 이름이고 샤드 Pub/Sub 채널 s:{event:E}:sec:{구역 색인}의 끝이다 */
  sectionIndex: number;
  /** 구역 안 거리(그 구역 seatIndexRange.from에서의 거리, 0 이상의 정수). 샤드 Pub/Sub 델타의 seatOffset */
  seatOffset: number;
  /** 등급 ID(Stream tierId, HoldAttempt.tierId) */
  tierId: string;
  /** 화면에 보이는 좌석 이름(판 파일의 선택 칸 label, 예 'A구역 3열 12'). 없으면 칸이 없다(BUILD_ORDER HOT-070) */
  label?: string;
  /** 입장 게이트 구역(좌석 값, 없으면 구역 값, docs/data.md 'ticket.gate_zone'). 판에 없으면 칸이 없다. 발권 때 티켓에 복사된다 */
  gateZone?: string;
  /** 휠체어석인가(판 파일의 선택 칸 wheelchair, BUILD_ORDER HOT-080). 없으면 보통 좌석이다 */
  wheelchair?: boolean;
  /** 시야 제한 좌석인가(판 문서의 선택 칸, ADR-0720). 없으면 보통 좌석이다 */
  restrictedView?: boolean;
  /** 구역 안 바로 앞 자리(seatOffset − 1)와 나란히 붙어 있지 않다(줄이 바뀌거나 통로가 있다, seat-layout.ts seatGapsOf). 없으면 붙어 있다. 자동 배정의 연석만 본다 */
  gapBefore?: true;
  /** 자동 배정이 먼저 주는 차례의 점수(낮을수록 먼저, @peaket/validation/auto-order). 판에 기준점이 없으면 칸이 없고 구역 차례대로 준다 */
  autoScore?: number;
}

/**
 * SeatStore.hold의 입력. 부르는 쪽(HoldSeats)이 다음을 맞춰 넘긴다(저장소는 다시 보지 않는다).
 * - eventId·accountId는 KEY_PART 모양이다.
 * - seats는 1~MAX_SEATS개이고 좌석 ID 오름차순(문자 코드 순)으로 정렬했으며 좌석 ID·색인이 겹치지 않는다.
 * - fingerprint는 holdFingerprint(seats의 좌석 ID)다.
 */
export interface HoldInput {
  eventId: string;
  /** 소유 계정(플랫폼 인증 가드가 정한 계정). quota:{account}·rel:{account}·idem:{account}:{key}의 계정 */
  accountId: string;
  /** 구매 세션 ID. 홀드 Hash의 psid이고 홀드 좌석 목록 키 s:{event:E}:holds:{jti}의 jti다 */
  purchaseSessionId: string;
  /** purchase-svc가 Lua 전에 만든 홀드 ID(UUIDv7) */
  holdId: string;
  /** 멱등 키(소문자 UUID v4, 플랫폼 @IdempotencyRequest의 key) */
  idempotencyKey: string;
  /** 요청 지문(holdFingerprint, SHA-256 소문자 hex 64자) */
  fingerprint: string;
  /** 잡을 좌석(위 정렬·겹침 규칙) */
  seats: readonly SeatRef[];
  /** 1인 한도(회차 설정, 예 2매, 최대 4매) */
  limit: number;
  /** 회차 키의 만료 시각(epoch ms) = 판매 종료 + KEEP_AFTER_SALE_END_MS. 키 수명이 이보다 짧거나 없을 때만 이 시각으로 건다. 1 이상의 안전한 정수가 아니면 아래 sessionKeepUntilMs와 같은 Error다 */
  keepUntilMs: number;
  /**
   * 구매 세션의 홀드 좌석 목록 키의 만료 시각(epoch ms) = 세션 최대 체류 + SESSION_KEY_GRACE_MS(세션 상태 키와 같다, ADR-0512). 목록 키에만 쓰고 거는 규칙은 keepUntilMs와 같다.
   * 저장소 시각 이하면 이미 끝난 세션이라 SESSION_ENDED다. 1 이상의 안전한 정수가 아니면 부르는 코드의 잘못이라 결과가 아니라 Error다(PEAKET_HOLD_ARGS, 자동 배정은 PEAKET_AUTO_ARGS)
   */
  sessionKeepUntilMs: number;
}

/** 잡은 홀드(처음 응답). OK와 IDEM_REPLAY가 같은 모양이다 */
export interface HeldHold {
  holdId: string;
  /**
   * 펜싱 토큰(양의 정수, 지금 시각으로 약 1.7e15 = 16자리, Number.MAX_SAFE_INTEGER 이하). 회차 안에서 엄격히 단조 증가한다.
   * Lua는 string.format('%.0f')의 10진 글로 돌려주고 어댑터가 Number로 바꾼다. 바꾼 값이 안전한 정수(Number.isSafeInteger)가 아니면 어댑터가 Error를 던진다
   */
  fencingToken: number;
  /** 잡은 시각(epoch ms) = floor(Redis TIME µs / 1000). 같은 홀드의 SeatEvent HELD occurredAt·HoldAttempt heldAt과 같다 */
  heldAtMs: number;
  /** 만료 시각(epoch ms) = heldAtMs + HOLD_TTL_MS */
  expiresAtMs: number;
}

/**
 * SeatStore.hold의 결과(홀드 Lua가 돌려주는 값을 그대로 옮긴 것). 검사는 아래 차례로 하고 앞이 걸리면 뒤는 보지 않는다.
 * OK가 아니면 아무것도 쓰지 않았다(전부 되거나 전부 안 된다).
 *
 * 1. NOT_READY: 세대 키 s:{event:E}:epoch의 epoch 칸이 없다(키가 없는 것 포함. 좌석 저장소가 준비되지 않음, 503 seat-store-unavailable)
 * 2. IDEM_REPLAY: 같은 계정·같은 멱등 키의 기록이 있고 지문이 같다. 처음 응답을 그대로 준다(좌석을 다시 보지 않고 쓰지 않는다, 201)
 *    IDEM_REUSED: 기록이 있는데 지문이 다르다(좌석을 보지 않는다, 422 idempotency-key-reused)
 * 3. PAUSED: ctl의 paused(회차 범위 판매 일시정지)·allPaused(전체 범위)·suspended(판매 중지) 가운데 하나라도 '1'(423 sale-paused).
 *    키나 칸이 없으면 정지가 아니다
 * 4. CONFLICT: 요청 좌석 가운데 비트가 1인 좌석이 있다. seatId는 seats 차례로 첫 충돌 좌석(409 seat-already-held)
 * 5. REHOLD_WAIT: 비트는 모두 0인데 rel:{account} 점수가 지금(Redis TIME)보다 큰 좌석이 있다. seatIds는 그런 좌석 모두(seats 차례),
 *    availableAtMs는 그 가운데 가장 늦은 점수(409 seat-recently-released). 경합(4)이 먼저다
 * 6. SESSION_ENDED: 구매 세션이 끝났다(홀드 좌석 목록에 end가 있거나 sessionKeepUntilMs가 저장소 시각 이하. 401 purchase-session-ended, ADR-0512)
 *    QUOTA_EXCEEDED: 지금 보유 수(키가 없으면 0) + 좌석 수 > limit(422 purchase-limit-exceeded). 끝난 세션이 먼저다
 * 7. OK: 썼다(쓰는 것은 SeatStore.hold의 설명). firstInSession은 이 구매 세션의 첫 홀드인가(목록의 첫 홀드 표시 fh를 이번에 처음 썼는가)
 *
 * 5와 6 사이에서 쓰기 전 지킴을 본다(추천 적용 2026-11-04). 걸리면 결과가 아니라 일시 장애가 아닌 Error를 던지고 아무것도 쓰지 않는다:
 * keepUntilMs가 저장소 시각(Lua는 TIME, 메모리는 Clock) 이하, 보유 수 값이 표준 10진 정수(isStandardInt: '0' 또는 첫 자리 1~9에 18자리 이하.
 * INCRBY가 받는 값이라 '007'·20자리·'-1'·'1e3'·' 5'·'0x10'·'1.5'·'' 모두 거절, A1)가 아님, fence 값이 10진 정수 글(^%d+$)이 아님(SET만 하는 값이라 앞 0은 받는다),
 * expiry(zset)·stream(stream)·secver(hash)·holds:{구매 세션}(hash)·hold:{색인}(hash) 키의 형이 틀림(키가 없으면 통과). 오류 글은 지난 keepUntil이 PEAKET_KEEP_UNTIL_PAST(꼴이 틀리면 PEAKET_HOLD_ARGS), 값·형이 PEAKET_CORRUPT_KEY다.
 * 토큰이 2^53 − 1을 넘는 것(PEAKET_FENCE_OVERFLOW)도 같은 방식이다.
 *
 * 덧붙인 지킴(PRF-130 리뷰 낮음 3, BUILD_ORDER PRF-135): 같은 자리(5와 6 사이)에서
 * secver의 바뀔 구역(요청 좌석의 구역 색인) 칸 값이 있는데 표준 10진 정수(HINCRBY가 받는 값, A1)가 아니면 PEAKET_CORRUPT_KEY {secver 키}다(칸이 없으면 통과, 0으로 본다).
 * 바뀌지 않을 구역의 칸은 보지 않는다. 메모리 구현은 secver 값의 String이 표준 10진 정수가 아니면(1.5·−1·NaN·'007') 같은 오류다
 */
export type HoldResult =
  | ({ kind: 'OK'; firstInSession: boolean } & HeldHold)
  | { kind: 'NOT_READY' }
  | ({ kind: 'IDEM_REPLAY' } & HeldHold)
  | { kind: 'IDEM_REUSED' }
  | { kind: 'PAUSED' }
  | { kind: 'CONFLICT'; seatId: string }
  | { kind: 'REHOLD_WAIT'; seatIds: string[]; availableAtMs: number }
  | { kind: 'SESSION_ENDED' }
  | { kind: 'QUOTA_EXCEEDED' };

/** SeatStore.replay의 입력: 멱등 범위(계정 × 키)와 이 요청의 지문(holdFingerprint) */
export interface ReplayInput {
  eventId: string;
  accountId: string;
  idempotencyKey: string;
  fingerprint: string;
}

/** 우선 구매 보류(GAT-135, docs/features/seat-hold.md §5). 구매 세션 없이 권리 하나가 좌석 하나를 잡는다 */
export interface PriorityHoldInput {
  readonly eventId: string;
  readonly accountId: string;
  readonly grantId: string;
  readonly seat: SeatRef;
  /** 권리 만료 시각(48시간과 입장 시작 가운데 이른 때) */
  readonly expiresAtMs: number;
  /** 회차 키의 만료 시각(판매 종료 + 1일). 보류 만료가 더 이르면 그 값을 쓴다 */
  readonly keepUntilMs: number;
}

/** SeatStore.holdPriority의 결과. OK가 아니면 아무것도 쓰지 않았다 */
export type PriorityHoldResult =
  | { readonly kind: 'OK'; readonly seatId: string; readonly fencingToken: number; readonly heldAtMs: number; readonly expiresAtMs: number }
  | { readonly kind: 'NOT_READY' }
  | { readonly kind: 'CONFLICT'; readonly seatId: string }
  | { readonly kind: 'EXPIRED' };

/** 우선 구매 보류 해제(GAT-135, 권리 회수·만료 회수). 좌석을 바로 돌려준다(방금 놓은 좌석 대기 없음) */
export interface PriorityReleaseInput {
  readonly eventId: string;
  readonly accountId: string;
  readonly grantId: string;
  readonly seat: SeatRef;
  /** 회차 키의 만료 시각(판매 종료 + 1일) */
  readonly keepUntilMs: number;
}

/** SeatStore.releasePriority의 결과. NOT_FOUND는 이미 풀렸거나 이 권리의 보류가 아니다 */
export type PriorityReleaseResult = { readonly kind: 'OK' } | { readonly kind: 'NOT_FOUND' } | { readonly kind: 'NOT_READY' } | { readonly kind: 'IN_USE' };

/**
 * SeatStore.replay의 결과. 같은 계정·같은 키의 살아 있는 기록이 같은 지문이면 처음 응답(IDEM_REPLAY), 다른 지문이면 IDEM_REUSED,
 * 기록이 없거나 수명(7분)이 지났으면 null이다
 */
export type ReplayResult = ({ kind: 'IDEM_REPLAY' } & HeldHold & { seatIndexes?: number[]; assignResult?: AutoAssignResult }) | { kind: 'IDEM_REUSED' } | null;

/**
 * SeatStoreUnavailable의 까닭. 응답(503 본문·머리)은 같고 지표(seat_lua_errors_total code OOM)·정규 로그 줄(seatStoreReason)에만 쓴다.
 * - unavailable: 일시 장애(platform isRedisUnavailable가 참: 마감 초과·끊김·클러스터 재구성)
 * - oom: 좌석 Redis 메모리 부족(platform isRedisOutOfMemory가 참, BUILD_ORDER PRF-135)
 */
export type SeatStoreUnavailableReason = 'unavailable' | 'oom';

/**
 * 좌석 Redis를 지금 쓸 수 없다(일시 장애 또는 메모리 부족). 받는 층이 503 seat-store-unavailable + Retry-After로 바꾼다.
 * 이때 쓰였는지는 모른다(일시 장애) 또는 아무것도 쓰지 않았다(메모리 부족은 스크립트를 시작하기 전에 거절된다).
 * @param cause 원래 오류
 * @param reason 까닭(기본 'unavailable')
 */
export class SeatStoreUnavailable extends Error {
  constructor(
    cause?: unknown,
    readonly reason: SeatStoreUnavailableReason = 'unavailable',
  ) {
    super('좌석 Redis를 잠시 쓸 수 없다', { cause });
    this.name = 'SeatStoreUnavailable';
  }
}

/**
 * 홀드 멱등 지문: 좌석 ID를 오름차순(문자 코드 순, Array.prototype.sort 기본. 좌석 ID는 ASCII라 바이트 순과 같다)으로 정렬해 LF('\n')로 이은
 * UTF-8 바이트의 SHA-256, 소문자 hex 64자. 좌석 선택만으로 만든다. 본문의 다른 칸(behavior·clientEphemeralPublicKey)과 회차는 넣지 않는다
 * (seat-hold.md §3 '멱등키'의 '지문', guidelines §4의 예외).
 * - 같은 좌석 집합이면 보낸 차례와 관계없이 같은 값이다(['B','A']와 ['A','B']가 같다).
 * - 입력 배열을 바꾸지 않는다.
 * - 빈 배열은 RangeError(홀드에는 좌석이 1개 이상 있다).
 * @param seatIds 좌석 ID들(SEAT_ID_PATTERN 모양, 겹침 없음)
 */
export function holdFingerprint(seatIds: readonly string[]): string {
  if (seatIds.length === 0) throw new RangeError('홀드 지문을 만들 좌석이 없다');
  return createHash('sha256').update([...seatIds].sort().join('\n'), 'utf8').digest('hex');
}

/**
 * 구매 세션의 홀드 좌석 목록 s:{event:E}:holds:{jti}의 h:{holdId} 칸(좌석 ID 쉼표 글)을 좌석 ID들로 나눈다(적힌 차례).
 * 비었거나, 좌석 ID 모양이 아닌 조각·빈 조각·같은 좌석이 있거나, MAX_SEATS를 넘으면 망가진 칸이라 undefined다
 */
export function parseHeldSeatIds(text: string): string[] | undefined {
  const ids = text.split(',');
  const broken = ids.length > MAX_SEATS || ids.some((s) => !SEAT_ID_PATTERN.test(s)) || new Set(ids).size !== ids.length;
  return broken ? undefined : ids;
}

/** parseHeldSeatIds와 같되 망가진 칸이면 Error다(없는 홀드 NOT_FOUND로 숨기지 않는다). 오류 글에 칸 값을 싣지 않는다 */
export function heldSeatIdsOf(text: string): string[] {
  const ids = parseHeldSeatIds(text);
  if (!ids) throw new Error('구매 세션의 홀드 좌석 목록 칸(h:{holdId})이 망가졌다');
  return ids;
}
