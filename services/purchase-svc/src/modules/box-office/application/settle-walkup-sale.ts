// 매표소 판매를 다음 상태로 옮기는 한 걸음(ADR-0648, docs/features/box-office.md §5). 실행기(1초 반복)와 요청 처리기가 같은 함수를 부른다.
// 규칙
// - 결제 결과는 결제사가 확인한 것만 쓴다. 기기나 화면이 보낸 성공은 쓰지 않는다.
// - 결과를 모르면 좌석을 그대로 묶어 둔다. 저절로 푸는 길은 없다(한 자리가 비는 쪽이 두 사람이 앉는 쪽보다 낫다).
// - 바깥 호출은 트랜잭션 밖에서 하고, 상태는 조건부 쓰기로 바꾼다. 그래서 두 파드가 같은 판매를 함께 옮겨도 한 번만 바뀐다.
import type { Clock } from '@peaket/platform';
import type { WalkupSeats } from '../../inventory/index.js';
import { type BoxOfficeCatalog, type BoxOfficeLogger, OnsitePaymentUnavailable, type OnsitePayments, type PaperTickets, PaperTicketsUnavailable, toSeatRef, type WalkupRefunds, type WalkupSaleStore } from '../domain/ports.js';
import { collectingCheckDelayMs, retryDelayMs, ticketsReady, type WalkupSale } from '../domain/walkup-sale.js';

/** 결제 기록이 없다는 답을 '보낸 적이 없다'로 믿기까지 기다리는 시간 30초 [가정]. 결제 시작 호출(데드라인 3초)이 늦게 닿는 경우를 덮는다 */
export const NO_PAYMENT_GRACE_MS = 30_000;
/** 환불을 이만큼 다시 해도 결과를 모르면 SEV 로그를 남긴다(그 뒤에도 1분마다 계속 묻는다) [가정] */
const REFUND_ALERT_ATTEMPTS = 10;
/** 결제 결과를 모르는 채 이만큼 지나면 로그를 남긴다 [가정](docs/features/box-office.md §10) */
const COLLECTING_ALERT_MS = 30 * 60_000;

export interface SettleWalkupSaleDeps {
  readonly store: WalkupSaleStore;
  readonly seats: Pick<WalkupSeats, 'release'>;
  readonly payments: OnsitePayments;
  readonly tickets: PaperTickets;
  readonly refunds: WalkupRefunds;
  readonly catalog: Pick<BoxOfficeCatalog, 'event'>;
  readonly clock: Clock;
  readonly logger: BoxOfficeLogger;
}

export class SettleWalkupSale {
  constructor(private readonly d: SettleWalkupSaleDeps) {}

  /** 할 일이 있으면 한 걸음 옮긴다. 바깥 서비스가 답하지 않으면 다음 시각만 정한다. 저장소 오류는 던진다 */
  async step(sale: WalkupSale): Promise<void> {
    if (sale.status === 'HELD') return this.#expireHold(sale);
    if (sale.status === 'COLLECTING') return this.#collect(sale);
    if (sale.status === 'SOLD' && !ticketsReady(sale)) return this.#issue(sale);
    if (sale.status === 'CANCELED' && sale.cancellation?.refundStatus === 'PENDING') return this.#refund(sale);
    await this.d.store.scheduleCheck({ saleId: sale.saleId, atMs: undefined });
  }

  /** 판매를 끝내고 좌석을 돌려준다. 좌석 저장소가 답하지 않으면 비트가 켜진 채 남는다(그 자리는 팔리지 않을 뿐이다) */
  async release(sale: WalkupSale, detail: string, actor: { accountId?: string; deviceId?: string } = {}): Promise<boolean> {
    if (sale.status !== 'HELD' && sale.status !== 'COLLECTING') return false;
    const released = await this.d.store.releaseSale({ saleId: sale.saleId, from: sale.status, detail, actor, nowMs: this.d.clock.now() });
    if (released) await this.freeSeats(sale, sale.status === 'COLLECTING');
    return released;
  }

  async freeSeats(sale: WalkupSale, hadSaleRows: boolean): Promise<void> {
    try {
      await this.d.seats.release({ eventId: sale.eventId, saleId: sale.saleId, seats: sale.seats.map(toSeatRef), hadSaleRows });
    } catch (err) {
      this.d.logger.warn({ kind: 'walkup-seat-release', saleId: sale.saleId, err: nameOf(err) }, '매표소 좌석을 좌석 저장소에서 풀지 못했다. 그 좌석은 팔리지 않은 채 남는다');
    }
  }

  async #expireHold(sale: WalkupSale): Promise<void> {
    if (this.d.clock.now() < sale.holdExpiresAtMs) return this.d.store.scheduleCheck({ saleId: sale.saleId, atMs: sale.holdExpiresAtMs });
    await this.release(sale, 'HOLD_EXPIRED');
  }

  async #collect(sale: WalkupSale): Promise<void> {
    const sinceMs = this.d.clock.now() - (sale.collectingAtMs ?? sale.createdAtMs);
    let cardDeclinedAtMs: number | undefined;
    try {
      const reading = await this.d.payments.read(sale.saleId);
      const { state } = reading;
      cardDeclinedAtMs = reading.cardDeclinedAtMs;
      if (state === 'APPROVED') return void (await this.#sold(sale));
      if (state === 'NOT_CHARGED') return void (await this.release(sale, 'NOT_CHARGED'));
      if (sale.stopRequestedAtMs !== undefined) {
        const stopped = await this.d.payments.stop(sale.saleId);
        // 결제 기록이 없고 시작 호출이 늦게 닿을 시간도 지났다: 단말기로 보낸 적이 없다
        if (stopped === 'NOT_FOUND' && sinceMs >= NO_PAYMENT_GRACE_MS) return void (await this.release(sale, 'NEVER_SENT'));
      }
    } catch (err) {
      if (!(err instanceof OnsitePaymentUnavailable)) throw err;
    }
    if (sinceMs >= COLLECTING_ALERT_MS) this.d.logger.error({ kind: 'walkup-collecting-overdue', saleId: sale.saleId, eventId: sale.eventId, sinceMs }, '매표소 결제의 결과를 오래 모른다. 좌석은 묶어 둔다');
    await this.d.store.scheduleCheck({ saleId: sale.saleId, atMs: this.d.clock.now() + collectingCheckDelayMs(sinceMs), ...(cardDeclinedAtMs !== undefined ? { cardDeclinedAtMs } : {}) });
  }

  async #sold(sale: WalkupSale): Promise<void> {
    if (!(await this.d.store.markSold({ saleId: sale.saleId, nowMs: this.d.clock.now() }))) return;
    const sold = await this.d.store.find(sale.saleId);
    if (sold) await this.#issue(sold);
  }

  async #issue(sale: WalkupSale): Promise<void> {
    const event = await this.d.catalog.event(sale.eventId);
    try {
      if (!event) throw new PaperTicketsUnavailable(new Error('회차 설정을 읽지 못했다'));
      const issued = await this.d.tickets.issue({ saleId: sale.saleId, eventId: sale.eventId, generation: sale.issueGeneration, seats: sale.seats, eventStartsAtMs: event.eventStartsAtMs });
      await this.d.store.saveTickets({ saleId: sale.saleId, generation: sale.issueGeneration, tickets: new Map(issued.map((t) => [t.seatId, t.ticketId])), nowMs: this.d.clock.now() });
    } catch (err) {
      if (!(err instanceof PaperTicketsUnavailable)) throw err;
      this.d.logger.warn({ kind: 'walkup-issue', saleId: sale.saleId, attempts: sale.checkAttempts, err: nameOf(err.cause) }, '매표소 표를 발권하지 못했다. 다시 한다');
      await this.d.store.scheduleCheck({ saleId: sale.saleId, atMs: this.d.clock.now() + retryDelayMs(sale.checkAttempts) });
    }
  }

  async #refund(sale: WalkupSale): Promise<void> {
    const c = sale.cancellation;
    if (!c) return;
    const outcome = await this.d.refunds.cancel({ orderId: sale.saleId, cancellationId: c.cancellationId, amount: c.refundAmount, reason: `매표소 ${c.reason}`, refundAttempt: c.refundAttempt, deadlineMs: 5_000 });
    if (outcome === 'CANCELLED') return this.d.store.setRefundStatus({ saleId: sale.saleId, status: 'DONE', nowMs: this.d.clock.now() });
    if (outcome === 'REJECTED' || outcome === 'REFUND_ACCOUNT_REQUIRED') {
      this.d.logger.error({ kind: 'walkup-refund-failed', saleId: sale.saleId, cancellationId: c.cancellationId, refundAttempt: c.refundAttempt, outcome }, '매표소 환불을 결제사가 거절했다. CS 처리함에 올린다');
      return this.d.store.setRefundStatus({ saleId: sale.saleId, status: 'FAILED', nowMs: this.d.clock.now() });
    }
    if (sale.checkAttempts === REFUND_ALERT_ATTEMPTS) this.d.logger.error({ kind: 'walkup-refund-overdue', saleId: sale.saleId, cancellationId: c.cancellationId }, '매표소 환불의 결과를 오래 모른다. 계속 다시 한다');
    await this.d.store.scheduleCheck({ saleId: sale.saleId, atMs: this.d.clock.now() + retryDelayMs(sale.checkAttempts) });
  }
}

const nameOf = (err: unknown): string => (err instanceof Error ? err.name : typeof err);
