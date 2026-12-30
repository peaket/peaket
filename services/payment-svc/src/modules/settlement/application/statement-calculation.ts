// 회차·상품 정산서 계산(settlement §4·§4.5). 계산 = 통지라 계산한 정산서는 바로 NOTIFIED로 넣는다(ADR-0368 결정 1).
// 결제 원장은 payment-svc의 payment 표만 읽고, 상품 주문 원천은 core-svc shop 내부 HTTP다.
import { uuidv7 } from '@peaket/platform';
import { addBusinessDays as addKstBusinessDays, isFirstBusinessDayOfKstWeek, previousKstWeek } from '../domain/business-calendar.js';
import type { DueEvent } from '../domain/ports.js';
import {
  calculateEventStatement,
  calculateProductStatement,
  DISPUTE_WINDOW_BUSINESS_DAYS,
  type Pg,
  PG_STORES,
  type PgStore,
  productLinesToSettle,
  type ProductReturnFee,
  type ProductSettlementItem,
  settledProductsOf,
  SettlementProblem,
  statementNotifiedEvent,
  type StatementRecord,
  type StatementSource,
  type StatementView,
  statementView,
} from '../domain/settlement.js';
import type { SettlementDeps } from './settlement-deps.js';
import { guard } from './settlement-problems.js';
import { holidaysOf, statementAudit } from './statement-transitions.js';

export type StatementCalculationDeps = Pick<SettlementDeps, 'store' | 'payments' | 'products' | 'events' | 'eventCommission' | 'clock' | 'commissionRateBp' | 'log' | 'holidays'>;

/** 상품 정산서 한 판에 드는 것: 한 판매자의 한 결제사·상점 */
interface ProductGroup {
  readonly promoterId: string;
  readonly pg: Pg;
  readonly pgStore: PgStore;
  readonly items: ProductSettlementItem[];
  readonly returnFees: ProductReturnFee[];
}

export class StatementCalculation {
  constructor(private readonly d: StatementCalculationDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /** 계산 = 통지(ADR-0368 결정 1). 넣었으면 NOTIFIED 레코드, 부분 유일에 걸렸으면 undefined */
  async #insertNotified(record: StatementRecord, sources: readonly StatementSource[], now: Date): Promise<StatementRecord | undefined> {
    const disputeDueAt = addKstBusinessDays(now, DISPUTE_WINDOW_BUSINESS_DAYS, holidaysOf(this.d));
    const notified: StatementRecord = { ...record, status: 'NOTIFIED', holdReason: null, disputeDueAt, adjustmentAmount: record.adjustmentAmount ?? 0, updatedAt: now };
    const audit = statementAudit(this.d.clock, record.statementId, 'CALCULATED', 'NOTIFIED', 'calculated', 'system', now);
    const event = statementNotifiedEvent(notified, 'FIRST', now, audit.auditId);
    return (await this.d.store.insertStatement(record, sources, { disputeDueAt, audit, event })) ? notified : undefined;
  }

  /** 회차 정산서 한 판을 계산한다. 결제 원장·KYC·계좌를 한 트랜잭션 밖에서 읽고 저장한다. */
  async calculateEvent(input: { promoterId: string; eventId: string; pg: Pg; pgStore: PgStore; commissionRateBp?: number; eventEndsAt?: string }): Promise<StatementView> {
    return guard(async () => {
      const existing = await this.d.store.findEventStatement(input.promoterId, input.eventId, input.pg, input.pgStore);
      if (existing) return statementView(existing);
      const now = new Date(this.d.clock.now());
      const [payments, kyc, account] = await Promise.all([this.d.payments.listEventPayments(input.eventId, input.pg, input.pgStore), this.d.store.findKyc(input.promoterId), this.d.store.findPayoutAccount(input.promoterId)]);
      // 회차 수수료율은 공연 설정·계약이 정본이다. 없으면 임의 10%를 쓰지 않고 닫는다(A1-H10).
      const commissionRateBp = input.commissionRateBp ?? (this.d.eventCommission ? await this.d.eventCommission.rateBp(input.eventId) : this.d.commissionRateBp);
      if (commissionRateBp === undefined) throw new SettlementProblem('event-commission-rate-unavailable', 503, '회차 수수료율을 확인할 수 없습니다');
      const { record, sources } = calculateEventStatement({ holidays: holidaysOf(this.d),
        promoterId: input.promoterId,
        eventId: input.eventId,
        pg: input.pg,
        pgStore: input.pgStore,
        commissionRateBp,
        payments,
        kyc,
        account,
        now,
        ...(input.eventEndsAt ? { eventEndsAt: input.eventEndsAt } : {}),
        statementId: uuidv7(this.d.clock),
      });
      const notified = await this.#insertNotified(record, sources, now);
      if (!notified) {
        const raced = await this.d.store.findEventStatement(input.promoterId, input.eventId, input.pg, input.pgStore);
        if (!raced) throw new SettlementProblem('settlement-statement-conflict', 409, '같은 회차 정산서가 이미 있습니다');
        return statementView(raced);
      }
      return statementView(notified);
    });
  }

  /**
   * 한 주의 상품 정산서. 기준일이 그 주 끝까지인데 아직 정산되지 않은 항목을 모두 싣는다(ADR-0538 결정 1):
   * 정산서가 있는 주에 뒤늦게 들어온 항목과 계산하지 못한 지난 주의 항목이 다음 정산서에 든다. 이미 알린 정산서는 고치지 않는다.
   */
  async calculateProduct(input: { periodStart: string; periodEnd: string; commissionRateBp?: number }): Promise<{ created: number; items: StatementView[] }> {
    return guard(async () => {
      if (!this.d.products) throw new SettlementProblem('product-settlement-source-unavailable', 503, '상품 정산 원천을 읽을 수 없습니다');
      if (input.periodEnd < input.periodStart) throw new SettlementProblem('settlement-period-invalid', 422, '정산 기간이 맞지 않습니다');
      const [items, returnFees] = await Promise.all([this.d.products.listUnsettledItems(input.periodEnd), this.d.products.listReturnFees?.(input.periodEnd) ?? []]);
      const carried = await this.d.store.findProductSources([...new Set([...items.flatMap((i) => [i.itemId, i.orderId]), ...returnFees.map((f) => f.refundId)])]);
      const settled = settledProductsOf(carried);
      const paidFees = new Set(carried.filter((s) => s.kind === 'RETURN_FEE').map((s) => s.sourceId));
      const groups = new Map<string, ProductGroup>();
      const groupOf = (x: Pick<ProductSettlementItem, 'promoterId' | 'pg' | 'pgStore'>): ProductGroup => {
        const key = `${x.promoterId}/${x.pg}/${x.pgStore}`;
        const group = groups.get(key) ?? { promoterId: x.promoterId, pg: x.pg, pgStore: x.pgStore, items: [], returnFees: [] };
        groups.set(key, group);
        return group;
      };
      for (const item of items) groupOf(item).items.push(item);
      for (const fee of returnFees) if (!paidFees.has(fee.refundId)) groupOf(fee).returnFees.push(fee);
      const now = new Date(this.d.clock.now());
      const out: StatementView[] = [];
      // 한 판매자의 실패가 나머지 판매자의 정산서를 막지 않는다. 다 본 뒤 첫 실패를 던져 다음 tick이 다시 하게 한다
      const failures: unknown[] = [];
      for (const group of groups.values()) {
        try {
          const made = await this.#calculateProductGroup(group, settled, input, now);
          if (!made) continue;
          carried.push(...made.sources);
          out.push(statementView(made.record));
        } catch (err) {
          failures.push(err);
        }
      }
      await this.#markSettledItems(carried);
      if (failures.length > 0) throw failures[0];
      return { created: out.length, items: out };
    });
  }

  /** 판매자·결제사·상점 한 묶음의 정산서. 이미 있거나 실을 항목이 없으면 undefined */
  async #calculateProductGroup(
    group: ProductGroup,
    settled: ReturnType<typeof settledProductsOf>,
    period: { periodStart: string; periodEnd: string },
    now: Date,
  ): Promise<{ record: StatementRecord; sources: StatementSource[] } | undefined> {
    const existing = await this.d.store.findProductStatement(group.promoterId, group.pg, group.pgStore, period.periodStart, period.periodEnd);
    if (existing) return undefined;
    const lines = productLinesToSettle(group.items, settled);
    if (lines.length === 0 && group.returnFees.length === 0) return undefined;
    const [kyc, account] = await Promise.all([this.d.store.findKyc(group.promoterId), this.d.store.findPayoutAccount(group.promoterId)]);
    const { record, sources } = calculateProductStatement({ holidays: holidaysOf(this.d), periodStart: period.periodStart, periodEnd: period.periodEnd, items: lines, returnFees: group.returnFees, kyc, account, now, statementId: uuidv7(this.d.clock) });
    const notified = await this.#insertNotified(record, sources, now);
    return notified ? { record: notified, sources: [...sources] } : undefined;
  }

  /** 정산서에 든 항목과 반품 배송비를 core에 알린다. 알리지 못해도 정산서는 그대로이고, 다음 계산이 같은 항목을 다시 받아 다시 알린다 */
  async #markSettledItems(sources: readonly StatementSource[]): Promise<void> {
    const marksOf = new Map<string, { itemIds: string[]; refundIds: string[] }>();
    for (const s of sources) {
      if (s.kind !== 'GROSS' && s.kind !== 'RETURN_FEE') continue;
      const marks = marksOf.get(s.statementId) ?? { itemIds: [], refundIds: [] };
      (s.kind === 'GROSS' ? marks.itemIds : marks.refundIds).push(s.sourceId);
      marksOf.set(s.statementId, marks);
    }
    for (const [statementId, { itemIds, refundIds }] of marksOf) {
      try {
        await this.d.products?.markSettled?.(statementId, itemIds, ...(refundIds.length > 0 ? [refundIds] : []));
      } catch (e) {
        this.d.log?.productMarksDeferred?.({ statementId, reason: e instanceof Error ? e.name : 'unknown', at: this.#now() });
        return;
      }
    }
  }

  /** 그 시각(KST)이 주의 첫 영업일이면 계산할 지난주 월~일, 아니면 undefined(상품 정산서, settlement §4.5, ADR-0368 결정 12) */
  productPeriodFor(at: Date): { periodStart: string; periodEnd: string } | undefined {
    return isFirstBusinessDayOfKstWeek(at, holidaysOf(this.d)) ? previousKstWeek(at) : undefined;
  }

  /**
   * 회차 종료 뒤 스케줄러가 부른다. 결제가 있는 결제사만 계산하고, 이미 있으면 기존 정산서를 돌려준다.
   * 목록을 끝까지 읽는다(limit은 한 쪽의 크기). 한 회차의 실패가 나머지를 막지 않으며, 다 본 뒤 첫 실패를 던져 다음 tick이 다시 하게 한다
   */
  async calculateDueEvents(through: string, limit = 100): Promise<{ calculated: number; items: StatementView[] }> {
    return guard(async () => {
      if (!this.d.events) throw new SettlementProblem('event-settlement-source-unavailable', 503, '회차 정산 원천을 읽을 수 없습니다');
      const items: StatementView[] = [];
      const failures: unknown[] = [];
      let after: string | undefined;
      for (;;) {
        const due = await this.d.events.listDue(through, limit, after);
        for (const e of due) {
          try {
            items.push(...(await this.#calculateDueEvent(e)));
          } catch (err) {
            failures.push(err);
          }
        }
        const last = due.at(-1)?.eventId;
        // after를 모르는 옛 core-svc는 같은 쪽을 다시 준다. 그때는 여기서 멈춘다
        if (due.length < limit || last === undefined || last === after) break;
        after = last;
      }
      if (failures.length > 0) throw failures[0];
      return { calculated: items.length, items };
    });
  }

  async #calculateDueEvent(e: DueEvent): Promise<StatementView[]> {
    const views: StatementView[] = [];
    for (const pg of ['TOSS', 'PORTONE'] as const) {
      for (const pgStore of PG_STORES) {
        const payments = await this.d.payments.listEventPayments(e.eventId, pg, pgStore);
        if (payments.length === 0) continue;
        views.push(await this.calculateEvent({ promoterId: e.promoterId, eventId: e.eventId, pg, pgStore, eventEndsAt: e.endsAt }));
      }
    }
    return views;
  }
}
