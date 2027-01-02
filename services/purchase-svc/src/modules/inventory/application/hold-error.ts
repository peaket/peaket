// 좌석 홀드 업무 오류와 HTTP 문제 상세(RFC 9457) 대응표(openapi POST /v1/events/{eventId}/holds, docs/features/seat-hold.md §3~§5, BUILD_ORDER PRF-130 ①).
// 쓰임새(HoldSeats)는 HoldError를 던지고, 받는 층이 throwHoldProblem으로 바꿔 던진다.
import { ForbiddenException } from '@nestjs/common';
import { COOKIE_CHALLENGE, ProblemError, type ProblemInit, RequestValidationError } from '@peaket/platform';
import { ADMISSION_KEYS_RETRY_AFTER_SEC, ADMISSION_KEYS_UNAVAILABLE_PROBLEM } from '../domain/admission-token.js';
import { SEAT_STORE_RETRY_AFTER_SEC, SEAT_STORE_UNAVAILABLE_PROBLEM, type SeatStoreUnavailable, type SeatStoreUnavailableReason } from '../domain/hold.js';

/** 응답 머리를 다는 곳(FastifyReply가 이 모양이다. 유스케이스 층은 웹 서버 형을 가져오지 않는다) */
export interface ReplyHeaders {
  header(name: string, value: string): unknown;
}

export type HoldErrorCode =
  /** 구매 세션이 없거나 끝났거나 다른 계정의 것(인증 훅을 지난 뒤 사라진 경우) */
  | 'SESSION_NOT_FOUND'
  /** 구매 세션에 적힌 회차가 주소의 회차와 다르다(S-T28 ③) */
  | 'EVENT_MISMATCH'
  /** 본문에 auto(자동 배정 희망 조건)가 있다. 자동 배정을 조립하지 않은 경우 */
  | 'AUTO_NOT_SUPPORTED'
  /** 좌석을 직접 고르는 회차(seatAssignment PICK)에 auto를 보냈다 */
  | 'AUTO_NOT_FOR_EVENT'
  /** 자동 배정 회차(seatAssignment AUTO)에서 좌석을 골라 잡거나 더하려 했다(POL-035) */
  | 'PICK_NOT_FOR_EVENT'
  /** 본문에 seatIds와 auto가 함께 있다 */
  | 'AUTO_AND_SEATS'
  /** auto의 등급이 그 공연 판에 없다 */
  | 'AUTO_TIER_UNKNOWN'
  /** auto의 조합 규칙 위반(같은 등급 중복·휠체어석 없는 등급) */
  | 'AUTO_CONDITION_INVALID'
  /** auto 후보를 모두 찾지 못했다(아무 좌석도 잡지 않았다) */
  | 'MANUAL_SELECTION_REQUIRED'
  /** 본문에 seatIds도 auto도 없다 */
  | 'SEATS_REQUIRED'
  /** 좌석맵 판에 없는 좌석·다른 회차의 좌석·판매 제외석·같은 좌석 두 번(S-T30, seat-hold.md §3 '좌석 ID 확인') */
  | 'INVALID_SEAT'
  /** 판매 종료(주입 Clock의 지금 ≥ 판매 종료 시각, ADR-0064) */
  | 'SALE_ENDED'
  /** 좌석 저장소가 준비되지 않음: 세대 키 없음(NOT_READY) 또는 그 회차의 좌석맵 판이 없음 */
  | 'NOT_READY'
  /** 좌석 Redis 일시 장애 또는 메모리 부족(SeatStoreUnavailable, 까닭은 details.storeReason) */
  | 'STORE_UNAVAILABLE'
  /** 좌석 Redis를 부르기 전 남은 시간이 SEAT_CALL_MIN_REMAINING_MS(5ms) 미만(guidelines §5, BUILD_ORDER PRF-135) */
  | 'DEADLINE_EXCEEDED'
  /** 같은 멱등 키에 다른 좌석 선택(지문이 다름) */
  | 'IDEM_REUSED'
  /** 판매 일시정지(명령 3) 또는 판매 중지(ADR-0123) */
  | 'PAUSED'
  /** 다른 사람이 잡은 좌석이 섞였다 */
  | 'CONFLICT'
  /** 같은 계정이 방금 놓은 좌석(30초 [가정]) */
  | 'REHOLD_WAIT'
  /** 보유 수 + 좌석 수 > 1인 한도 */
  | 'QUOTA_EXCEEDED'
  /** 판매 정책 규칙이 이 요청(명단 키·등급·매수·지금 시각)을 거부한다(403 sale-policy-denied, BAT-051) */
  | 'SALE_POLICY_DENIED'
  /** GET 홀드의 입장 토큰이 맞지 않음(BUILD_ORDER HOT-070) */
  | 'ADMISSION_INVALID'
  /** 입장 토큰 공개키 묶음을 한 번도 받지 못해 서명을 확인할 수 없다(503 dependency-unavailable, docs/features/seat-hold.md §2 '입장 토큰 공개키 묶음 주기 읽기', BAT-057) */
  | 'ADMISSION_KEYS_UNAVAILABLE'
  /** 그 구매 세션의 홀드가 아니거나 끝났다(BOLA 방지로 남의 것·없는 것과 같은 답) */
  | 'HOLD_NOT_FOUND'
  /** 두 번째 연장 */
  | 'HOLD_ALREADY_EXTENDED'
  /** 결제 접수 뒤 묶인 홀드(ADR-0254 결정 7) */
  | 'HOLD_IN_PAYMENT';

export interface HoldErrorDetails {
  /** REHOLD_WAIT: 아직 다시 잡을 수 없는 좌석 ID(요청 좌석 차례) */
  recentlyReleasedSeats?: string[];
  /** REHOLD_WAIT: 그 좌석을 모두 다시 잡을 수 있게 되는 시각(epoch ms) */
  reholdAvailableAtMs?: number;
  /**
   * STORE_UNAVAILABLE: 저장소가 준 까닭(SeatStoreUnavailable.reason, BUILD_ORDER PRF-135). 'oom'이어도 응답(503 본문·Retry-After)은 같다.
   * 응답 본문·머리와 정규 로그 줄에는 싣지 않는다(플랫폼 정규 로그 줄에 그 칸이 없다, 추천 적용 2026-11-04). 지표(seat_lua_errors_total code OOM, HoldSeats)와
   * 받는 층의 서비스 로그 한 줄({ seatStoreReason: 'oom' })에만 남는다
   */
  storeReason?: SeatStoreUnavailableReason;
  /** SALE_POLICY_DENIED: 규칙이 돌려준 사유(PRESALE_ONLY·GRADE_NOT_ON_SALE). 응답 확장 칸 reason에 싣는다 */
  reason?: string;
  cause?: unknown;
}

export class HoldError extends Error {
  constructor(
    readonly code: HoldErrorCode,
    message: string,
    readonly details: HoldErrorDetails = {},
  ) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'HoldError';
  }
}

/** 대응표 한 줄: 오류 이름, 고정 detail(auto 400의 '좌석 지정만 받는다'), Retry-After 초, 정상 분기 표시(businessRejections로 센다) */
export type HoldProblemSpec = Pick<ProblemInit, 'type' | 'detail' | 'retryAfterSeconds' | 'normalBranch'>;

/** 이름 붙은 오류로 내지 않는 까닭. 던지는 함수가 이름 없는 403과 요청 검사 실패로 낸다 */
type NamelessHoldError = 'EVENT_MISMATCH' | 'SEATS_REQUIRED';

/**
 * 결과 → HTTP 문제 상세 대응표(결정 목록 2026-11-04의 상태 코드·problem 이름).
 * 401은 플랫폼 구매 요청 확인의 no_session 거절과 같은 본문(purchase-session-ended)에 WWW-Authenticate(COOKIE_CHALLENGE)를 싣는다(ADR-0194 결정 3, BUILD_ORDER PRF-192).
 * 표에 없는 둘: EVENT_MISMATCH는 게이트웨이의 회차 대조 403과 같은 이름 없는 403(about:blank), SEATS_REQUIRED는 요청 검사 실패(400 validation-failed)다(guidelines §2).
 */
export const HOLD_PROBLEMS: Readonly<Record<Exclude<HoldErrorCode, NamelessHoldError>, HoldProblemSpec>> = {
  SESSION_NOT_FOUND: { type: 'purchase-session-ended' },
  AUTO_NOT_SUPPORTED: { type: 'auto-assign-not-supported', detail: '지금은 좌석 지정(seatIds)만 받습니다' },
  AUTO_NOT_FOR_EVENT: { type: 'auto-assign-not-supported', detail: '좌석을 직접 고르는 공연입니다' },
  PICK_NOT_FOR_EVENT: { type: 'auto-condition-invalid', detail: '좌석을 자동으로 배정하는 공연입니다. 좌석 대신 희망 조건(auto)을 보냅니다' },
  AUTO_AND_SEATS: { type: 'auto-condition-invalid', detail: 'seatIds와 auto 가운데 하나만 보냅니다' },
  AUTO_TIER_UNKNOWN: { type: 'auto-condition-invalid', detail: '그 공연에 없는 등급입니다' },
  AUTO_CONDITION_INVALID: { type: 'invalid-auto-condition' },
  MANUAL_SELECTION_REQUIRED: { type: 'manual-selection-required', normalBranch: true },
  INVALID_SEAT: { type: 'invalid-seat' },
  SALE_ENDED: { type: 'sale-ended' },
  NOT_READY: { ...SEAT_STORE_UNAVAILABLE_PROBLEM, retryAfterSeconds: SEAT_STORE_RETRY_AFTER_SEC },
  // 메모리 부족(storeReason 'oom')도 이 줄이다. 까닭은 로그·지표에만 둔다(BUILD_ORDER PRF-135)
  STORE_UNAVAILABLE: { ...SEAT_STORE_UNAVAILABLE_PROBLEM, retryAfterSeconds: SEAT_STORE_RETRY_AFTER_SEC },
  // 플랫폼 deadlineExceeded()와 같은 본문(guidelines §5. 게이트웨이 시간 초과도 504라 클라이언트가 보는 결과가 같다)
  DEADLINE_EXCEEDED: { type: 'deadline-exceeded' },
  IDEM_REUSED: { type: 'idempotency-key-reused' },
  PAUSED: { type: 'sale-paused' },
  // 내 좌석을 새 키로 다시 누른 경우도 있어 '다른 분이 먼저'가 아닌 중립 문구다(추천 적용 2026-11-04). 제목은 오류 목록과 같다(BUILD_ORDER PRF-192)
  CONFLICT: { type: 'seat-already-held', normalBranch: true },
  REHOLD_WAIT: { type: 'seat-recently-released', normalBranch: true },
  QUOTA_EXCEEDED: { type: 'purchase-limit-exceeded' },
  SALE_POLICY_DENIED: { type: 'sale-policy-denied' },
  ADMISSION_INVALID: { type: 'admission-token-invalid' },
  // 입장 토큰 공개키 묶음을 한 번도 받지 못했다(queue-svc에 닿지 못함). openapi의 이미 있는 이름이고 Retry-After 1초 [가정](seat-hold §2, ADR-0288 결정 7)
  ADMISSION_KEYS_UNAVAILABLE: { ...ADMISSION_KEYS_UNAVAILABLE_PROBLEM, retryAfterSeconds: ADMISSION_KEYS_RETRY_AFTER_SEC },
  HOLD_NOT_FOUND: { type: 'hold-not-found', normalBranch: true },
  HOLD_ALREADY_EXTENDED: { type: 'hold-already-extended', normalBranch: true },
  HOLD_IN_PAYMENT: { type: 'hold-in-payment', normalBranch: true },
};

/**
 * 저장소의 SeatStoreUnavailable을 STORE_UNAVAILABLE HoldError로 바꾼다(BUILD_ORDER PRF-135).
 * 결과: code 'STORE_UNAVAILABLE', details.cause = err, details.storeReason = err.reason('unavailable' 또는 'oom'). 메시지는 까닭과 관계없이
 * '좌석 Redis를 잠시 쓸 수 없다'다. 대응표의 503 seat-store-unavailable + Retry-After 2초로 답하고(까닭 'oom'도 같은 응답), 던지지 않는다
 */
export function storeUnavailableError(err: SeatStoreUnavailable): HoldError {
  return new HoldError('STORE_UNAVAILABLE', '좌석 Redis를 잠시 쓸 수 없다', { cause: err, storeReason: err.reason });
}

/**
 * HoldError를 대응표대로 HTTP 오류로 바꿔 던진다(돌아오지 않는다).
 * - STORE_UNAVAILABLE의 details.storeReason은 응답에 싣지 않는다(본문·머리가 'unavailable'과 같다).
 * - DEADLINE_EXCEEDED는 이름 있는 줄(504 deadline-exceeded, Retry-After 없음)이다.
 * - 이름 있는 줄: ProblemError(type·status·title·detail·retryAfterSeconds·normalBranch, cause = e). REHOLD_WAIT는 확장 칸
 *   recentlyReleasedSeats(details 그대로)와 reholdAvailableAt(details.reholdAvailableAtMs의 ISO 8601 UTC 'Z', 밀리초 셋째 자리까지)를 싣는다.
 *   CONFLICT의 suggestedSeats는 추천 규칙이 [보완]이라 아직 싣지 않는다.
 * - SESSION_NOT_FOUND: reply에 WWW-Authenticate: Cookie realm="peaket"을 달고 이름 있는 줄(401 purchase-session-ended)로 던진다.
 * - EVENT_MISMATCH: Nest ForbiddenException. SEATS_REQUIRED: 플랫폼 RequestValidationError.
 * 어느 경우든 응답의 Cache-Control은 받는 층이 이미 no-store로 달았다.
 */
export function throwHoldProblem(e: HoldError, reply: ReplyHeaders): never {
  switch (e.code) {
    case 'SESSION_NOT_FOUND':
    case 'ADMISSION_INVALID':
      reply.header('www-authenticate', COOKIE_CHALLENGE);
      break;
    case 'EVENT_MISMATCH':
      throw new ForbiddenException();
    case 'SEATS_REQUIRED':
      throw new RequestValidationError('본문에 seatIds가 없다', [{ pointer: '#/seatIds', code: 'missing' }]);
    default:
      break;
  }
  const extensions: Record<string, unknown> = {};
  if (e.code === 'REHOLD_WAIT') {
    extensions.recentlyReleasedSeats = [...(e.details.recentlyReleasedSeats ?? [])];
    if (e.details.reholdAvailableAtMs !== undefined) extensions.reholdAvailableAt = new Date(e.details.reholdAvailableAtMs).toISOString();
  }
  if (e.code === 'SALE_POLICY_DENIED' && e.details.reason !== undefined) extensions.reason = e.details.reason;
  throw new ProblemError({ ...HOLD_PROBLEMS[e.code], ...(Object.keys(extensions).length > 0 ? { extensions } : {}), cause: e });
}
