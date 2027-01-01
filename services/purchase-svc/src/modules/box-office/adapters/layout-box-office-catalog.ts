// 매표소가 쓰는 회차 설정과 좌석(좌석맵 판 + 좌석 저장소의 비트맵, docs/features/box-office.md §3).
import { restrictedViewSeatIds, type SaleCountsReader, type SeatMap, type SeatMapForSold, type SeatMapIndex, type SeatMapTiers, type SeatRef } from '../../inventory/index.js';
import type { BoxOfficeCatalog, BoxOfficeEvent } from '../domain/ports.js';
import type { WalkupSeat } from '../domain/walkup-sale.js';

type EventConfig = NonNullable<Awaited<ReturnType<SeatMap['config']>>>;

export class LayoutBoxOfficeCatalog implements BoxOfficeCatalog {
  constructor(
    private readonly d: {
      readonly seatMap: SeatMap & SeatMapForSold & SeatMapIndex & SeatMapTiers;
      readonly counts: Pick<SaleCountsReader, 'read'>;
      /** 회차 시작이 설정에 없을 때 판매 종료에서 되돌려 계산한다(ADR-0064) */
      readonly startsAtOf: (saleEndsAtMs: number) => number;
    },
  ) {}

  async event(eventId: string): Promise<BoxOfficeEvent | undefined> {
    const c = await this.d.seatMap.config(eventId);
    if (!c) return undefined;
    const eventStartsAtMs = c.eventStartsAtMs ?? this.d.startsAtOf(c.saleEndsAtMs);
    return {
      eventId,
      ...(c.eventTitle !== undefined ? { title: c.eventTitle } : {}),
      perAccountLimit: c.perAccountLimit,
      saleEndsAtMs: c.saleEndsAtMs,
      // 입장 시작을 모르면 공연 시작으로 본다. 매표소는 그만큼 늦게 열린다
      entryOpensAtMs: c.entryOpensAtMs ?? eventStartsAtMs,
      eventStartsAtMs,
      ...(c.refundFees !== undefined ? { refundFees: c.refundFees } : {}),
    };
  }

  async freeSeats(eventId: string): Promise<WalkupSeat[] | undefined> {
    const [config, layout, counts] = await Promise.all([this.d.seatMap.config(eventId), this.d.seatMap.saleLayout(eventId), this.d.counts.read(eventId)]);
    if (!config || !layout || counts.kind !== 'OK') return undefined;
    const { bitmap } = counts;
    const isFree = (i: number): boolean => ((bitmap[i >> 3] ?? 0) & (0x80 >> (i & 7))) === 0;
    const free = layout.tiers.flatMap((t) => t.indexes.filter(isFree)).sort((a, b) => a - b);
    const refs = await this.d.seatMap.byIndex(eventId, free);
    return refs.flatMap((ref) => walkupSeatOf(config, ref) ?? []);
  }

  async seats(eventId: string, seatIds: readonly string[]): Promise<WalkupSeat[] | undefined> {
    const [config, refs] = await Promise.all([this.d.seatMap.config(eventId), this.d.seatMap.resolve(eventId, [...seatIds].sort())]);
    if (!config) return undefined;
    const seats = refs.flatMap((ref) => walkupSeatOf(config, ref) ?? []);
    return seats.length === seatIds.length ? seats : undefined;
  }

  restrictedViewSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    return restrictedViewSeatIds(this.d.seatMap, eventId, seatIds);
  }
}

/** 가격이 없거나 0원인 좌석은 단말기로 팔 수 없어 뺀다 */
function walkupSeatOf(config: EventConfig, ref: SeatRef | undefined): WalkupSeat | undefined {
  const price = ref && config.tierPrices?.[ref.tierId];
  if (!ref || !price) return undefined;
  return {
    seatId: ref.seatId,
    index: ref.index,
    sectionId: ref.sectionId,
    sectionIndex: ref.sectionIndex,
    seatOffset: ref.seatOffset,
    tierId: ref.tierId,
    label: ref.label ?? ref.seatId,
    tierName: config.tierNames?.[ref.tierId] ?? ref.tierId,
    gateZone: ref.gateZone ?? '',
    price,
    ...(ref.restrictedView ? { restrictedView: true } : {}),
  };
}
