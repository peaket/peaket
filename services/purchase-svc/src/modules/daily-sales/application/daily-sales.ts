// 파트너가 보는 날짜별 판매표(ADR-0720 결정 3). 장부를 크게 훑는 읽기라 회차마다 1분 [가정]에 한 번만 센다.
// 회차의 주인은 기억한 값이 있어도 요청마다 확인한다.
import type { Clock } from '@peaket/platform';
import { BoxOfficeProblem, type EventOwners } from '../../box-office/index.js';
import { type DailySalesReader, type DailySalesRow, type SalesCounts, totalOf } from '../domain/daily-sales.js';
import { DailySalesProblem } from '../domain/problems.js';

const KEEP_MS = 60_000;

export interface DailySalesView {
  readonly eventId: string;
  readonly asOfMs: number;
  readonly days: readonly DailySalesRow[];
  readonly total: SalesCounts;
  readonly allTime: SalesCounts;
}

/** 기간의 첫날과 마지막 날(둘 다 포함, YYYY-MM-DD). 없으면 그쪽 끝이 없다 */
export interface SalesPeriod {
  readonly from?: string;
  readonly to?: string;
}

interface Counted {
  readonly atMs: number;
  readonly rows: Promise<readonly DailySalesRow[]>;
}

export class DailySales {
  readonly #counted = new Map<string, Counted>();

  constructor(private readonly d: { readonly owners: Pick<EventOwners, 'promoterOf'>; readonly reader: DailySalesReader; readonly clock: Clock }) {}

  /** @throws DailySalesProblem not-found(없는 회차와 남의 회차), dependency-unavailable(주인을 확인하지 못함) */
  async view({ eventId, tenantId, from, to }: { readonly eventId: string; readonly tenantId: string } & SalesPeriod): Promise<DailySalesView> {
    if ((await this.#promoterOf(eventId)) !== tenantId) throw new DailySalesProblem('not-found');
    const { atMs, rows } = this.#count(eventId);
    const all = await rows;
    const days = all.filter(({ date }) => (from === undefined || from <= date) && (to === undefined || date <= to));
    return { eventId, asOfMs: atMs, days, total: totalOf(days), allTime: totalOf(all) };
  }

  async #promoterOf(eventId: string): Promise<string | undefined> {
    try {
      return await this.d.owners.promoterOf(eventId);
    } catch (err) {
      if (err instanceof BoxOfficeProblem && err.type === 'dependency-unavailable') throw new DailySalesProblem('dependency-unavailable');
      throw err;
    }
  }

  #count(eventId: string): Counted {
    const atMs = this.d.clock.now();
    for (const [id, c] of this.#counted) if (atMs - c.atMs >= KEEP_MS) this.#counted.delete(id);
    const kept = this.#counted.get(eventId);
    if (kept) return kept;
    const counted: Counted = { atMs, rows: this.d.reader.read(eventId) };
    this.#counted.set(eventId, counted);
    // 읽지 못한 답은 기억하지 않는다. 오류는 기다리는 쪽이 받는다
    counted.rows.catch(() => {
      if (this.#counted.get(eventId) === counted) this.#counted.delete(eventId);
    });
    return counted;
  }
}
