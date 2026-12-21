// 홀드 다시 읽기·해제·연장과 주문 표시·세션 끝 해제(docs/features/seat-hold.md §5 '해제·연장·다시 읽기와 결제 정지 멈춤의 첫 구현', BUILD_ORDER HOT-070, ADR-0254).
import type { Clock, Deadline, PlatformLogger } from '@peaket/platform';
import { type DenyReason, evaluateSalePolicy } from '@peaket/validation/sale-policy';
import { admissionKeysFor, AdmissionKeysUnavailable, AdmissionTokenRejected, type AdmissionKeys, type AdmissionKeySource, verifyAdmissionToken } from '../domain/admission-token.js';
import { type HoldLifecycle, type HoldReleaseReason, type HoldTarget, holdSeatsView } from '../domain/hold-lifecycle.js';
import { heldSeatIdsOf, KEEP_AFTER_SALE_END_MS, KEY_PART, MAX_SEATS, SEAT_CALL_CAP_MS, SEAT_CALL_MIN_REMAINING_MS, SeatStoreUnavailable, type SeatRef } from '../domain/hold.js';
import type { EventSeatConfig, PurchaseSessionStore, SeatCallOptions, SeatMap, SeatSignals, SessionHoldLists } from '../domain/ports.js';
import type { SessionHoldEntry, StoredSession } from '../domain/purchase-session.js';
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
  sessions: Pick<PurchaseSessionStore, 'read' | 'recordHold' | 'extendSession'> & SessionHoldLists;
  /** 입장 토큰 공개키 묶음: 정적 묶음이나 주기 읽기(AdmissionJwksLoader) */
  keys: AdmissionKeys | AdmissionKeySource;
  issuer: string;
  clock: Clock;
  /** 푼 홀드를 주문 만료 판정에 알리는 고리(BUILD_ORDER PRF-172, onHoldsExpired와 같다). 던져도 해제는 그대로다 */
  onReleased?: (e: { readonly eventId: string; readonly holdIds: readonly string[] }) => void;
  signals?: Pick<SeatSignals, 'holdReleased' | 'holdExtended'>;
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
}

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

  /** 구매 세션의 홀드 목록에서 찾아 좌석맵 판으로 바꾼다(남의 것·없는 것은 같은 404) */
  async #target(c: HoldActionCommand): Promise<{ target: HoldTarget; config: EventSeatConfig; seatIds: string[]; session: StoredSession }> {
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
    const listed = await this.#guarded(this.d.sessions.heldSeats(c.purchaseSessionId, c.holdId, this.#call(c.deadline)));
    if (listed === null) throw new HoldError('HOLD_NOT_FOUND', '구매 세션의 홀드 목록에 없다');
    const seatIds = heldSeatIdsOf(listed);
    const config = await this.d.seatMap.config(session.eventId);
    if (!config) throw new HoldError('NOT_READY', '그 회차의 좌석맵 판이 없다');
    const refs = await this.d.seatMap.resolve(session.eventId, seatIds);
    if (refs.some((r) => r === undefined)) throw new HoldError('HOLD_NOT_FOUND', '좌석맵 판에 없는 좌석이다');
    return { target: { eventId: session.eventId, holdId: c.holdId, accountId: c.accountId, purchaseSessionId: c.purchaseSessionId, seats: refs as SeatRef[] }, config, seatIds, session };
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
    const { target, config, seatIds, session } = await this.#target({ accountId: c.accountId, purchaseSessionId: jti, holdId: c.holdId, ...(c.deadline ? { deadline: c.deadline } : {}) });
    const r = await this.#guarded(this.d.lifecycle.read(target, this.#call(c.deadline)));
    if (r.kind === 'NOT_READY') throw new HoldError('NOT_READY', '세대 키가 없다');
    if (r.kind === 'NOT_FOUND') throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
    return { ...this.#body(target, seatIds, config, r.expiresAtMs, !r.extended && session.sessionExtended !== true, r.fencingToken, session.sessionExpiresAtMs), ...(r.frozen ? { frozen: true } : {}) };
  }

  /** DELETE /v1/holds/{holdId}(서명). 끝나면 돌아오고, 거절은 HoldError다 */
  async release(c: HoldActionCommand): Promise<void> {
    const { target, config } = await this.#target(c);
    const keepUntil = config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS;
    const r = await this.#guarded(this.d.lifecycle.release(target, keepUntil, this.#call(c.deadline)));
    switch (r.kind) {
      case 'NOT_READY':
        throw new HoldError('NOT_READY', '세대 키가 없다');
      case 'NOT_FOUND':
        throw new HoldError('HOLD_NOT_FOUND', '풀 좌석이 없다');
      case 'PINNED':
        throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
      case 'OK':
        this.d.signals?.holdReleased?.('user', r.released);
        this.#afterReleased(target.eventId, c.purchaseSessionId, [c.holdId]);
    }
  }

  /**
   * PATCH /v1/holds/{holdId}/seats(서명). 기존 홀드에 좌석을 추가·제거한다.
   * 추가 좌석은 판매 종료·정책·한도를 검사하고, 제거 좌석은 판매 종료 뒤에도 허용한다.
   * 마지막 좌석까지 빠지면 기존 해제와 같은 정리 뒤 null(204)을 돌려준다.
   */
  async amend(c: HoldAmendCommand): Promise<HoldBody | null> {
    const { target, config, seatIds, session } = await this.#target(c);
    const addIds = c.change.add ?? [];
    const removeIds = c.change.remove ?? [];
    const current = new Set(seatIds);
    const removed = new Set(removeIds);
    if (addIds.some((id) => removed.has(id))) throw new HoldError('INVALID_SEAT', '같은 좌석을 추가와 제거에 함께 넣었다');
    if (addIds.length === 0 && removeIds.length === 0) throw new HoldError('INVALID_SEAT', '바꿀 좌석이 없다');
    const resolve = async (ids: readonly string[]): Promise<SeatRef[]> => {
      if (ids.length === 0) return [];
      const refs = await this.d.seatMap.resolve(target.eventId, ids);
      if (refs.some((r) => r === undefined)) throw new HoldError('INVALID_SEAT', '좌석맵 판에 없는 좌석이 있다');
      return refs as SeatRef[];
    };
    const addRefs = await resolve(addIds);
    const removeRefs = await resolve(removeIds);
    const byId = new Map<string, SeatRef>();
    for (const s of target.seats) byId.set(s.seatId, s);
    for (const s of [...addRefs, ...removeRefs]) byId.set(s.seatId, s);
    const finalIds = [...new Set([...[...current].filter((id) => !removed.has(id)), ...addIds])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const finalRefs = finalIds.map((id) => byId.get(id));
    if (finalRefs.some((r) => r === undefined)) throw new HoldError('INVALID_SEAT', '최종 좌석을 찾지 못했다');
    const finalSeats = finalRefs as SeatRef[];
    if (finalSeats.length > MAX_SEATS && addIds.length > 0) throw new HoldError('INVALID_SEAT', '좌석 수가 상한을 넘는다');
    const needsPolicy = addIds.some((id) => !current.has(id));
    let limit = config.perAccountLimit;
    if (needsPolicy) {
      if (this.d.clock.now() >= config.saleEndsAtMs) throw new HoldError('SALE_ENDED', '판매 종료 뒤에는 좌석을 추가할 수 없다');
      const policy = this.#policy(target.eventId, config, finalSeats, c.lists ?? []);
      if (!policy.allowed) throw new HoldError('SALE_POLICY_DENIED', '판매 정책이 이 좌석 선택을 거부한다', { reason: policy.reason });
      limit = Math.min(limit, policy.limit);
      if (finalSeats.length > limit) throw new HoldError('QUOTA_EXCEEDED', '1인 한도를 넘는다');
    }
    const keepUntil = config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS;
    if (finalSeats.length === 0) return this.#releaseTarget(target, config, c);
    const r = await this.#guarded(this.d.lifecycle.amend(target, { add: addRefs, remove: removeRefs, limit }, keepUntil, this.#call(c.deadline)));
    switch (r.kind) {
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
        return this.#releaseTarget(target, config, c);
      case 'OK':
        break;
    }
    // 홀드 변경이 끝난 뒤 세션의 홀드 좌석 목록을 맞춘다. 이 기록이 실패하면 재시도할 수 있게 503으로 답한다(같은 PATCH는 no-op로 안전)
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const recorded = await this.d.sessions.recordHold(c.purchaseSessionId, c.holdId, finalIds, this.#call(c.deadline), r.expiresAtMs);
        if (recorded === null) throw new HoldError('SESSION_NOT_FOUND', '구매 세션이 없거나 끝났다');
        const next: HoldTarget = { ...target, seats: finalSeats };
        return this.#body(next, finalIds, config, r.expiresAtMs, session.sessionExtended !== true, r.fencingToken, session.sessionExpiresAtMs);
      } catch (err) {
        if (err instanceof HoldError) throw err;
        lastErr = err;
      }
    }
    if (lastErr instanceof SeatStoreUnavailable) throw storeUnavailableError(lastErr);
    if (lastErr !== undefined) throw lastErr;
    throw new HoldError('STORE_UNAVAILABLE', '구매 세션의 홀드 목록을 기록하지 못했다');
  }

  #policy(eventId: string, config: EventSeatConfig, seats: readonly SeatRef[], lists: readonly string[]): { allowed: true; limit: number } | { allowed: false; reason: DenyReason } {
    const rules = config.salePolicy ?? [];
    if (rules.length === 0) return { allowed: true, limit: config.perAccountLimit };
    const grades = [...new Set(seats.map((s) => s.tierId))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    let limit = config.perAccountLimit;
    for (const grade of grades) {
      const d = evaluateSalePolicy(rules, { at: new Date(this.d.clock.now()), round: eventId, grade, quantity: seats.length, lists }, config.perAccountLimit);
      if (!d.allowed) return { allowed: false, reason: d.reason };
      limit = Math.min(limit, d.limit);
    }
    return { allowed: true, limit };
  }

  async #releaseTarget(target: HoldTarget, config: EventSeatConfig, c: HoldAmendCommand): Promise<null> {
    const keepUntil = config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS;
    const r = await this.#guarded(this.d.lifecycle.release(target, keepUntil, this.#call(c.deadline)));
    switch (r.kind) {
      case 'NOT_READY':
        throw new HoldError('NOT_READY', '세대 키가 없다');
      case 'NOT_FOUND':
        this.#afterReleased(target.eventId, c.purchaseSessionId, [c.holdId]);
        return null;
      case 'PINNED':
        throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
      case 'OK':
        this.d.signals?.holdReleased?.('user', r.released);
        this.#afterReleased(target.eventId, c.purchaseSessionId, [c.holdId]);
        return null;
    }
  }

  /** POST /v1/holds/{holdId}/extension(서명). 홀드 1회 연장과 함께 세션 TTL도 1회 3분 늘린다 */
  async extend(c: HoldActionCommand): Promise<HoldBody> {
    const { target, config, seatIds, session } = await this.#target(c);
    if (session.sessionExtended === true) throw new HoldError('HOLD_ALREADY_EXTENDED', '이미 이 세션에서 연장했다');
    const r = await this.#guarded(this.d.lifecycle.extend(target, this.#call(c.deadline)));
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
        // 연장한 홀드가 끝나기 전에 구매 세션 유휴 정리가 먼저 끝내지 않도록 세션 유휴 시한도 새 만료까지 늘린다
        await this.d.sessions.recordHold(c.purchaseSessionId, c.holdId, seatIds, undefined, r.expiresAtMs).catch((err: unknown) => {
          this.d.logger?.warn({ errorName: err instanceof Error ? err.name : typeof err }, '홀드 연장 뒤 구매 세션 유휴 시한을 늘리지 못했다');
        });
        this.d.signals?.holdExtended?.();
        return this.#body(target, seatIds, config, r.expiresAtMs, false, r.fencingToken, sessionExpiresAtMs);
      }
    }
  }

  /**
   * POST /v1/holds/{holdId}/checkout-grace(서명). 결제 화면 진입 때 세션 TTL과 현재 홀드 만료를 3분 늘린다.
   * 세션당 한 번뿐이라 두 번째부터는 홀드를 그대로 다시 읽어 돌려준다(뒤로·앞으로 오가도 시간이 더 붙지 않는다).
   */
  async checkoutGrace(c: HoldActionCommand): Promise<HoldBody> {
    const { target, config, seatIds, session } = await this.#target(c);
    let sessionExpiresAtMs = session.sessionExpiresAtMs;
    if (session.checkoutGraceUsed !== true) {
      const sx = await this.#guarded(this.d.sessions.extendSession(c.purchaseSessionId, 'checkout', this.#call(c.deadline)));
      if (sx.kind === 'GONE') throw new HoldError('SESSION_NOT_FOUND', '구매 세션이 없거나 끝났다');
      sessionExpiresAtMs = sx.sessionExpiresAtMs;
      if (sx.kind === 'OK') {
        const g = await this.#guarded(this.d.lifecycle.grace(target, this.#call(c.deadline)));
        switch (g.kind) {
          case 'NOT_READY':
            throw new HoldError('NOT_READY', '세대 키가 없다');
          case 'NOT_FOUND':
            throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
          case 'PINNED':
            throw new HoldError('HOLD_IN_PAYMENT', '결제 접수 뒤 묶인 홀드다');
          case 'OK':
            return this.#body(target, seatIds, config, g.expiresAtMs, session.sessionExtended !== true, g.fencingToken, sessionExpiresAtMs);
        }
      }
    }
    const r = await this.#guarded(this.d.lifecycle.read(target, this.#call(c.deadline)));
    if (r.kind === 'NOT_READY') throw new HoldError('NOT_READY', '세대 키가 없다');
    if (r.kind === 'NOT_FOUND') throw new HoldError('HOLD_NOT_FOUND', '홀드가 끝났거나 이 세션의 것이 아니다');
    return { ...this.#body(target, seatIds, config, r.expiresAtMs, !r.extended && session.sessionExtended !== true, r.fencingToken, sessionExpiresAtMs), ...(r.frozen ? { frozen: true } : {}) };
  }

  #afterReleased(eventId: string, sessionId: string, holdIds: readonly string[]): void {
    for (const holdId of holdIds) void this.d.sessions.forgetHold(sessionId, holdId).catch(() => undefined);
    try {
      this.d.onReleased?.({ eventId, holdIds });
    } catch (err) {
      this.d.logger?.warn({ errorName: err instanceof Error ? err.name : typeof err }, '홀드 해제 고리 실패(안전망이 받친다)');
    }
  }

  /** 끝난 세션(LEFT·IDLE·MAX_STAY)이나 예매 제한 세션의 홀드를 푼다. 던지지 않는다(실패한 홀드는 만료로 풀린다) */
  async releaseEntries(e: { eventId: string; accountId: string; sessionId: string; holds: readonly SessionHoldEntry[]; reason: HoldReleaseReason }): Promise<void> {
    const released: string[] = [];
    for (const h of e.holds) {
      try {
        const config = await this.d.seatMap.config(e.eventId);
        if (!config) continue;
        const refs = await this.d.seatMap.resolve(e.eventId, h.seatIds);
        if (refs.some((r) => r === undefined)) continue;
        const t: HoldTarget = { eventId: e.eventId, holdId: h.holdId, accountId: e.accountId, purchaseSessionId: e.sessionId, seats: refs as SeatRef[] };
        const r = await this.d.lifecycle.release(t, config.saleEndsAtMs + KEEP_AFTER_SALE_END_MS);
        if (r.kind === 'OK') {
          released.push(h.holdId);
          this.d.signals?.holdReleased?.(e.reason, r.released);
        }
      } catch (err) {
        this.d.logger?.warn({ eventId: e.eventId, errorName: err instanceof Error ? err.name : typeof err }, '세션 홀드 해제 실패(만료로 풀린다)');
      }
    }
    if (released.length > 0) this.#afterReleased(e.eventId, e.sessionId, released);
  }

  /** 주문 생성 403 booking-restricted의 같은 처리: 그 세션의 홀드를 모두 푼다(POL, payment §2 '예매 제한 확인'). 던지지 않는다 */
  async releaseSession(e: { eventId: string; accountId: string; sessionId: string }): Promise<void> {
    try {
      const holds = await this.d.sessions.sessionHolds(e.sessionId);
      await this.releaseEntries({ ...e, holds, reason: 'restricted' });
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
