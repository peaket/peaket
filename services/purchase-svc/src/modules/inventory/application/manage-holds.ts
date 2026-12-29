// 홀드 다시 읽기·해제·연장·좌석 바꾸기와 주문 표시·세션 끝 해제(docs/features/seat-hold.md §5 '해제·연장·다시 읽기와 결제 정지 멈춤의 첫 구현', BUILD_ORDER HOT-070, ADR-0254).
// 어느 좌석을 다룰지는 구매 세션의 홀드 좌석 목록에서 읽고, 목록을 쓰는 것은 좌석과 함께 Lua가 한다(ADR-0512). 여기서 따로 쓰지 않는다.
import type { Clock, Deadline, PlatformLogger } from '@peaket/platform';
import { type DenyReason, evaluateSalePolicy } from '@peaket/validation/sale-policy';
import { admissionKeysFor, AdmissionKeysUnavailable, AdmissionTokenRejected, type AdmissionKeys, type AdmissionKeySource, verifyAdmissionToken } from '../domain/admission-token.js';
import { type HoldLifecycle, type HoldListChanged, type HoldReleaseReason, type HoldTarget, holdSeatsView, LIST_CHANGED_MAX_TRIES, type SessionHoldEntry } from '../domain/hold-lifecycle.js';
import { KEEP_AFTER_SALE_END_MS, KEY_PART, MAX_SEATS, SEAT_CALL_CAP_MS, SEAT_CALL_MIN_REMAINING_MS, SeatStoreUnavailable, type SeatRef } from '../domain/hold.js';
import type { EventSeatConfig, PurchaseSessionStore, SeatCallOptions, SeatMap, SeatSignals } from '../domain/ports.js';
import type { StoredSession } from '../domain/purchase-session.js';
import { SaleConfigUnavailable } from '../domain/sale-config.js';
import type { PriorPurchaseCounts } from '../domain/withdrawn-buyer.js';
import { HoldError, storeUnavailableError } from './hold-error.js';

/** 홀드 응답 본문(openapi Hold) */
export interface HoldBody {
  holdId: string;
  seatIds: string[];
  expiresAt: string;
  extendable: boolean;
  fencingToken: number;
  /** 예매 세션 TTL 만료 시각(ISO). 있으면 화면의 세션 타이머가 이 값으로 맞춘다 */
  sessionExpiresAt?: string;
  /** 시간이 흐르지 않는다(결제 정지로 멈췄거나 결제 접수 뒤 묶였다). 화면은 타이머로 만료 처리하지 않는다 */
  frozen?: boolean;
  seats?: { seatId: string; label: string; tierId: string; tierName?: string; price: number }[];
  totalAmount?: number;
}

export interface ManageHoldsDeps {
  lifecycle: HoldLifecycle;
  seatMap: SeatMap;
  sessions: Pick<PurchaseSessionStore, 'read' | 'extendSession'>;
  /** 입장 토큰 공개키 묶음: 정적 묶음이나 주기 읽기(AdmissionJwksLoader) */
  keys: AdmissionKeys | AdmissionKeySource;
  issuer: string;
  clock: Clock;
  /** 푼 홀드를 알리는 고리(BUILD_ORDER PRF-172, booking OrderExpiry.onHoldsReleased를 잇는다, ADR-0654). 던져도 해제는 그대로다 */
  onReleased?: (e: { readonly eventId: string; readonly holdIds: readonly string[] }) => void;
  signals?: Pick<SeatSignals, 'holdReleased' | 'holdExtended'>;
  /** 탈퇴한 앞 계정으로 산 수(ADR-0633). 없으면 잇지 않는다 */
  prior?: PriorPurchaseCounts;
  logger?: Pick<PlatformLogger, 'warn'>;
}

export interface HoldActionCommand {
  accountId: string;
  purchaseSessionId: string;
  holdId: string;
  deadline?: Deadline;
}

export interface HoldAmendCommand extends HoldActionCommand {
  change: { add?: readonly string[]; remove?: readonly string[] };
  lists?: readonly string[];
  /** 사람 식별값(지금 pid와 옛 pid). 탈퇴한 앞 계정으로 산 수를 본다(ADR-0633) */
  pids?: readonly string[];
}

/** 구매 세션의 홀드 좌석 목록에서 읽은 홀드(좌석은 목록에 적힌 차례) */
interface ListedHold {
  target: HoldTarget;
  config: EventSeatConfig;
  seatIds: string[];
}

/** 바꾸기 한 번의 결과. body가 null이면 마지막 좌석까지 빠져 풀었다 */
type AmendOutcome = HoldListChanged | { kind: 'DONE'; body: HoldBody | null };

/** 문자 코드 순 */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class ManageHolds {
  constructor(private readonly d: ManageHoldsDeps) {}

  #call(deadline: Deadline | undefined): SeatCallOptions | undefined {
    if (!deadline) return undefined;
    if (deadline.remainingMs() < SEAT_CALL_MIN_REMAINING_MS) throw new HoldError('DEADLINE_EXCEEDED', '남은 시간이 모자라 좌석 Redis를 부르지 않았다');
    return { deadlineMs: Math.max(1, Math.floor(deadline.budgetFor(SEAT_CALL_CAP_MS))) };
  }

  /** 좌석 Redis 호출 하나: 일시 장애는 503 오류로 바꾼다 */
  async #guarded<T>(p: Promise<T>): Promise<T> {
    try {
      return await p;
    } catch (err) {
      if (err instanceof SeatStoreUnavailable) throw storeUnavailableError(err);
      throw err;
    }
  }

  /** 이 계정의 살아 있는 구매 세션. 목록을 다시 읽을 때도 세션은 한 요청에 한 번만 읽는다 */
  async #sessionOf(c: HoldActionCommand): Promise<StoredSession> {
    if (!KEY_PART.test(c.accountId) || !KEY_PART.test(c.holdId)) throw new HoldError('HOLD_NOT_FOUND', '모양이 키 조각이 아니다');
    const session = await this.#guarded(this.d.sessions.read(c.purchaseSessionId));
    const now = this.d.clock.now();
    if (
      !session ||
      session.accountId !== c.accountId ||
      now >= session.maxStayUntilMs ||
      (session.sessionExpiresAtMs !== undefined && now >= session.sessionExpiresAtMs)
    ) {
      throw new HoldError('SESSION_NOT_FOUND', '구매 세션이 없거나 이 계정의 것이 아니다');
    }
    return session;
  }

  /**
   * 구매 세션의 홀드 좌석 목록에서 찾아 좌석맵 판으로 바꾼다(남의 것·없는 것은 같은 404).
   * 회차 슬롯을 잃고 다시 만드는 중이면(NOT_READY) 곧 되살아날 홀드일 수 있어 404가 아니라 503이다. 404면 화면이 그 홀드를 지운다.
   * 회차 판매 설정을 읽지 못해도(SaleConfigUnavailable) 새 홀드와 같은 503이다
   */
  async #listed(c: HoldActionCommand, session: StoredSession): Promise<ListedHold> {
    const listed = await this.#guarded(this.d.lifecycle.heldSeats(session.eventId, c.purchaseSessionId, c.holdId, this.#call(c.deadline)));
    if (listed.kind === 'NOT_READY') throw new HoldError('NOT_READY', '세대 키가 없어 홀드 좌석 목록을 알 수 없다');
    if (listed.kind === 'NOT_FOUND') throw new HoldError('HOLD_NOT_FOUND', '구매 세션의 홀드 좌석 목록에 없다');
    const { seatIds } = listed;
    let config: EventSeatConfig | undefined;
    try {
      config = await this.d.seatMap.config(session.eventId);
    } catch (err) {
      if (err instanceof SaleConfigUnavailable) throw new HoldError('NOT_READY', '회차 판매 설정을 읽지 못했다');
      throw err;
    }
    if (!config) throw new HoldError('NOT_READY', '그 회차의 좌석맵 판이 없다');
    const refs = await this.d.seatMap.resolve(session.eventId, seatIds);
    if (refs.some((r) => r === undefined)) throw new HoldError('HOLD_NOT_FOUND', '좌석맵 판에 없는 좌석이다');
    return { target: { eventId: session.eventId, holdId: c.holdId, accountId: c.accountId, purchaseSessionId: c.purchaseSessionId, seats: refs as SeatRef[] }, config, seatIds };
  }

  /**
   * 목록에서 읽은 좌석으로 연산 하나를 부른다(ADR-0512 결정 3). LIST_CHANGED(읽은 뒤 같은 구매 세션의 다른 요청이 목록을 바꿨다)면 목록부터 다시 읽어 부른다:
   * 그대로 두면 새로 더한 좌석을 빠뜨리거나 살아 있는 홀드를 없다고 답한다. LIST_CHANGED_MAX_TRIES번 모두 어긋나면 STORE_UNAVAILABLE(503, 다시 보내면 된다)이다.
   * @param call 좌석 Redis를 부를 때마다 #call로 남은 시간을 다시 본다
   * @param first 이미 읽은 목록(없으면 읽는다)
   */
  async #withList<R extends { kind: string }>(c: HoldActionCommand, session: StoredSession, call: (hold: ListedHold) => Promise<R>, first?: ListedHold): Promise<{ hold: ListedHold; result: Exclude<R, HoldListChanged> }> {
    let hold = first ?? (await this.#listed(c, session));
    for (let tries = 1; ; tries += 1) {
      const result = await this.#guarded(call(hold));
      if (result.kind !== 'LIST_CHANGED') return { hold, result: result as Exclude<R, HoldListChanged> };
      if (tries >= LIST_CHANGED_MAX_TRIES) throw new HoldError('STORE_UNAVAILABLE', '같은 구매 세션의 다른 요청이 홀드 좌석 목록을 계속 바꿨다');
      hold = await this.#listed(c, session);
    }
  }

  #body(t: HoldTarget, seatIds: string[], config: EventSeatConfig, expiresAtMs: number, extendable: boolean, fencingToken: number, sessionExpiresAtMs?: number): HoldBody {
    const view = holdSeatsView(t.seats, config);
    return {
      holdId: t.holdId,
      seatIds,
      expiresAt: new Date(expiresAtMs).toISOString(),
      extendable,
      fencingToken,
      ...(sessionExpiresAtMs !== undefined ? { sessionExpiresAt: new Date(sessionExpiresAtMs).toISOString() } : {}),
      ...(view ?? {}),
    };
  }

  /**
   * GET /v1/holds/{holdId}. 입장 토큰으로 구매 세션을 찾는다(서명 없음, 일련번호·무활동 시간을 바꾸지 않는다).
   * 공개키 묶음을 한 번도 받지 못했으면 ADMISSION_KEYS_UNAVAILABLE(503 dependency-unavailable)이다(seat-hold §2 '입장 토큰 공개키 묶음 주기 읽기').
   * @throws HoldError ADMISSION_INVALID·ADMISSION_KEYS_UNAVAILABLE·SESSION_NOT_FOUND·HOLD_NOT_FOUND·NOT_READY·STORE_UNAVAILABLE·DEADLINE_EXCEEDED
   */
  async read(c: { token: unknown; accountId: string; holdId: string; deadline?: Deadline }): Promise<HoldBody> {
    let keys: AdmissionKeys;
    try {
      keys = await admissionKeysFor(this.d.keys, c.token);
    } catch (err) {
      if (err instanceof AdmissionKeysUnavailable) throw new HoldError('ADMISSION_KEYS_UNAVAILABLE', '입장 토큰 공개키 묶음을 아직 받지 못했다');
      throw err;
    }
    let jti: string;
    try {
      const claims = verifyAdmissionToken(c.token, { keys, issuer: this.d.issuer, nowMs: this.d.clock.now() });
      if (claims.accountId !== c.accountId) throw new HoldError('ADMISSION_INVALID', '입장 토큰의 계정이 요청과 다르다');
      jti = claims.jti;
    } catch (err) {
      if (err instanceof AdmissionTokenRejected) throw new HoldError('ADMISSION_INVALID', '입장 토큰이 맞지 않다');
      throw err;
    }
    const own: HoldActionCommand = { accountId: c.accountId, purchaseSessionId: jti, holdId: c.holdId, ...(c.deadline ? { deadline: c.deadline } : {}) };
    const session = await this.#sessionOf(own);
    return this.#readBody(own, session, session.sessionExpiresAtMs);
  }

  /** 지금 홀드를 그대로 읽은 응답(다시 읽기와, 3분을 이미 쓴 세션의 결제 화면 진입) */
  async #readBody(c: HoldActionCommand, session: StoredSession, sessionExpiresAtMs: number, first?: ListedHold): Promise<HoldBody> {
    const { hold, result: r } = await this.#withList(c, session, (h) => this.d.lifecycle.read(h.target, this.#call(c.deadline)), first);
    if (r.kind === 'NOT_READY') throw new HoldError('NOT_READY', '세대 키가 없다');
    if (r.kind === 'NOT_FOUND') throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
    return { ...this.#body(hold.target, hold.seatIds, hold.config, r.expiresAtMs, !r.extended && session.sessionExtended !== true, r.fencingToken, sessionExpiresAtMs), ...(r.frozen ? { frozen: true } : {}) };
  }

  /** DELETE /v1/holds/{holdId}(서명). 끝나면 돌아오고, 거절은 HoldError다 */
  async release(c: HoldActionCommand): Promise<void> {
    const session = await this.#sessionOf(c);
    const { result: r } = await this.#withList(c, session, (h) => this.d.lifecycle.release(h.target, h.config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS, this.#call(c.deadline)));
    switch (r.kind) {
      case 'NOT_READY':
        throw new HoldError('NOT_READY', '세대 키가 없다');
      case 'NOT_FOUND':
        throw new HoldError('HOLD_NOT_FOUND', '풀 좌석이 없다');
      case 'PINNED':
        throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
      case 'OK':
        this.d.signals?.holdReleased?.('user', r.released);
        this.#afterReleased(session.eventId, [c.holdId]);
    }
  }

  /**
   * PATCH /v1/holds/{holdId}/seats(서명). 기존 홀드에 좌석을 추가·제거한다.
   * 추가 좌석은 판매 종료·정책·한도를 검사하고, 제거 좌석은 판매 종료 뒤에도 허용한다.
   * 마지막 좌석까지 빠지면 기존 해제와 같은 정리 뒤 null(204)을 돌려준다.
   */
  async amend(c: HoldAmendCommand): Promise<HoldBody | null> {
    const session = await this.#sessionOf(c);
    const { result } = await this.#withList(c, session, (h) => this.#amendOnce(c, session, h));
    return result.body;
  }

  /** 읽은 목록 하나로 바꾸기를 한 번 부른다. 최종 좌석·판매 정책·한도는 그 목록으로 셈하므로 목록을 다시 읽으면 여기부터 다시 한다 */
  async #amendOnce(c: HoldAmendCommand, session: StoredSession, { target, config, seatIds }: ListedHold): Promise<AmendOutcome> {
    const addIds = c.change.add ?? [];
    const removeIds = c.change.remove ?? [];
    const current = new Set(seatIds);
    const removed = new Set(removeIds);
    if (addIds.some((id) => removed.has(id))) throw new HoldError('INVALID_SEAT', '같은 좌석을 추가와 제거에 함께 넣었다');
    if (addIds.length === 0 && removeIds.length === 0) throw new HoldError('INVALID_SEAT', '바꿀 좌석이 없다');
    const addRefs = await this.#seatRefsOf(target.eventId, addIds);
    const removeRefs = await this.#seatRefsOf(target.eventId, removeIds);
    const byId = new Map([...target.seats, ...addRefs, ...removeRefs].map((s) => [s.seatId, s]));
    const finalIds = [...new Set([...[...current].filter((id) => !removed.has(id)), ...addIds])].sort(byCodeUnit);
    const finalRefs = finalIds.map((id) => byId.get(id));
    if (finalRefs.some((r) => r === undefined)) throw new HoldError('INVALID_SEAT', '최종 좌석을 찾지 못했다');
    const finalSeats = finalRefs as SeatRef[];
    if (finalSeats.length > MAX_SEATS && addIds.length > 0) throw new HoldError('INVALID_SEAT', '좌석 수가 상한을 넘는다');
    const addsNewSeat = addIds.some((id) => !current.has(id));
    const limit = addsNewSeat ? await this.#limitForAdding(target.eventId, config, finalSeats, c) : config.perAccountLimit;
    if (finalSeats.length === 0) return this.#releaseEmptied(target, config, c);
    const r = await this.d.lifecycle.amend(target, { add: addRefs, remove: removeRefs, limit }, config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS, this.#call(c.deadline));
    switch (r.kind) {
      case 'LIST_CHANGED':
        return r;
      case 'SESSION_ENDED':
        throw new HoldError('SESSION_NOT_FOUND', '좌석을 바꾸기 전에 구매 세션이 끝났다');
      case 'NOT_READY':
        throw new HoldError('NOT_READY', '세대 키가 없다');
      case 'NOT_FOUND':
        throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
      case 'PINNED':
        throw new HoldError('HOLD_IN_PAYMENT', '결제 접수·주문 생성·정지로 묶인 홀드다');
      case 'PAUSED':
        throw new HoldError('PAUSED', '판매 정지 중이다');
      case 'CONFLICT':
        throw new HoldError('CONFLICT', `다른 사람이 잡은 좌석이 있다: ${r.seatId}`);
      case 'REHOLD_WAIT':
        throw new HoldError('REHOLD_WAIT', '방금 놓은 좌석이 있다', { recentlyReleasedSeats: [...r.seatIds], reholdAvailableAtMs: r.availableAtMs });
      case 'QUOTA_EXCEEDED':
        throw new HoldError('QUOTA_EXCEEDED', '1인 한도를 넘는다');
      case 'EMPTY':
        return this.#releaseEmptied(target, config, c);
      case 'OK':
        return { kind: 'DONE', body: this.#body({ ...target, seats: finalSeats }, finalIds, config, r.expiresAtMs, session.sessionExtended !== true, r.fencingToken, session.sessionExpiresAtMs) };
    }
  }

  async #seatRefsOf(eventId: string, ids: readonly string[]): Promise<SeatRef[]> {
    if (ids.length === 0) return [];
    const refs = await this.d.seatMap.resolve(eventId, ids);
    if (refs.some((r) => r === undefined)) throw new HoldError('INVALID_SEAT', '좌석맵 판에 없는 좌석이 있다');
    return refs as SeatRef[];
  }

  /** 새 좌석을 더할 수 있는지(배정 방식·판매 종료·정책·한도) 보고 적용할 1인 한도를 돌려준다. 안 되면 HoldError다 */
  async #limitForAdding(eventId: string, config: EventSeatConfig, finalSeats: readonly SeatRef[], c: Pick<HoldAmendCommand, 'lists' | 'pids'>): Promise<number> {
    if (config.seatAssignment === 'AUTO') throw new HoldError('PICK_NOT_FOR_EVENT', '자동 배정 회차의 홀드에 좌석을 골라 더할 수 없다');
    if (this.d.clock.now() >= config.saleEndsAtMs) throw new HoldError('SALE_ENDED', '판매 종료 뒤에는 좌석을 추가할 수 없다');
    const policy = this.#policy(eventId, config, finalSeats, c.lists ?? []);
    if (!policy.allowed) throw new HoldError('SALE_POLICY_DENIED', '판매 정책이 이 좌석 선택을 거부한다', { reason: policy.reason });
    // 다시 가입한 사람이면 앞 계정으로 산 수를 뺀다(ADR-0633)
    const prior = (await this.d.prior?.countOf(eventId, c.pids ?? [])) ?? 0;
    const limit = Math.min(config.perAccountLimit, policy.limit) - prior;
    if (finalSeats.length > limit) throw new HoldError('QUOTA_EXCEEDED', '1인 한도를 넘는다');
    return limit;
  }

  #policy(eventId: string, config: EventSeatConfig, seats: readonly SeatRef[], lists: readonly string[]): { allowed: true; limit: number } | { allowed: false; reason: DenyReason } {
    const rules = config.salePolicy ?? [];
    if (rules.length === 0) return { allowed: true, limit: config.perAccountLimit };
    const grades = [...new Set(seats.map((s) => s.tierId))].sort(byCodeUnit);
    let limit = config.perAccountLimit;
    for (const grade of grades) {
      const d = evaluateSalePolicy(rules, { at: new Date(this.d.clock.now()), round: eventId, grade, quantity: seats.length, lists }, config.perAccountLimit);
      if (!d.allowed) return { allowed: false, reason: d.reason };
      limit = Math.min(limit, d.limit);
    }
    return { allowed: true, limit };
  }

  /** 마지막 좌석까지 빠진 바꾸기: 홀드를 푼다. 풀 좌석이 이미 없어도(NOT_FOUND) 남은 좌석이 없다는 뜻이라 같은 답이다 */
  async #releaseEmptied(target: HoldTarget, config: EventSeatConfig, c: HoldAmendCommand): Promise<AmendOutcome> {
    const r = await this.d.lifecycle.release(target, config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS, this.#call(c.deadline));
    switch (r.kind) {
      case 'LIST_CHANGED':
        return r;
      case 'NOT_READY':
        throw new HoldError('NOT_READY', '세대 키가 없다');
      case 'NOT_FOUND':
        this.#afterReleased(target.eventId, [c.holdId]);
        return { kind: 'DONE', body: null };
      case 'PINNED':
        throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
      case 'OK':
        this.d.signals?.holdReleased?.('user', r.released);
        this.#afterReleased(target.eventId, [c.holdId]);
        return { kind: 'DONE', body: null };
    }
  }

  /** POST /v1/holds/{holdId}/extension(서명). 홀드 1회 연장과 함께 세션 TTL도 1회 3분 늘린다 */
  async extend(c: HoldActionCommand): Promise<HoldBody> {
    const session = await this.#sessionOf(c);
    const listed = await this.#listed(c, session);
    if (session.sessionExtended === true) throw new HoldError('HOLD_ALREADY_EXTENDED', '이미 이 세션에서 연장했다');
    const { hold, result: r } = await this.#withList(c, session, (h) => this.d.lifecycle.extend(h.target, this.#call(c.deadline)), listed);
    switch (r.kind) {
      case 'NOT_READY':
        throw new HoldError('NOT_READY', '세대 키가 없다');
      case 'NOT_FOUND':
        throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
      case 'PINNED':
        throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
      case 'ALREADY':
        throw new HoldError('HOLD_ALREADY_EXTENDED', '이미 연장했다');
      case 'OK': {
        let sessionExpiresAtMs = session.sessionExpiresAtMs;
        try {
          const sx = await this.d.sessions.extendSession(c.purchaseSessionId, 'user', this.#call(c.deadline));
          if (sx.kind === 'GONE') throw new HoldError('SESSION_NOT_FOUND', '구매 세션이 없거나 끝났다');
          sessionExpiresAtMs = sx.sessionExpiresAtMs;
        } catch (err) {
          if (err instanceof HoldError) throw err;
          this.d.logger?.warn({ errorName: err instanceof Error ? err.name : typeof err }, '홀드 연장 뒤 구매 세션 시한을 늘리지 못했다');
        }
        this.d.signals?.holdExtended?.();
        return this.#body(hold.target, hold.seatIds, hold.config, r.expiresAtMs, false, r.fencingToken, sessionExpiresAtMs);
      }
    }
  }

  /**
   * POST /v1/holds/{holdId}/checkout-grace(서명). 결제 화면 진입 때 세션 TTL과 현재 홀드 만료를 3분 늘린다.
   * 세션당 한 번뿐이라 두 번째부터는 홀드를 그대로 다시 읽어 돌려준다(뒤로·앞으로 오가도 시간이 더 붙지 않는다).
   * 세션 시한은 목록에 있는 홀드인지 본 뒤 한 번만 늘린다. 목록이 바뀌어 다시 부를 때는 홀드 3분 늘리기만 되풀이한다.
   */
  async checkoutGrace(c: HoldActionCommand): Promise<HoldBody> {
    const session = await this.#sessionOf(c);
    const listed = await this.#listed(c, session);
    let sessionExpiresAtMs = session.sessionExpiresAtMs;
    if (session.checkoutGraceUsed !== true) {
      const sx = await this.#guarded(this.d.sessions.extendSession(c.purchaseSessionId, 'checkout', this.#call(c.deadline)));
      if (sx.kind === 'GONE') throw new HoldError('SESSION_NOT_FOUND', '구매 세션이 없거나 끝났다');
      sessionExpiresAtMs = sx.sessionExpiresAtMs;
      if (sx.kind === 'OK') {
        const { hold, result: g } = await this.#withList(c, session, (h) => this.d.lifecycle.grace(h.target, this.#call(c.deadline)), listed);
        switch (g.kind) {
          case 'NOT_READY':
            throw new HoldError('NOT_READY', '세대 키가 없다');
          case 'NOT_FOUND':
            throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
          case 'PINNED':
            throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
          case 'OK':
            return this.#body(hold.target, hold.seatIds, hold.config, g.expiresAtMs, session.sessionExtended !== true, g.fencingToken, sessionExpiresAtMs);
        }
      }
    }
    return this.#readBody(c, session, sessionExpiresAtMs, listed);
  }

  #afterReleased(eventId: string, holdIds: readonly string[]): void {
    try {
      this.d.onReleased?.({ eventId, holdIds });
    } catch (err) {
      this.d.logger?.warn({ errorName: err instanceof Error ? err.name : typeof err }, '홀드 해제 고리 실패(안전망이 받친다)');
    }
  }

  /**
   * 끝난 구매 세션의 홀드 좌석 목록을 닫는다(ADR-0512 결정 4): 세션을 확인한 뒤 늦게 닿은 홀드·자동 배정·바꾸기가 좌석을 더 잡지 못한다.
   * reason(LEFT·IDLE·MAX_STAY)과 accountId가 있으면 닫기가 돌려준 홀드를 푼다. 결제 확정(COMPLETED)은 판매로 간 좌석이라 reason 없이 불러 닫기만 한다.
   * 던지지 않는다: 닫지 못해도 세션 상태는 이미 지워져 새 요청은 401이고, 남은 홀드는 만료로 풀린다
   */
  async closeSession(e: { eventId: string; sessionId: string; accountId?: string; reason?: HoldReleaseReason }): Promise<void> {
    let holds: SessionHoldEntry[];
    try {
      holds = await this.d.lifecycle.closeSession(e.eventId, e.sessionId);
    } catch (err) {
      this.d.logger?.warn({ eventId: e.eventId, errorName: err instanceof Error ? err.name : typeof err }, '끝난 구매 세션의 홀드 좌석 목록 닫기 실패(남은 홀드는 만료로 풀린다)');
      return;
    }
    if (e.reason && e.accountId) await this.#releaseEntries({ eventId: e.eventId, accountId: e.accountId, sessionId: e.sessionId, holds, reason: e.reason });
  }

  /** 끝난 세션(LEFT·IDLE·MAX_STAY)이나 예매 제한 세션의 홀드를 푼다. 결제에 묶인 좌석은 두고 나머지만 푼다. 던지지 않는다(실패했거나 그사이 목록이 바뀐 홀드는 만료로 풀린다) */
  async #releaseEntries(e: { eventId: string; accountId: string; sessionId: string; holds: readonly SessionHoldEntry[]; reason: HoldReleaseReason }): Promise<void> {
    const released: string[] = [];
    for (const h of e.holds) {
      try {
        const config = await this.d.seatMap.config(e.eventId);
        if (!config) continue;
        const refs = await this.d.seatMap.resolve(e.eventId, h.seatIds);
        if (refs.some((r) => r === undefined)) continue;
        const t: HoldTarget = { eventId: e.eventId, holdId: h.holdId, accountId: e.accountId, purchaseSessionId: e.sessionId, seats: refs as SeatRef[] };
        const r = await this.d.lifecycle.release(t, config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS, { leavePinned: true });
        if (r.kind === 'OK') {
          released.push(h.holdId);
          this.d.signals?.holdReleased?.(e.reason, r.released);
        }
      } catch (err) {
        this.d.logger?.warn({ eventId: e.eventId, errorName: err instanceof Error ? err.name : typeof err }, '세션 홀드 해제 실패(만료로 풀린다)');
      }
    }
    if (released.length > 0) this.#afterReleased(e.eventId, released);
  }

  /** 주문 생성 403 booking-restricted의 같은 처리: 그 세션의 홀드를 모두 푼다(POL, payment §2 '예매 제한 확인'). 세션은 이어지므로 목록을 닫지 않는다. 던지지 않는다 */
  async releaseSession(e: { eventId: string; accountId: string; sessionId: string }): Promise<void> {
    try {
      const holds = await this.d.lifecycle.sessionHolds(e.eventId, e.sessionId);
      await this.#releaseEntries({ ...e, holds, reason: 'restricted' });
    } catch (err) {
      this.d.logger?.warn({ eventId: e.eventId, errorName: err instanceof Error ? err.name : typeof err }, '예매 제한 홀드 해제 실패(만료로 풀린다)');
    }
  }

  /** 주문 커밋 뒤 표시. 표시가 실패해도 주문은 그대로다(그 홀드가 멈추지 않을 뿐이다). 실패면 false */
  async markOrdered(e: { eventId: string; accountId: string; sessionId: string; holdId: string; seatIds: readonly string[]; maxStayMs?: number; deadline?: Deadline }): Promise<boolean> {
    try {
      // 우선 구매 보류는 구매 세션이 없다(sessionId ''). maxStayMs(권리 만료)를 받은 경우에만 세션 읽기를 건너뛴다
      const session = e.maxStayMs === undefined ? await this.d.sessions.read(e.sessionId) : undefined;
      const config = await this.d.seatMap.config(e.eventId);
      if ((e.maxStayMs === undefined && !session) || !config) return false;
      const refs = await this.d.seatMap.resolve(e.eventId, e.seatIds);
      if (refs.some((r) => r === undefined)) return false;
      const t: HoldTarget = { eventId: e.eventId, holdId: e.holdId, accountId: e.accountId, purchaseSessionId: e.sessionId, seats: refs as SeatRef[] };
      const maxStayMs = e.maxStayMs ?? session!.maxStayUntilMs;
      // 우선 구매 보류는 판매 종료 뒤에도 주문하므로, 주문 표시 키 수명이 권리 만료보다 짧아 바로 지워지지 않게 한다
      const keepUntilMs = Math.max(config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS, maxStayMs);
      return (await this.d.lifecycle.markOrdered(t, maxStayMs, keepUntilMs, this.#call(e.deadline))).kind === 'OK';
    } catch (err) {
      this.d.logger?.warn({ eventId: e.eventId, errorName: err instanceof Error ? err.name : typeof err }, '주문 표시 실패');
      return false;
    }
  }
}
