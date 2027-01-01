// 유보석이 쓰는 회차 시각과 좌석(좌석맵 판 + 좌석 저장소의 비트맵, docs/features/reserved-seats.md §3.1).
import { restrictedViewSeatIds, type SaleCountsReader, type SeatMap, type SeatMapForSold, type SeatMapIndex, type SeatMapSections, type SeatMapTiers, type SeatRef } from '../../inventory/index.js';
import type { ReservedSeatCatalog } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';
import type { ReservedSeatEvent, SeatSpot, TierSeats } from '../domain/reserved-seat.js';

export class LayoutReservedSeatCatalog implements ReservedSeatCatalog {
  constructor(
    private readonly d: {
      readonly seatMap: SeatMap & SeatMapForSold & SeatMapIndex & SeatMapTiers & SeatMapSections;
      readonly counts: Pick<SaleCountsReader, 'read'>;
      /** 회차 시작이 설정에 없을 때 판매 종료에서 되돌려 계산한다(ADR-0064) */
      readonly startsAtOf: (saleEndsAtMs: number) => number;
    },
  ) {}

  async event(eventId: string): Promise<ReservedSeatEvent | undefined> {
    const config = await this.d.seatMap.config(eventId);
    if (!config) return undefined;
    const eventStartsAtMs = config.eventStartsAtMs ?? this.d.startsAtOf(config.saleEndsAtMs);
    return { eventId, onlineSaleEndsAtMs: config.saleEndsAtMs, entryOpensAtMs: config.entryOpensAtMs ?? eventStartsAtMs, eventStartsAtMs };
  }

  async spots(eventId: string, seatIds: readonly string[]): Promise<SeatSpot[] | undefined> {
    const spots = await this.#spotsOf(eventId, await this.d.seatMap.resolve(eventId, seatIds));
    return spots.length === seatIds.length ? spots : undefined;
  }

  async tiers(eventId: string): Promise<TierSeats[]> {
    const [config, layout] = await Promise.all([this.d.seatMap.config(eventId), this.d.seatMap.saleLayout(eventId)]);
    return (layout?.tiers ?? []).map(({ tierId, indexes }) => ({ tierId, tierName: config?.tierNames?.[tierId] ?? tierId, totalSeats: indexes.length }));
  }

  async sections(eventId: string): Promise<{ sectionId: string; name: string }[]> {
    const ranges = (await this.d.seatMap.sections(eventId)) ?? [];
    const firstSeats = await this.d.seatMap.byIndex(eventId, ranges.map((r) => r.from));
    return ranges.map(({ sectionId }, i) => ({ sectionId, name: sectionNameOf(firstSeats[i]?.label) ?? sectionId }));
  }

  async sectionSpots(eventId: string, sectionId: string): Promise<SeatSpot[]> {
    const range = (await this.d.seatMap.sections(eventId))?.find((r) => r.sectionId === sectionId);
    if (!range) return [];
    const indexes = Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i);
    const seats = (await this.d.seatMap.byIndex(eventId, indexes)).flatMap((ref) => ref ?? []);
    // byIndex는 판매 제외석도 준다. resolve가 판매 대상만 남긴다
    return this.#spotsOf(eventId, await this.d.seatMap.resolve(eventId, seats.map((s) => s.seatId)));
  }

  /** 좌석맵을 읽지 못했으면 표시가 없는 것으로 보지 않고 던진다 */
  async unmarkedViewSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (!(await this.d.seatMap.config(eventId))) throw new ReservedSeatProblem('seat-store-unavailable');
    const refs = await this.d.seatMap.resolve(eventId, seatIds);
    return new Set(refs.flatMap((ref) => (ref && ref.restrictedView !== true ? [ref.seatId] : [])));
  }

  restrictedViewSeatIds(eventId: string, seatIds: readonly string[]): Promise<ReadonlySet<string>> {
    return restrictedViewSeatIds(this.d.seatMap, eventId, seatIds);
  }

  async takenSeatIds(eventId: string, spots: readonly SeatSpot[]): Promise<ReadonlySet<string> | undefined> {
    const counts = await this.d.counts.read(eventId);
    if (counts.kind !== 'OK') return undefined;
    const { bitmap } = counts;
    return new Set(spots.filter(({ index }) => ((bitmap[index >> 3] ?? 0) & (0x80 >> (index & 7))) !== 0).map((s) => s.seatId));
  }

  async #spotsOf(eventId: string, refs: readonly (SeatRef | undefined)[]): Promise<SeatSpot[]> {
    const tierNames = (await this.d.seatMap.config(eventId))?.tierNames;
    return refs.flatMap((ref) =>
      ref
        ? [{ seatId: ref.seatId, index: ref.index, sectionId: ref.sectionId, sectionIndex: ref.sectionIndex, seatOffset: ref.seatOffset, tierId: ref.tierId, tierName: tierNames?.[ref.tierId] ?? ref.tierId, label: ref.label ?? ref.seatId, gateZone: ref.gateZone ?? '' }]
        : [],
    );
  }
}

/** '1층 A구역 3열 12번' → '1층 A구역'. 열이 없는 이름이면 undefined */
const sectionNameOf = (label: string | undefined): string | undefined => label?.match(/^(.+?)\s+\S+열/)?.[1];
