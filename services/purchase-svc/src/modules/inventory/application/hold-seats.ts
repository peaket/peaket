// 좌석 홀드 쓰임새(docs/features/seat-hold.md §3~§5, openapi POST /v1/events/{eventId}/holds, BUILD_ORDER PRF-130 ①).
// 받는 층(HoldsController)이 신원·멱등 키 형식·구매 요청 서명·본문 모양을 확인한 뒤 부른다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, type Deadline, HOT_PATH_METRICS, type HotPathMetrics, type HotPathOutcome, timeHotPath, timeHotPathSync, uuidv7 } from '@peaket/platform';
import { type DenyReason, entryGate, evaluateSalePolicy } from '@peaket/validation/sale-policy';
import {
  type HeldHold,
  type HoldResult,
  holdFingerprint,
  KEEP_AFTER_SALE_END_MS,
  KEY_PART,
  type ReplayResult,
  SEAT_CALL_CAP_MS,
  SEAT_CALL_MIN_REMAINING_MS,
  type SeatRef,
  SeatStoreUnavailable,
} from '../domain/hold.js';
import { holdSeatsView } from '../domain/hold-lifecycle.js';
import { type AutoAssignResult, type AutoCondition, AUTO_CANDIDATE_PAGE, AUTO_CURSOR_PAGES, AUTO_LEFTOVER_PAGES, autoConditionProblem, autoFingerprint, type AutoCandidateGroup, type AutoHoldResult, leftoverPicks } from '../domain/auto.js';
import { seatLuaErrorOf } from '../domain/lua-errors.js';
import {
  HOLD_ATTEMPTS,
  HOLD_FUNNEL,
  type HoldAttemptRecord,
  type HoldAttemptResult,
  type HoldAttempts,
  type HoldFunnel,
  noSeatSignals,
  PURCHASE_SESSIONS,
  type PurchaseSessions,
  type ResolvedPurchaseSessionInfo,
  SEAT_MAP,
  SEAT_MAP_AUTO,
  SEAT_SIGNALS,
  SEAT_STORE,
  type EventSeatConfig,
  type SeatCallOptions,
  type SeatMap,
  type SeatMapAuto,
  type SeatSignals,
  type SeatStore,
} from '../domain/ports.js';
import { SESSION_KEY_GRACE_MS } from '../domain/purchase-session.js';
import { SaleConfigUnavailable } from '../domain/sale-config.js';
import { HoldError, type HoldErrorCode, type HoldErrorDetails, storeUnavailableError } from './hold-error.js';
import { SEAT_BEHAVIOR, type SeatBehaviorReporter } from './seat-behavior.js';
import { pidsOf, PRIOR_PURCHASES, type PriorPurchaseCounts } from '../domain/withdrawn-buyer.js';

/** 경로 스키마가 확인한 본문에서 쓰임새가 보는 칸(clientEphemeralPublicKey는 PRF-130 ①에서 보지 않고 버린다) */
export interface HoldBody {
  /** 직접 선택 좌석 ID(1~10개, 겹침 없음, 좌석 ID 모양은 경로 스키마가 확인했다) */
  seatIds?: readonly string[];
  /** 자동 배정 희망 조건(모양은 경로 스키마가 확인했다, BUILD_ORDER HOT-080) */
  auto?: AutoCondition;
  /** 좌석 화면 행동 요약(모양은 경로 스키마가 확인했다. 홀드 판정에 쓰지 않는다, BUILD_ORDER BOT-055) */
  behavior?: Record<string, unknown>;
}

export interface HoldCommand {
  /** 주소의 회차 ID(경로 스키마가 KEY_PART 모양을 확인했다) */
  eventId: string;
  /** 플랫폼 인증 가드가 정한 계정(Principal.accountId). 계정은 이것으로만 정한다 */
  accountId: string;
  /** 플랫폼 구매 요청 인증 훅이 확인한 구매 세션 참조(@CurrentPurchaseSession()) */
  purchaseSessionId: string;
  /**
   * 인증 훅이 이미 읽은 구매 세션(BAT-028). 있으면 sessions.get을 부르지 않고 이 값을 쓴다.
   * 계정·회차 대조와 최대 체류 경계는 #execute가 그대로 다시 본다. 없으면 기존처럼 sessions.get을 부른다.
   */
  session?: ResolvedPurchaseSessionInfo;
  /** 사람 식별값(Principal.pid). 없으면 행동 요약을 내지 않는다 */
  pid?: string;
  /** pid 키 전환 기간의 옛 사람 식별값(Principal.pidPrev) */
  pidPrev?: string;
  /** 입장 토큰 lst(판매 자격 명단 키). 받는 층이 모양을 확인해 넘긴다. 없으면 빈 배열 */
  lists?: readonly string[];
  /** 플랫폼 멱등 모듈이 형식을 확인한 키(@IdempotencyRequest().key, 소문자 UUID v4). 플랫폼의 requestHash는 쓰지 않는다 */
  idempotencyKey: string;
  body: HoldBody;
  /**
   * 이 요청의 남은 시간(platform currentDeadline(), guidelines §5, BUILD_ORDER PRF-135). 받는 층이 넘긴다.
   * 없으면 마감을 보지 않는다(504를 내지 않고 저장소 호출에 deadlineMs를 주지 않아 플랫폼 기본 100ms다)
   */
  deadline?: Deadline;
}

/** 201 응답 본문(openapi Hold) */
export interface HoldResponse {
  holdId: string;
  /** 잡은 좌석 ID(오름차순) */
  seatIds: string[];
  /** 만료 시각, ISO 8601 UTC('Z', 밀리초 셋째 자리까지) */
  expiresAt: string;
  /** 1회 연장을 아직 쓰지 않았다(새 홀드와 멱등 재생 모두 true). 세션 연장을 이미 썼으면 false다 */
  extendable: boolean;
  /** 예매 세션 TTL 만료 시각(ISO). 있으면 화면의 세션 타이머가 이 값으로 맞춘다 */
  sessionExpiresAt?: string;
  /** 펜싱 토큰(양의 안전한 정수, 지금 시각으로 16자리. openapi Hold.fencingToken integer) */
  fencingToken: number;
  /** 좌석 표시 값과 정가 합(가격이 없는 등급이 있으면 뺀다, BUILD_ORDER HOT-070) */
  seats?: { seatId: string; label: string; tierId: string; tierName?: string; price: number }[];
  totalAmount?: number;
  /** 자동 배정 결과 유형(직접 선택이면 없다, BUILD_ORDER HOT-080) */
  assignResult?: AutoAssignResult;
}

/** 시도 기록에서 배정 방식(직접 선택·자동 배정)마다 다른 칸. 기록할 때마다 그때의 값을 읽는다 */
interface AttemptParts {
  readonly seats: () => Pick<HoldAttemptRecord, 'mode' | 'seatIds' | 'tierId' | 'sectionId'>;
  readonly autoResult?: (result: HoldAttemptResult) => HoldAttemptRecord['autoResult'];
}

/** 구매 세션 확인을 지난 요청 하나 */
interface HoldTry {
  readonly c: HoldCommand;
  readonly session: ResolvedPurchaseSessionInfo;
  readonly record: (result: HoldAttemptResult, heldAtMs?: number, firstHeldInSession?: boolean) => void;
  /** ERROR를 남기고 던질 오류를 돌려준다 */
  readonly refuse: (code: HoldErrorCode, message: string, details?: HoldErrorDetails) => HoldError;
  /** 좌석 Redis를 부르기 바로 전의 마감 확인: 모자라면 504(시도 기록 ERROR), 있으면 그 호출의 선택값(마감이 없으면 undefined) */
  readonly callOptions: () => SeatCallOptions | undefined;
}

/** 자동 배정 요청이 지금까지 정한 것(시도 기록이 읽는다) */
interface AutoOutcome {
  chosen: SeatRef[];
  assignResult: AutoAssignResult | undefined;
  /** 수동 선택으로 넘긴 시도(409 manual-selection-required)면 참. 그 시도의 autoResult는 MANUAL_REQUIRED다 */
  manualRequired: boolean;
}

interface AutoTry extends HoldTry {
  readonly auto: AutoCondition;
  readonly outcome: AutoOutcome;
}

/** 자동 배정 찾기(이어 찾기·남은 자리) 한 번에 바뀌지 않는 값 */
interface AutoSearch {
  readonly config: EventSeatConfig;
  readonly groups: readonly AutoCandidateGroup[];
  readonly limit: number;
  readonly cursorField: string;
  readonly keepUntilMs: number;
}

/** 멱등 재생으로 처음 201을 찾는다. 기록이 없으면 undefined. config는 회차 설정을 읽었을 때만 있다 */
type ReplayRead = (config?: EventSeatConfig) => Promise<HoldResponse | undefined>;
type ReplayRecord = Extract<NonNullable<ReplayResult>, { kind: 'IDEM_REPLAY' }>;
/** 직접 선택과 자동 배정의 홀드 Lua가 똑같이 주는 거절 */
type SharedRefusalKind = 'NOT_READY' | 'IDEM_REUSED' | 'PAUSED' | 'SESSION_ENDED' | 'QUOTA_EXCEEDED';

const IDEM_REUSED_SEATS = '같은 멱등 키에 다른 좌석 선택이다';
const IDEM_REUSED_CONDITION = '같은 멱등 키에 다른 희망 조건이다';

/** 앱 쪽 거절보다 멱등 재생이 먼저다(guidelines §4): 처음 201이 있으면 그것을 주고, 없으면 ERROR를 남기고 그 거절을 던진다 */
async function replayOrRefuse(replay: ReplayRead, t: HoldTry, code: HoldErrorCode, message: string, details?: HoldErrorDetails): Promise<HoldResponse> {
  const replayed = await replay();
  if (replayed) return replayed;
  throw t.refuse(code, message, details);
}

/** 1인 한도 초과: LIMIT을 남기고 던질 오류를 돌려준다 */
function overLimit(t: HoldTry): HoldError {
  t.record('LIMIT');
  return new HoldError('QUOTA_EXCEEDED', '1인 한도를 넘는다');
}

@Injectable()
export class HoldSeats {
  /** 자동 배정 후보 목록 → 좌석 색인 표(목록 객체가 사라지면 함께 사라진다) */
  readonly #autoIndex = new WeakMap<object, Map<number, SeatRef>>();

  constructor(
    @Inject(SEAT_STORE) private readonly store: SeatStore,
    @Inject(SEAT_MAP) private readonly seatMap: SeatMap,
    @Inject(PURCHASE_SESSIONS) private readonly sessions: PurchaseSessions,
    @Inject(HOLD_ATTEMPTS) private readonly attempts: HoldAttempts,
    @Inject(CLOCK) private readonly clock: Clock,
    /** 좌석 Lua 지표(BUILD_ORDER PRF-135). 주입하지 않으면 버린다(noSeatSignals) */
    @Optional() @Inject(SEAT_SIGNALS) private readonly signals: SeatSignals = noSeatSignals,
    /** 좌석 화면 행동 요약(BUILD_ORDER BOT-055). 주입하지 않으면 내지 않는다 */
    @Optional() @Inject(SEAT_BEHAVIOR) private readonly seatBehavior?: SeatBehaviorReporter,
    /** 핫패스 구간 진단(BAT-027). 주입하지 않으면 계측하지 않는다 */
    @Optional() @Inject(HOT_PATH_METRICS) private readonly hotPath?: HotPathMetrics,
    /** 자동 배정 후보(BUILD_ORDER HOT-080). 주입하지 않으면 auto 요청을 400으로 거절한다 */
    @Optional() @Inject(SEAT_MAP_AUTO) private readonly autoMap?: SeatMapAuto,
    /** 퍼널 단계 first_hold 셈(OPS-140). 주입하지 않으면 세지 않는다 */
    @Optional() @Inject(HOLD_FUNNEL) private readonly funnel?: HoldFunnel,
    /** 탈퇴한 앞 계정으로 산 수(ADR-0633). 주입하지 않으면 잇지 않는다 */
    @Optional() @Inject(PRIOR_PURCHASES) private readonly prior?: PriorPurchaseCounts,
  ) {}

  /** 좌석 Redis 일시 장애(SeatStoreUnavailable)로 503을 낼 때: 미룸 지표 seat_hold_deferred_total{reason="store_unavailable"}을 올리고 503 오류를 돌려준다(PRF-143) */
  #deferred(err: SeatStoreUnavailable): HoldError {
    this.signals.holdDeferred?.('store_unavailable');
    return storeUnavailableError(err);
  }

  /**
   * 좌석 홀드 요청 하나를 계측하고 #execute로 넘긴다(BAT-027, HOT-462).
   * 전체 시간(hold.total)과 최종 결과(hold.outcomes)만 여기서 남기고, 구간 시간은 #execute 안에서 남긴다.
   */
  async execute(c: HoldCommand): Promise<HoldResponse> {
    const done = this.hotPath?.start('hold.total');
    try {
      const response = await this.#execute(c);
      this.hotPath?.outcome('ok');
      return response;
    } catch (err) {
      this.hotPath?.outcome(holdOutcomeOf(err));
      throw err;
    } finally {
      done?.();
    }
  }

  /**
   * 좌석을 잡고 201 본문을 돌려준다. 아니면 HoldError(application/hold-error.ts의 코드)를 던진다. 차례(앞이 걸리면 뒤는 하지 않는다):
   *
   * 1. 구매 세션: accountId가 KEY_PART 모양이 아니거나(Redis 키에 들어간다), sessions.get(purchaseSessionId)가 없거나, 그 계정이 accountId와 다르면
   *    SESSION_NOT_FOUND(401).
   *    세션의 회차가 eventId와 다르면 EVENT_MISMATCH(403). sessions.get이 SeatStoreUnavailable이면 STORE_UNAVAILABLE(503, 시도 기록 없음).
   * 2. 본문: auto가 있으면 AUTO_NOT_SUPPORTED(400, seatIds가 함께 있어도). seatIds가 없거나 비었으면 SEATS_REQUIRED(400).
   * 3. 회차 설정: seatMap.config(eventId)가 없으면 NOT_READY(503).
   * 4. 판매 종료: clock.now() ≥ saleEndsAtMs면 SALE_ENDED(410).
   * 5. 좌석 확인: seatIds를 seatMap.resolve로 바꾼다. undefined가 하나라도 있거나 같은 좌석 ID가 두 번 있으면 INVALID_SEAT(422).
   *    여기까지 걸리면 store.hold를 부르지 않는다(S-T30: Lua 호출 0, 좌석·보유 수·Stream 변화 0).
   *
   *    재생이 앱 쪽 거절보다 먼저다(추천 적용 2026-11-04, guidelines §4): 3(설정 없음 503)·4(판매 종료 410)·5(좌석맵에 없는 좌석 422)로 거절하려 할 때
   *    먼저 store.replay({ eventId, accountId, idempotencyKey, fingerprint: holdFingerprint(본문 seatIds) })를 한 번 부른다.
   *    같은 지문이면 처음 201을 그대로 돌려준다(seatIds는 정렬한 요청 좌석, 시도 기록 없음). 다른 지문이면 IDEM_REUSED(422, 시도 기록 ERROR).
   *    기록이 없으면(null) 원래 거절이다. replay가 SeatStoreUnavailable이면 STORE_UNAVAILABLE(503, ERROR).
   *    1의 401·403과 2의 400은 멱등 범위 밖이라 replay보다 앞이고, 거절하지 않는 정상 경로는 replay를 부르지 않는다(멱등은 홀드 Lua 안에서 본다).
   * 6. 저장소: 좌석을 좌석 ID 오름차순으로 정렬하고, holdId = uuidv7(clock), fingerprint = holdFingerprint(seatIds), limit = perAccountLimit,
   *    keepUntilMs = saleEndsAtMs + KEEP_AFTER_SALE_END_MS, sessionKeepUntilMs = 세션 최대 체류 + SESSION_KEY_GRACE_MS(모르면 keepUntilMs)로
   *    store.hold를 한 번 부른다(다시 시도하지 않는다). 구매 세션의 홀드 좌석 목록은 이 호출이 좌석과 함께 쓴다(ADR-0512). 홀드 뒤에 따로 부르는 저장소 호출은 없다.
   *    SeatStoreUnavailable이면 STORE_UNAVAILABLE(503, cause = 그 오류). 그 밖의 오류는 그대로 던진다.
   * 7. 결과: OK·IDEM_REPLAY → 201 본문(holdId·fencingToken·expiresAt은 저장소가 준 값, seatIds는 정렬한 요청 좌석, extendable true).
   *    NOT_READY → NOT_READY, IDEM_REUSED → IDEM_REUSED, PAUSED → PAUSED, CONFLICT → CONFLICT,
   *    REHOLD_WAIT → REHOLD_WAIT(details.recentlyReleasedSeats = 결과의 seatIds, reholdAvailableAtMs = availableAtMs), QUOTA_EXCEEDED → QUOTA_EXCEEDED,
   *    SESSION_ENDED(1의 확인 뒤에 세션이 끝났다) → SESSION_NOT_FOUND(401, 1과 같은 답).
   *
   * 시도 기록(attempts.record, S-T35·ADR-0171, seat-hold.md §3 '시도 하나의 내용'): 1의 구매 세션 확인을 지난 요청마다 정확히 한 번, 결과를 정한 뒤 남긴다.
   * 남기지 않는 것은 1의 401, 2의 400, 멱등 재생(IDEM_REPLAY, 처음 시도가 이미 남겼다)뿐이다.
   * result는 OK → HELD(heldAtMs = 결과의 heldAtMs), CONFLICT → CONFLICT, REHOLD_WAIT → RECENTLY_RELEASED, QUOTA_EXCEEDED → LIMIT이고,
   * 그 밖의 거절(EVENT_MISMATCH 403, NOT_READY·STORE_UNAVAILABLE 503, SALE_ENDED 410, INVALID_SEAT·IDEM_REUSED 422, PAUSED 423, 7의 SESSION_ENDED 401)은 ERROR(heldAtMs 없음)다.
   * 칸: eventId = 주소의 회차, accountId·purchaseSessionId, journeyId = 구매 세션의 것, mode PICK, seatIds = 본문 seatIds를 보낸 차례 그대로(없으면 빈 목록),
   * tierId·sectionId = 본문 첫 좌석을 seatMap.resolve로 찾았으면 그 좌석의 것(5 전에 거절했거나 첫 좌석이 판에 없으면 없음),
   * occurredAtMs = 결과를 정한 때의 clock.now(), latencyMs = execute 시작부터 그때까지의 clock.monotonicMs() 차이.
   *
   * 명세에서 모호했던 셋(추천 적용 2026-11-04):
   * - 회차가 달라 403이면 본문이 auto여도 ERROR 하나를 남긴다(구매 세션 확인을 지났고, 403이 본문 검사 400보다 먼저다).
   * - 저장소가 일시 장애가 아닌 오류(스크립트 오류 같은 버그)를 던지면 ERROR 하나를 남기고 그 오류를 바꾸지 않고 던진다.
   * - HoldAttempt의 firstHeldInSession(BUILD_ORDER PRF-137): 새로 잡은 홀드(OK)의 firstInSession을 HELD 시도 기록에 싣고, 참이면 퍼널 first_hold를 한 번 센다(OPS-140).
   *   멱등 재생(IDEM_REPLAY)과 거절에는 없다. Kafka·Avro 보내기는 adapters/kafka-hold-attempts.ts다(F-04-2).
   *
   * 요청 마감(BUILD_ORDER PRF-135, guidelines §5). c.deadline이 있을 때만 본다:
   * - 좌석 Redis를 부르기 바로 전(5의 store.replay와 6의 store.hold 각각)에 c.deadline.remainingMs() < SEAT_CALL_MIN_REMAINING_MS(5)이면 부르지 않고
   *   DEADLINE_EXCEEDED(504 deadline-exceeded, 시도 기록 ERROR). 그 요청에서 저장소 호출 수는 0이다(그 앞의 replay는 이미 불렀을 수 있다).
   * - 부를 때 둘째 인자로 { deadlineMs: max(1, floor(c.deadline.budgetFor(SEAT_CALL_CAP_MS))) }(= min(남은 시간, 100)을 내림한 정수, 1 이상)를 준다.
   *   c.deadline이 없으면 둘째 인자를 주지 않는다(undefined).
   * - 호출 도중 마감을 넘기면 저장소가 SeatStoreUnavailable을 던지므로 지금처럼 STORE_UNAVAILABLE(503)이다.
   * - 1·2(세션·본문)와 3·4(좌석맵 판·시계)는 좌석 Redis를 부르지 않으므로 마감을 보지 않는다.
   *
   * 메모리 부족(PRF-135): 저장소의 SeatStoreUnavailable은 까닭과 관계없이 STORE_UNAVAILABLE(503 seat-store-unavailable + Retry-After)이고
   * details.storeReason = 그 까닭(storeUnavailableError, cause = 그 오류). store.hold의 reason 'oom'이면 signals.luaError('hold', 'OOM')을 한 번 부른다.
   * reason 'unavailable'은 지표를 올리지 않는다.
   *
   * 좌석 Lua 지표(PRF-135, seat_lua_errors_total): store.hold의 결과가 NOT_READY면 signals.luaError('hold', 'NOT_READY'),
   * store.hold가 일시 장애가 아닌 오류를 던지면 signals.luaError('hold', seatLuaErrorOf(err).code)를 한 번 부르고 그 오류를 그대로 던진다(바꾸지 않는다.
   * 계정 ID가 든 키 이름을 지우는 것은 받는 층이다, HoldsController). 업무 거절(경합·한도·정지·멱등 키 재사용)과 성공은 올리지 않는다.
   * replay의 오류는 Lua 오류가 아니라 세지 않는다.
   *
   * 미룸 지표(BUILD_ORDER PRF-143, seat_hold_deferred_total{reason}): store.hold의 결과가 NOT_READY(세대 키 없음)면 signals.holdDeferred('not_ready'),
   * 구매 세션 읽기·replay·hold가 SeatStoreUnavailable이라 503(STORE_UNAVAILABLE)이면 signals.holdDeferred('store_unavailable')를 한 번 부른다.
   * 좌석맵 판이 없어 내는 3의 503(NOT_READY)은 세지 않는다(좌석 저장소가 아니라 판 문제다).
   */
  async #execute(c: HoldCommand): Promise<HoldResponse> {
    const started = this.clock.monotonicMs();

    // 1 구매 세션
    // 계정 ID는 Redis 키에 들어가므로 읽기 전에 모양부터 본다
    if (!KEY_PART.test(c.accountId)) throw new HoldError('SESSION_NOT_FOUND', '계정 ID 모양이 키 조각이 아니다');
    // 인증 훅이 세션을 넘겼으면 기다리지 않는다(핫패스)
    const session = this.#ownSession(c, c.session ?? (await this.#readSession(c.purchaseSessionId)));

    // 여기부터 결과마다 시도 하나를 남긴다(멱등 재생과 2의 400은 빼고)
    const requested = [...(c.body.seatIds ?? [])];
    let first: SeatRef | undefined;
    const t = this.#tryOf(c, session, started, {
      seats: () => ({ mode: 'PICK', seatIds: requested, ...(first ? { tierId: first.tierId, sectionId: first.sectionId } : {}) }),
    });
    if (session.eventId !== c.eventId) throw t.refuse('EVENT_MISMATCH', '구매 세션의 회차와 주소의 회차가 다르다');

    // 2 본문(기록 없음)
    if (c.body.auto !== undefined) {
      if (c.body.seatIds !== undefined) throw new HoldError('AUTO_AND_SEATS', 'seatIds와 auto 가운데 하나만 보낸다');
      return this.#executeAuto(c, session, started);
    }
    if (requested.length === 0) throw new HoldError('SEATS_REQUIRED', '본문에 seatIds가 없다');

    // 좌석 화면 행동 요약: 홀드 결과와 상관없이 세션마다 처음 것 하나만 낸다(기다리지 않는다, 판정에 쓰지 않는다)
    if (c.body.behavior !== undefined && c.pid !== undefined) this.seatBehavior?.report({ purchaseSessionId: c.purchaseSessionId, pid: c.pid, eventId: c.eventId, journeyId: session.journeyId, behavior: c.body.behavior });

    // 3 회차 설정, 4 판매 종료, 4′ 판매 정책 진입 판정
    const replay = (): Promise<HoldResponse | undefined> => this.#replayPick(t, requested);
    const entry = await this.#enterSale(t, replay, { assignment: 'AUTO', code: 'PICK_NOT_FOR_EVENT', message: '자동 배정 회차에 좌석을 골라 보냈다' });
    if ('replayed' in entry) return entry.replayed;
    const { config } = entry;

    // 5 좌석 확인(Lua 전에. 없는 좌석·다른 회차·판매 제외석·겹침)
    const refs = await timeHotPath(this.hotPath, 'hold.seat_resolve', () => this.seatMap.resolve(c.eventId, requested));
    first = refs[0];
    const seats = refs.filter((r): r is SeatRef => r !== undefined);
    if (seats.length !== requested.length || new Set(requested).size !== requested.length) {
      return replayOrRefuse(replay, t, 'INVALID_SEAT', '고를 수 없는 좌석이 있다');
    }

    // 5′ 판매 정책 평가(BAT-051, HOT-252): 등급별 규칙을 합쳐 거부와 1인 한도를 정한다. 거부면 아무 좌석도 잡지 않는다
    const policy = evaluateHoldPolicy(config, seats, c.lists ?? [], this.clock.now(), c.eventId);
    if (!policy.allowed) return replayOrRefuse(replay, t, 'SALE_POLICY_DENIED', '판매 정책이 이 좌석 선택을 거부한다', { reason: policy.reason });

    // 5″ 다시 가입한 사람이면 앞 계정으로 산 수를 한도에서 뺀다. 모자라면 좌석 Redis를 부르지 않는다
    const { limit, carried } = await this.#remainingLimit(c, policy.limit);
    if (carried && seats.length > limit) {
      const replayed = await replay();
      if (replayed) return replayed;
      throw overLimit(t);
    }

    // 6 저장소(한 번만)
    seats.sort((a, b) => byCodeUnit(a.seatId, b.seatId));
    const seatIds = seats.map((s) => s.seatId);
    const r = await this.#holdPicked(t, seats, seatIds, limit, config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS);

    // 7 결과
    switch (r.kind) {
      case 'OK':
      case 'IDEM_REPLAY':
        this.#recordHeld(t, r);
        return responseOf(r, seatIds, holdSeatsView(seats, config), undefined, session);
      case 'CONFLICT':
        t.record('CONFLICT');
        throw new HoldError('CONFLICT', `다른 사람이 잡은 좌석이 있다: ${r.seatId}`);
      case 'REHOLD_WAIT':
        t.record('RECENTLY_RELEASED');
        throw new HoldError('REHOLD_WAIT', '방금 놓은 좌석이 있다', { recentlyReleasedSeats: [...r.seatIds], reholdAvailableAtMs: r.availableAtMs });
      default:
        throw this.#refusalOf(t, r.kind, IDEM_REUSED_SEATS);
    }
  }

  /** 이 계정의 살아 있는 구매 세션인지 본다. 아니면 SESSION_NOT_FOUND(시도 기록 없음) */
  #ownSession(c: HoldCommand, session: ResolvedPurchaseSessionInfo | undefined): ResolvedPurchaseSessionInfo {
    if (!session || session.accountId !== c.accountId || this.#reached(session.maxStayUntilMs) || this.#reached(session.sessionExpiresAtMs)) {
      throw new HoldError('SESSION_NOT_FOUND', '구매 세션이 없거나 이 계정의 것이 아니다');
    }
    return session;
  }

  /** 이 사람이 더 살 수 있는 한도. 탈퇴한 앞 계정으로 산 수가 있으면 뺀다(ADR-0633) */
  async #remainingLimit(c: HoldCommand, policyLimit: number): Promise<{ limit: number; carried: boolean }> {
    const prior = (await this.prior?.countOf(c.eventId, pidsOf(c))) ?? 0;
    return { limit: policyLimit - prior, carried: prior > 0 };
  }

  async #readSession(purchaseSessionId: string): Promise<ResolvedPurchaseSessionInfo | undefined> {
    try {
      return await timeHotPath(this.hotPath, 'hold.session', () => this.sessions.get(purchaseSessionId));
    } catch (err) {
      // 구매 세션 저장소(좌석 Redis)의 일시 장애·메모리 부족도 503이다. 아직 시도 기록을 남기기 전이다(PRF-136 리뷰)
      if (err instanceof SeatStoreUnavailable) throw this.#deferred(err);
      throw err;
    }
  }

  /** 그 시각에 닿았나. 시각이 없으면 끝이 없다(시계도 읽지 않는다) */
  #reached(untilMs: number | undefined): boolean {
    return untilMs !== undefined && this.clock.now() >= untilMs;
  }

  /** 구매 세션을 확인한 요청 하나의 시도 기록·거절·마감 확인을 묶는다. 직접 선택과 자동 배정이 함께 쓴다 */
  #tryOf(c: HoldCommand, session: ResolvedPurchaseSessionInfo, started: number, of: AttemptParts): HoldTry {
    const record: HoldTry['record'] = (result, heldAtMs, firstHeldInSession) => {
      timeHotPathSync(this.hotPath, 'hold.attempts', () => {
        const autoResult = of.autoResult?.(result);
        this.attempts.record({
          eventId: c.eventId,
          accountId: c.accountId,
          purchaseSessionId: c.purchaseSessionId,
          journeyId: session.journeyId,
          ...of.seats(),
          result,
          ...(autoResult !== undefined ? { autoResult } : {}),
          ...(heldAtMs !== undefined ? { heldAtMs } : {}),
          ...(firstHeldInSession !== undefined ? { firstHeldInSession } : {}),
          occurredAtMs: this.clock.now(),
          latencyMs: Math.max(0, this.clock.monotonicMs() - started),
        });
      });
    };
    const refuse: HoldTry['refuse'] = (code, message, details) => {
      record('ERROR');
      return new HoldError(code, message, details);
    };
    const callOptions = (): SeatCallOptions | undefined => {
      const d = c.deadline;
      if (!d) return undefined;
      if (d.remainingMs() < SEAT_CALL_MIN_REMAINING_MS) throw refuse('DEADLINE_EXCEEDED', '남은 시간이 모자라 좌석 Redis를 부르지 않았다');
      return { deadlineMs: Math.max(1, Math.floor(d.budgetFor(SEAT_CALL_CAP_MS))) };
    };
    return { c, session, record, refuse, callOptions };
  }

  /**
   * 3 회차 설정 → 4 판매 종료(주입 시계) → 회차의 배정 방식 → 4′ 판매 정책 진입 판정(BAT-051, HOT-252).
   * 진입 판정은 등급·매수를 모르는 거친 거름이고, 정확한 판정은 좌석(직접 선택)이나 희망 등급(자동 배정)을 안 뒤 evaluateSalePolicy가 한다.
   * 거절하려 할 때 먼저 멱등 재생을 보고, 재생할 201이 있으면 replayed로 준다
   */
  async #enterSale(t: HoldTry, replay: ReplayRead, wrong: { assignment: 'AUTO' | 'PICK'; code: HoldErrorCode; message: string }): Promise<{ config: EventSeatConfig } | { replayed: HoldResponse }> {
    const { c } = t;
    let config: EventSeatConfig | undefined;
    try {
      config = await timeHotPath(this.hotPath, 'hold.seat_config', () => this.seatMap.config(c.eventId));
    } catch (err) {
      if (err instanceof SaleConfigUnavailable) throw t.refuse('NOT_READY', '회차 판매 설정을 읽지 못했다');
      throw err;
    }
    if (!config) return { replayed: await replayOrRefuse(replay, t, 'NOT_READY', '그 회차의 좌석맵 판이 없다') };
    const replayWithConfig: ReplayRead = () => replay(config);
    if (this.clock.now() >= config.saleEndsAtMs) return { replayed: await replayOrRefuse(replayWithConfig, t, 'SALE_ENDED', '판매 종료 뒤의 새 홀드다') };
    if (config.seatAssignment === wrong.assignment) return { replayed: await replayOrRefuse(replayWithConfig, t, wrong.code, wrong.message) };
    const gate = entryGate(config.salePolicy ?? [], { at: new Date(this.clock.now()), round: c.eventId, lists: c.lists ?? [] });
    if (!gate.allowed) return { replayed: await replayOrRefuse(replayWithConfig, t, 'SALE_POLICY_DENIED', '판매 정책이 이 입장을 거부한다', { reason: gate.reason }) };
    return { config };
  }

  /** 멱등 재생 읽기 한 번. 기록이 없으면 null, 지문이 다르면 422 IDEM_REUSED(ERROR)를 던진다 */
  async #replayRecord(t: HoldTry, fingerprintOf: () => string, reusedMessage: string): Promise<ReplayRecord | null> {
    const { c } = t;
    const opt = t.callOptions();
    let r: ReplayResult;
    try {
      r = await timeHotPath(this.hotPath, 'hold.replay', () =>
        this.store.replay({ eventId: c.eventId, accountId: c.accountId, idempotencyKey: c.idempotencyKey, fingerprint: fingerprintOf() }, opt),
      );
    } catch (err) {
      throw this.#storeFailure(t, err);
    }
    if (r !== null && r.kind === 'IDEM_REUSED') throw t.refuse('IDEM_REUSED', reusedMessage);
    return r;
  }

  /**
   * 앱 쪽 거절(3·4·5) 직전의 직접 선택 멱등 재생: 같은 지문이면 처음 201을 그대로 돌려주고(기록 없음),
   * 기록이 없으면 undefined를 돌려줘 부른 쪽이 원래 거절을 던진다
   */
  async #replayPick(t: HoldTry, requested: readonly string[]): Promise<HoldResponse | undefined> {
    const r = await this.#replayRecord(t, () => holdFingerprint(requested), IDEM_REUSED_SEATS);
    return r === null ? undefined : responseOf(r, sortedIds(requested), undefined, undefined, t.session);
  }

  /** 6 직접 선택 홀드 Lua 한 번. 장애는 지표를 올리고 503 또는 원래 오류로 던진다 */
  async #holdPicked(t: HoldTry, seats: SeatRef[], seatIds: readonly string[], limit: number, keepUntilMs: number): Promise<HoldResult> {
    const { c, session } = t;
    const opt = t.callOptions();
    try {
      return await timeHotPath(this.hotPath, 'hold.lua', () =>
        this.store.hold(
          {
            eventId: c.eventId,
            accountId: c.accountId,
            purchaseSessionId: c.purchaseSessionId,
            holdId: uuidv7(this.clock),
            idempotencyKey: c.idempotencyKey,
            fingerprint: holdFingerprint(seatIds),
            seats,
            limit,
            keepUntilMs,
            sessionKeepUntilMs: sessionKeepUntilOf(session, keepUntilMs),
          },
          opt,
        ),
      );
    } catch (err) {
      throw this.#holdLuaFailure(t, err);
    }
  }

  /** 좌석 저장소 읽기 실패: ERROR를 남기고 던질 오류를 돌려준다(일시 장애면 503, 그 밖은 그대로) */
  #storeFailure(t: HoldTry, err: unknown): unknown {
    t.record('ERROR');
    return err instanceof SeatStoreUnavailable ? this.#deferred(err) : err;
  }

  /** 홀드 Lua(직접 선택·자동 배정) 실패: #storeFailure에 좌석 Lua 지표를 더한다(일시 장애는 메모리 부족만 센다) */
  #holdLuaFailure(t: HoldTry, err: unknown): unknown {
    t.record('ERROR');
    if (err instanceof SeatStoreUnavailable) {
      if (err.reason === 'oom') this.signals.luaError('hold', 'OOM');
      return this.#deferred(err);
    }
    this.signals.luaError('hold', seatLuaErrorOf(err)?.code ?? 'OTHER');
    return err;
  }

  /** 새로 잡은 홀드(OK)만 HELD 시도를 남기고 세션의 첫 홀드를 센다. 멱등 재생은 처음 시도가 이미 남겼다 */
  #recordHeld(t: HoldTry, r: ({ kind: 'OK'; firstInSession: boolean } & HeldHold) | { kind: 'IDEM_REPLAY' }): void {
    if (r.kind !== 'OK') return;
    t.record('HELD', r.heldAtMs, r.firstInSession);
    if (r.firstInSession) this.funnel?.count(t.c.eventId, 'first_hold');
  }

  /** 직접 선택과 자동 배정의 홀드 Lua가 똑같이 주는 거절: 시도를 남기고 던질 오류를 돌려준다 */
  #refusalOf(t: HoldTry, kind: SharedRefusalKind, reusedMessage: string): HoldError {
    switch (kind) {
      case 'NOT_READY':
        this.signals.luaError('hold', 'NOT_READY');
        // 세대 키가 없어 503으로 미룬다(다시 만들기 RB-06 전·도중, PRF-143). 좌석맵 판이 없어 내는 3의 503은 세지 않는다
        this.signals.holdDeferred?.('not_ready');
        return t.refuse('NOT_READY', '세대 키가 없다(좌석 저장소가 준비되지 않음)');
      case 'IDEM_REUSED':
        return t.refuse('IDEM_REUSED', reusedMessage);
      case 'PAUSED':
        return t.refuse('PAUSED', '판매 정지 중이다');
      case 'SESSION_ENDED':
        return t.refuse('SESSION_NOT_FOUND', '좌석을 잡기 전에 구매 세션이 끝났다');
      case 'QUOTA_EXCEEDED':
        return overLimit(t);
    }
  }

  /**
   * 자동 배정 홀드(BUILD_ORDER HOT-080, docs/features/seat-hold.md §3 '자동 좌석 배정 모드').
   * 차례: 세션·본문 → 회차 설정·판매 종료 → 희망 조건 검사 → 후보 목록 → 커서부터 최대 32페이지 holdAuto(다음 후보를 모두 물었으면 끝) → 없으면 비트맵을 읽어 남은 자리 찾기(ADR-0522) → 없으면 409 manual-selection-required.
   * 앱 쪽 거절(설정 없음·판매 종료·후보 없음) 전에 멱등 재생을 먼저 본다(직접 선택과 같다).
   */
  async #executeAuto(c: HoldCommand, session: ResolvedPurchaseSessionInfo, started: number): Promise<HoldResponse> {
    const auto = c.body.auto;
    if (!auto) throw new HoldError('SEATS_REQUIRED', '본문에 auto가 없다');
    const t = this.#autoTryOf(c, session, started, auto);

    // 3 회차 설정, 4 판매 종료, 4′ 판매 정책 진입 판정
    const replayWith = (config: EventSeatConfig | undefined): Promise<HoldResponse | undefined> => this.#replayAuto(t, config);
    const entry = await this.#enterSale(t, replayWith, { assignment: 'PICK', code: 'AUTO_NOT_FOR_EVENT', message: '좌석을 직접 고르는 회차에 희망 조건을 보냈다' });
    if ('replayed' in entry) return entry.replayed;
    const { config } = entry;
    const replay = (): Promise<HoldResponse | undefined> => replayWith(config);

    // 5 희망 조건과 후보
    const autoMap = this.autoMap;
    if (!autoMap) throw t.refuse('AUTO_NOT_SUPPORTED', '자동 배정을 조립하지 않았다');
    const list = await timeHotPath(this.hotPath, 'hold.auto_candidates', () => autoMap.autoCandidates(c.eventId, auto));
    if (!list) return replayOrRefuse(replay, t, 'NOT_READY', '그 회차의 좌석맵 판이 없다');
    const policy = evaluateAutoPolicy(config, auto, c.lists ?? [], this.clock.now(), c.eventId);
    if (!policy.allowed) return replayOrRefuse(replay, t, 'SALE_POLICY_DENIED', '판매 정책이 이 희망 조건을 거부한다', { reason: policy.reason });
    const { limit } = await this.#remainingLimit(c, policy.limit);
    const problem = autoConditionProblem(auto, new Set(list.tiers), list.wheelchairSeats, limit);
    if (problem === 'UNKNOWN_TIER') throw new HoldError('AUTO_TIER_UNKNOWN', '희망 조건에 그 공연에 없는 등급이 있다');
    if (problem === 'SAME_TIER' || problem === 'NO_WHEELCHAIR_SEATS') throw t.refuse('AUTO_CONDITION_INVALID', '희망 조건 조합이 규칙에 맞지 않는다');
    if (problem === 'COUNT_OVER_LIMIT') throw overLimit(t);

    // 6 이어 찾기 → 6′ 남은 자리 찾기
    if (list.groups.length > 0) {
      const search: AutoSearch = { config, groups: list.groups, limit, cursorField: autoCursorField(auto), keepUntilMs: config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS };
      const held = (await this.#searchFromCursor(t, search)) ?? (await this.#searchLeftovers(t, search));
      if (held) return held;
    }

    // 7 후보가 없거나 모두 실패: 아무 좌석도 잡지 않았고, 수동 선택으로 넘긴다
    const replayed = await replay();
    if (replayed) return replayed;
    t.outcome.manualRequired = true;
    throw t.refuse('MANUAL_SELECTION_REQUIRED', '희망 조건에 맞는 좌석이 없다');
  }

  /**
   * 자동 배정 시도(mode AUTO, seatIds는 잡은 좌석 또는 실패 시 빈 목록).
   * tierId·sectionId는 잡은 첫 좌석의 것이고, 잡지 못했으면 tierId는 희망 1순위 등급(firstTierId)이다(F-04-2 구현 메모).
   * autoResult는 잡았으면 배정 결과 종류, 수동 선택으로 넘겼으면 MANUAL_REQUIRED, 그 밖의 거절은 없다(ADR-0357 결정 7)
   */
  #autoTryOf(c: HoldCommand, session: ResolvedPurchaseSessionInfo, started: number, auto: AutoCondition): AutoTry {
    const outcome: AutoOutcome = { chosen: [], assignResult: undefined, manualRequired: false };
    const t = this.#tryOf(c, session, started, {
      seats: () => {
        const [first] = outcome.chosen;
        return {
          mode: 'AUTO',
          seatIds: outcome.chosen.map((s) => s.seatId),
          ...(first ? { tierId: first.tierId, sectionId: first.sectionId } : { tierId: auto.firstTierId }),
        };
      },
      autoResult: (result) => {
        if (result === 'HELD') return outcome.assignResult;
        return outcome.manualRequired ? 'MANUAL_REQUIRED' : undefined;
      },
    });
    return { ...t, auto, outcome };
  }

  /** 자동 배정 멱등 재생: 같은 조건의 처음 201을 그대로 돌려준다. 좌석 색인은 지금 후보 목록에서 찾는다 */
  async #replayAuto(t: AutoTry, config: EventSeatConfig | undefined): Promise<HoldResponse | undefined> {
    const r = await this.#replayRecord(t, () => autoFingerprint(t.auto), IDEM_REUSED_CONDITION);
    if (r === null) return undefined;
    if (r.seatIndexes === undefined || r.assignResult === undefined) throw t.refuse('NOT_READY', '자동 배정 재생 기록에 좌석이 없다');
    const refs = await this.#autoSeatsOf(t.c.eventId, t.auto, r.seatIndexes);
    if (!refs) throw t.refuse('NOT_READY', '자동 배정 재생 좌석을 지금 판에서 찾지 못했다');
    t.outcome.chosen = refs;
    t.outcome.assignResult = r.assignResult;
    return autoResponseOf(r, refs, config, r.assignResult, t.session);
  }

  /**
   * 후보 묶음들(목록 차례)을 한 번 묻는다. first는 첫 묶음의 차례다. 잡았으면 응답, 모두 찼으면(NEXT) 다음 커서다. 그 밖의 답은 거절로 던진다.
   * 묶음이 띄엄띄엄이어도 Lua가 셈하는 다음 공유 커서가 실제로 잡은 묶음의 다음을 넘지 않는다
   */
  async #askAuto(t: AutoTry, search: AutoSearch, first: number, groups: readonly AutoCandidateGroup[]): Promise<HoldResponse | number> {
    const r = await this.#holdAuto(t, search, first, groups);
    switch (r.kind) {
      case 'OK':
      case 'IDEM_REPLAY': {
        const refs = await this.#autoSeatsOf(t.c.eventId, t.auto, r.seatIndexes);
        if (!refs) throw t.refuse('NOT_READY', '자동 배정 좌석을 지금 판에서 찾지 못했다');
        t.outcome.chosen = refs;
        t.outcome.assignResult = r.assignResult;
        this.#recordHeld(t, r);
        return autoResponseOf(r, refs, search.config, r.assignResult, t.session);
      }
      case 'NEXT':
        return r.nextCursor;
      default:
        throw this.#refusalOf(t, r.kind, IDEM_REUSED_CONDITION);
    }
  }

  /** 자동 배정 홀드 Lua 한 번. 장애 처리는 직접 선택(#holdPicked)과 같다 */
  async #holdAuto(t: AutoTry, search: AutoSearch, first: number, groups: readonly AutoCandidateGroup[]): Promise<AutoHoldResult> {
    const { c, session, auto } = t;
    const opt = t.callOptions();
    try {
      return await timeHotPath(this.hotPath, 'hold.auto', () =>
        this.store.holdAuto(
          {
            eventId: c.eventId,
            accountId: c.accountId,
            purchaseSessionId: c.purchaseSessionId,
            holdId: uuidv7(this.clock),
            idempotencyKey: c.idempotencyKey,
            fingerprint: autoFingerprint(auto),
            count: auto.count,
            groups,
            cursor: first,
            cursorField: search.cursorField,
            limit: search.limit,
            keepUntilMs: search.keepUntilMs,
            sessionKeepUntilMs: sessionKeepUntilOf(session, search.keepUntilMs),
          },
          opt,
        ),
      );
    } catch (err) {
      throw this.#holdLuaFailure(t, err);
    }
  }

  /** 6 커서부터 최대 32페이지를 찾는다(각 페이지는 최대 AUTO_CANDIDATE_PAGE 묶음). 다음 페이지의 묶음을 모두 이미 물었으면 그 전에 끝낸다. 못 잡았으면 undefined */
  async #searchFromCursor(t: AutoTry, search: AutoSearch): Promise<HoldResponse | undefined> {
    const { groups } = search;
    let cursor: number;
    try {
      cursor = await timeHotPath(this.hotPath, 'hold.auto_cursor', () => this.store.autoCursor(t.c.eventId, search.cursorField));
    } catch (err) {
      throw this.#storeFailure(t, err);
    }
    if (cursor >= groups.length) cursor = 0;
    // 공유 커서가 다음 자리를 건너뛰게 하므로 물은 수가 아니라 묶음의 차례를 기억한다
    const asked = new Set<number>();
    for (let page = 0; page < AUTO_CURSOR_PAGES; page++) {
      const pageGroups = groups.slice(cursor, cursor + AUTO_CANDIDATE_PAGE);
      const positions = pageGroups.map((_, i) => cursor + i);
      if (positions.every((p) => asked.has(p))) break;
      for (const p of positions) asked.add(p);
      const r = await this.#askAuto(t, search, cursor, pageGroups);
      if (typeof r !== 'number') return r;
      cursor = r % groups.length;
    }
    return undefined;
  }

  /**
   * 6′ 남은 자리 찾기(ADR-0522): 공유 커서가 지나간 빈자리를 비트맵에서 골라 묻는다. 그사이 빼앗겼으면 다시 읽는다. 못 잡았으면 undefined.
   * 이어 찾기에서 물은 묶음은 그 뒤에 풀렸을 수 있어 빼지 않고, 여기서 물은 묶음만 뺀다(방금 놓은 좌석처럼 비트는 비어도 Lua가 거절하는 묶음을 되풀이하지 않게)
   */
  async #searchLeftovers(t: AutoTry, search: AutoSearch): Promise<HoldResponse | undefined> {
    const retried = new Set<number>();
    for (let page = 0; page < AUTO_LEFTOVER_PAGES; page++) {
      const taken = await this.#takenSeats(t);
      const picks = leftoverPicks(search.groups, t.auto.count, taken, retried);
      if (picks.length === 0) break;
      for (const p of picks) retried.add(p.position);
      const r = await this.#askAuto(
        t,
        search,
        picks[0]!.position,
        picks.map((p) => p.group),
      );
      if (typeof r !== 'number') return r;
    }
    return undefined;
  }

  async #takenSeats(t: HoldTry): Promise<Uint8Array> {
    const opt = t.callOptions();
    try {
      return await timeHotPath(this.hotPath, 'hold.auto_leftover', () => this.store.takenSeats(t.c.eventId, opt));
    } catch (err) {
      throw this.#storeFailure(t, err);
    }
  }

  /** 자동 배정 재생·결과의 좌석 색인을 지금 후보 목록에서 찾는다(없으면 undefined) */
  async #autoSeatsOf(eventId: string, auto: AutoCondition, indexes: readonly number[]): Promise<SeatRef[] | undefined> {
    if (!this.autoMap) return undefined;
    const list = await this.autoMap.autoCandidates(eventId, auto);
    if (!list) return undefined;
    // 색인 표는 후보 목록마다 한 번만 만든다(15,000석이면 약 2ms라, 요청마다 만들면 이벤트 루프가 먼저 찬다). 목록은 판이 바뀌면 새 객체다
    let byIndex = this.#autoIndex.get(list);
    if (!byIndex) {
      byIndex = new Map<number, SeatRef>();
      for (const g of list.groups) for (const s of g.seats) byIndex.set(s.index, s);
      this.#autoIndex.set(list, byIndex);
    }
    const out: SeatRef[] = [];
    for (const i of indexes) {
      const s = byIndex.get(i);
      if (!s) return undefined;
      out.push(s);
    }
    return out;
  }
}

/** 판매 정책 평가 결과(허용이면 홀드 Lua·purchase_quota에 쓸 1인 한도) */
type PolicyDecision = { readonly allowed: true; readonly limit: number } | { readonly allowed: false; readonly reason: DenyReason };

/**
 * 직접 선택 홀드의 판매 정책 평가(BAT-051, HOT-252, seat-hold §4). 등급이 섞인 요청은 등급마다 같은 매수로 평가하고
 * 거부가 하나라도 있으면 그 사유로 거부한다. 한도는 등급별 결과 가운데 가장 작은 값이다(회차 한도를 넘지 않는다)
 */
function evaluateHoldPolicy(config: EventSeatConfig, seats: readonly SeatRef[], lists: readonly string[], atMs: number, round: string): PolicyDecision {
  return evaluateTierPolicies(
    config,
    seats.map((s) => s.tierId),
    seats.length,
    lists,
    atMs,
    round,
  );
}

/**
 * 자동 배정 홀드의 판매 정책 평가(BAT-051, HOT-252). 희망 등급(1·2순위)마다 같은 매수로 평가하고,
 * 하나라도 거부면 그 사유로 거부한다(2순위가 허용이어도 1순위 거부를 숨기지 않는다: 화면이 등급을 바꿔 다시 고른다).
 * 한도는 허용된 희망 등급 가운데 가장 작은 값이다
 */
function evaluateAutoPolicy(config: EventSeatConfig, auto: AutoCondition, lists: readonly string[], atMs: number, round: string): PolicyDecision {
  const tierIds = auto.secondTierId !== undefined ? [auto.firstTierId, auto.secondTierId] : [auto.firstTierId];
  return evaluateTierPolicies(config, tierIds, auto.count, lists, atMs, round);
}

/** 등급마다(겹침 없이 문자 코드 순) 같은 매수로 평가해 첫 거부의 사유나 가장 작은 한도를 준다. 규칙이 없으면 회차 한도다 */
function evaluateTierPolicies(config: EventSeatConfig, tierIds: readonly string[], quantity: number, lists: readonly string[], atMs: number, round: string): PolicyDecision {
  const rules = config.salePolicy ?? [];
  if (rules.length === 0) return { allowed: true, limit: config.perAccountLimit };
  const grades = [...new Set(tierIds)].sort(byCodeUnit);
  let limit = config.perAccountLimit;
  for (const grade of grades) {
    const d = evaluateSalePolicy(rules, { at: new Date(atMs), round, grade, quantity, lists }, config.perAccountLimit);
    if (!d.allowed) return { allowed: false, reason: d.reason };
    limit = Math.min(limit, d.limit);
  }
  return { allowed: true, limit };
}

/** 구매 세션의 홀드 좌석 목록 키의 만료 시각(세션 상태 키와 같다, ADR-0512). 최대 체류를 모르는 세션(시험 대역)이면 회차 키와 같다 */
const sessionKeepUntilOf = (session: Pick<ResolvedPurchaseSessionInfo, 'maxStayUntilMs'>, keepUntilMs: number): number =>
  session.maxStayUntilMs !== undefined ? session.maxStayUntilMs + SESSION_KEY_GRACE_MS : keepUntilMs;

/** 좌석 ID 문자 코드 순(Array.prototype.sort 기본과 같다) */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sortedIds = (ids: readonly string[]): string[] => [...ids].sort(byCodeUnit);

/** 201 본문(처음 응답이든 재생이든 저장소가 준 holdId·토큰·만료 시각) */
function responseOf(h: HeldHold, seatIds: string[], view?: ReturnType<typeof holdSeatsView>, assignResult?: AutoAssignResult, session?: Pick<ResolvedPurchaseSessionInfo, 'sessionExpiresAtMs' | 'sessionExtended'>): HoldResponse {
  return {
    holdId: h.holdId,
    seatIds,
    expiresAt: new Date(h.expiresAtMs).toISOString(),
    extendable: session?.sessionExtended !== true,
    fencingToken: h.fencingToken,
    ...(session?.sessionExpiresAtMs !== undefined ? { sessionExpiresAt: new Date(session.sessionExpiresAtMs).toISOString() } : {}),
    ...(view ?? {}),
    ...(assignResult !== undefined ? { assignResult } : {}),
  };
}

/** 자동 배정의 201 본문. 좌석은 좌석 ID 오름차순이고, 회차 설정이 있을 때만 좌석 표시 값과 정가 합을 싣는다 */
function autoResponseOf(h: HeldHold, refs: readonly SeatRef[], config: EventSeatConfig | undefined, assignResult: AutoAssignResult, session: ResolvedPurchaseSessionInfo): HoldResponse {
  const seats = [...refs].sort((a, b) => byCodeUnit(a.seatId, b.seatId));
  return responseOf(
    h,
    seats.map((s) => s.seatId),
    config ? holdSeatsView(seats, config) : undefined,
    assignResult,
    session,
  );
}

/** 자동 배정 커서 s:{event:E}:auto_cur의 칸 이름(희망 조건의 멱등 지문). 등급 ID를 그대로 넣지 않아 칸 이름 충돌·특수 문자를 피한다 */
function autoCursorField(c: AutoCondition): string {
  return autoFingerprint(c);
}

/** HoldError를 핫패스 결과 이름으로 바꾼다(고정 목록, 카디널리티 낮춤). 모르는 오류는 error다 */
function holdOutcomeOf(err: unknown): HotPathOutcome {
  if (!(err instanceof HoldError)) return 'error';
  switch (err.code) {
    case 'CONFLICT':
      return 'conflict';
    case 'QUOTA_EXCEEDED':
      return 'quota_exceeded';
    case 'REHOLD_WAIT':
      return 'rehold_wait';
    case 'PAUSED':
      return 'paused';
    case 'NOT_READY':
      return 'not_ready';
    case 'IDEM_REUSED':
      return 'idem_reused';
    case 'INVALID_SEAT':
      return 'invalid_seat';
    case 'SALE_ENDED':
      return 'sale_ended';
    case 'SESSION_NOT_FOUND':
      return 'session_not_found';
    case 'EVENT_MISMATCH':
      return 'event_mismatch';
    case 'DEADLINE_EXCEEDED':
      return 'deadline_exceeded';
    case 'STORE_UNAVAILABLE':
      return 'store_unavailable';
    case 'AUTO_NOT_SUPPORTED':
    case 'AUTO_NOT_FOR_EVENT':
    case 'PICK_NOT_FOR_EVENT':
    case 'AUTO_AND_SEATS':
    case 'AUTO_TIER_UNKNOWN':
    case 'SEATS_REQUIRED':
      return 'invalid_request';
    case 'AUTO_CONDITION_INVALID':
    case 'MANUAL_SELECTION_REQUIRED':
      return 'invalid_request';
    default:
      return 'error';
  }
}
