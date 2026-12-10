// 유스케이스: 수요 예측 입력(내부 GET /internal/v1/events/{eventId}/demand-inputs, ADR-0416 결정 2).
// ops-svc가 예측을 계산한다. core는 회차별 오픈 알림 구독 수와 지금 규모만 넘긴다(계정 없음, ADR-0078 결정 1).
// 판매 승인 전 회차도 보여야 하므로 공개 카탈로그가 아니라 관제 저장소에서 회차의 공연·판매자를 찾는다.
import { Inject, Injectable } from '@nestjs/common';
import { DEMAND_SUBSCRIBER_SOURCE, type DemandSubscriberSource } from '../domain/demand-ports.js';
import { OPS_SALE_STORE, type SaleStore } from '../domain/sale-ports.js';
import type { ShowScale } from '../domain/show-scale.js';
import { notFound } from './problems.js';

export interface DemandInputs {
  readonly eventId: string;
  readonly subscribers: number;
  /** 판매 승인 전·추가 회차라 규모가 없으면 null */
  readonly currentScale: ShowScale | null;
}

@Injectable()
export class GetDemandInputs {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly sales: SaleStore,
    @Inject(DEMAND_SUBSCRIBER_SOURCE) private readonly source: DemandSubscriberSource,
  ) {}

  async get(eventId: string): Promise<DemandInputs> {
    const id = eventId.toLowerCase();
    const owner = await this.sales.eventOwner(id);
    if (!owner) throw notFound();
    const state = await this.sales.read(owner.productionId, owner.tenantId);
    const event = state?.events.find((e) => e.eventId === id);
    const added = state?.addedEvents.find((e) => e.eventId === id);
    if (!event && !added) throw notFound();
    return { eventId: id, subscribers: await this.source.subscribers(id), currentScale: event?.scale ?? null };
  }
}
