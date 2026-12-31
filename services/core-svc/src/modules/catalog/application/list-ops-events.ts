// 유스케이스: 관제가 지켜볼 회차 고르기(openapi listOpsEvents, ADR-0650). 관제 화면은 회차 ID를 손으로 적지 않고 여기서 고른다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { OPS_EVENT_LIST_STORE, opsEventFilterOf, type OpsEventListStore, type OpsEventRow } from '../domain/ops-event-list.js';
import { saleEndsAt } from '../domain/production.js';

const DEFAULT_LIMIT = 30;

const viewOf = ({ extraOpenAt, ...row }: OpsEventRow) => ({
  ...row,
  ...(extraOpenAt ? { extraOpenAt: extraOpenAt.toISOString() } : {}),
  openAt: row.openAt.toISOString(),
  saleEndsAt: saleEndsAt(row).toISOString(),
  startsAt: row.startsAt.toISOString(),
});

@Injectable()
export class ListOpsEvents {
  constructor(
    @Inject(OPS_EVENT_LIST_STORE) private readonly store: OpsEventListStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async run(input: { q?: string | undefined; limit?: number | undefined }) {
    const limit = input.limit ?? DEFAULT_LIMIT;
    // 하나 더 읽어 뒤가 남았는지 안다
    const rows = await this.store.nearestEvents({ filter: opsEventFilterOf(input.q), now: new Date(this.clock.now()), limit: limit + 1 });
    return { items: rows.slice(0, limit).map(viewOf), hasMore: rows.length > limit };
  }
}
