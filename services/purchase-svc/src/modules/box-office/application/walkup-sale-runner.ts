// 매표소 판매 실행기(ADR-0648, docs/features/box-office.md §5). 모든 파드가 1초 [가정]마다 살필 때가 된 판매를 짧게 잡아 한 걸음씩 옮긴다.
// 잡을 때 다음 시각을 미리 밀므로 두 파드가 같은 판매를 함께 부르지 않는다. 겹쳐도 상태는 조건부 쓰기로 한 번만 바뀐다.
// 회차 취소가 확정된 회차는 매표소를 닫고 판매를 모두 끝낸다: 잡은 것은 풀고, 결제 중인 것은 닫고, 판 것은 전액 돌려준다.
// 연기가 확정된 회차는 매표소를 닫고 끝나지 않은 판매만 끝낸다. 판 표는 바뀐 날짜에 그대로 쓴다(ADR-0691).
import { type Clock, errorSummary, uuidv7 } from '@peaket/platform';
import { type BoxOfficeLogger, type PaperTickets, PaperTicketsUnavailable, type WalkupSaleStore } from '../domain/ports.js';
import { fullRefundOf, ticketsReady, type WalkupSale } from '../domain/walkup-sale.js';
import type { SettleWalkupSale } from './settle-walkup-sale.js';

/** 살피는 주기 [가정] */
export const WALKUP_TICK_MS = 1_000;
/** 한 번에 잡는 판매 수 [가정] */
const BATCH = 20;
/** 잡은 판매를 다른 파드가 다시 잡지 않는 시간 [가정]. 바깥 호출 한 번의 상한(5초)보다 길다 */
const CLAIM_HOLD_MS = 15_000;
/** 취소·연기된 회차를 살피는 주기: 틱 10번마다(약 10초) [가정] */
const EVENT_CHANGES_EVERY_TICKS = 10;

export interface WalkupSaleRunnerDeps {
  readonly store: WalkupSaleStore;
  readonly settle: SettleWalkupSale;
  readonly tickets: Pick<PaperTickets, 'voidUnlessEntered'>;
  readonly clock: Clock;
  readonly logger: BoxOfficeLogger;
}

export class WalkupSaleRunner {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;
  #ticks = 0;

  constructor(private readonly d: WalkupSaleRunnerDeps) {}

  start(): void {
    this.#timer ??= setInterval(() => void this.#tickOnce(), WALKUP_TICK_MS).unref();
  }

  /** 새로 잡지 않고, 돌던 틱이 끝나기를 기다린다 */
  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  /** 겹쳐 부르면 돌던 틱을 함께 기다린다 */
  #tickOnce(): Promise<void> {
    this.#running ??= this.tick()
      .catch((err: unknown) => this.d.logger.warn({ kind: 'walkup-runner', err: errorSummary(err) }, '매표소 판매 실행기의 한 틱이 실패했다. 다음 틱에 다시 한다'))
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async tick(): Promise<void> {
    if (this.#ticks++ % EVENT_CHANGES_EVERY_TICKS === 0) {
      await this.#endCancelledEvents();
      await this.#closePostponedEvents();
    }
    const due = await this.d.store.claimDue({ nowMs: this.d.clock.now(), holdMs: CLAIM_HOLD_MS, limit: BATCH });
    await this.#each(due, (sale) => this.d.settle.step(sale));
  }

  async #endCancelledEvents(): Promise<void> {
    await this.#each(await this.d.store.salesOfCancelledEvents(BATCH), async (sale) => {
      const nowMs = this.d.clock.now();
      await this.d.store.close({ eventId: sale.eventId, actor: {}, nowMs, force: true });
      if (sale.status === 'SOLD') {
        if (ticketsReady(sale)) await this.#refundAll(sale, nowMs);
      } else await this.#stopUnfinished(sale, 'EVENT_CANCELLED', nowMs);
    });
  }

  async #closePostponedEvents(): Promise<void> {
    for (const eventId of await this.d.store.windowsOpenThroughPostponement(BATCH)) {
      const nowMs = this.d.clock.now();
      await this.d.store.close({ eventId, actor: {}, nowMs, force: true });
      await this.#each(await this.d.store.unfinishedSales(eventId), (sale) => this.#stopUnfinished(sale, 'EVENT_POSTPONED', nowMs));
    }
  }

  /** 잡은 좌석은 풀고, 결제 중인 것은 단말기 요청을 닫게 한다. 이미 승인됐으면 팔린 것으로 끝난다 */
  async #stopUnfinished(sale: WalkupSale, detail: string, nowMs: number): Promise<void> {
    if (sale.status === 'HELD') await this.d.settle.release(sale, detail);
    else if (sale.stopRequestedAtMs === undefined) await this.d.store.requestStop({ saleId: sale.saleId, actor: {}, nowMs });
  }

  /** 회차 취소는 입장 여부와 관계없이 전액 돌려준다(온라인과 같다, docs/features/transfer-refund.md §5). 입장한 표는 그대로 두고 판매만 끝낸다 */
  async #refundAll(sale: WalkupSale, nowMs: number): Promise<void> {
    try {
      await this.d.tickets.voidUnlessEntered({ saleId: sale.saleId, eventId: sale.eventId, generation: sale.issueGeneration });
    } catch (err) {
      if (err instanceof PaperTicketsUnavailable) return;
      throw err;
    }
    await this.d.store.cancel({ saleId: sale.saleId, cancellationId: uuidv7(this.d.clock), reason: 'EVENT_CANCELLED', refunds: fullRefundOf(sale), actor: {}, nowMs });
  }

  /** 하나가 실패해도 나머지를 이어 간다 */
  async #each(sales: readonly WalkupSale[], work: (sale: WalkupSale) => Promise<void>): Promise<void> {
    await Promise.all(
      sales.map((sale) =>
        work(sale).catch((err: unknown) => this.d.logger.warn({ kind: 'walkup-runner', saleId: sale.saleId, err: errorSummary(err) }, '매표소 판매 하나를 옮기지 못했다. 다시 한다')),
      ),
    );
  }
}
