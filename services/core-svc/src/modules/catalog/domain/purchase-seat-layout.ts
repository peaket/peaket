// 구매 서버가 읽는 회차 좌석맵 문서(ADR-0610 결정 1, docs/features/seat-hold.md §2 '운영 좌석맵 판'). 순수 함수라 저장소를 모른다.
// 모양은 purchase-svc parseEventSeatMapFile이 받는 판 파일과 같다. 두 쪽이 어긋나지 않는지는 test-int/seat-layout-chain이 실제 해석기로 본다.
import { acceptsVirtualAccount, saleEndsAt } from './production.js';
import type { LayoutDoc } from './seatmap-layout.js';

/** 회차 하나의 판매 값(event·production 행) */
export interface PurchaseLayoutEvent {
  /** 회차 행의 판. 재승인마다 오른다 */
  rev: number;
  title: string;
  perPersonLimit: number;
  openAt: Date;
  startsAt: Date;
  entryOpensAt: Date | null;
  virtualAccountAllowed: boolean;
  /** 판매 승인 때 정한 공연 규모 */
  scale: string | null;
}

export interface SeatLayoutVersion {
  layoutVersion: number;
  rev: number;
}

export const SEAT_LAYOUT_READER = Symbol('SEAT_LAYOUT_READER');
/** 판매 승인된 공연의 게시한 판만 준다. 회차가 없거나, 승인 전이거나, 게시 전이면 모두 undefined다(ADR-0610 결정 2) */
export interface SeatLayoutReader {
  version(eventId: string): Promise<SeatLayoutVersion | undefined>;
  /** 문서의 JSON 글 */
  document(eventId: string): Promise<string | undefined>;
}

/** 결제 주문명 길이 상한과 받지 않는 글자(purchase-svc seat-layout.ts ORDER_NAME_*와 같은 규칙) */
const ORDER_NAME_MAX = 100;
const ORDER_NAME_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0]/gu;

/** 공연 제목을 결제 주문명으로 바꾼다. 남는 글자가 없으면 undefined(결제 시도가 기본 이름을 쓴다) */
export function orderNameOf(title: string): string | undefined {
  const name = [...title.replace(ORDER_NAME_FORBIDDEN, '')].slice(0, ORDER_NAME_MAX).join('').trim();
  return name === '' ? undefined : name;
}

/** 배치본 판 하나에서 정해지는 부분(가격 등급·구역·좌석·기준점)의 JSON 칸들. 같은 판이면 늘 같은 글이다 */
export function layoutFields(doc: LayoutDoc, version: number): string {
  const fields = {
    tierPrices: Object.fromEntries(doc.priceTiers.map((t) => [t.tierId, t.price])),
    tierNames: Object.fromEntries(doc.priceTiers.map((t) => [t.tierId, t.name])),
    layout: {
      layoutVersion: version,
      ...(doc.autoAssignFocus !== undefined ? { autoAssignFocus: doc.autoAssignFocus } : {}),
      sections: doc.sections.map((s) => ({
        sectionId: s.sectionId,
        name: s.name,
        ...(s.tierId !== undefined ? { tierId: s.tierId } : {}),
        ...(s.gateZone !== undefined ? { gateZone: s.gateZone } : {}),
        ...(s.seatIndexRange !== undefined ? { seatIndexRange: s.seatIndexRange } : {}),
        // 이름은 팬 좌석 화면과 같은 글이다(packages/seatmap engine.ts)
        seats: s.seats.map((seat) => ({ ...seat, label: `${s.name} ${seat.row}열 ${seat.number}번` })),
      })),
    },
  };
  return JSON.stringify(fields).slice(1, -1);
}

/** 회차 값과 판의 칸들을 문서 하나로 합친다. 5만 석을 회차마다 다시 만들지 않게 판의 칸은 글로 받는다 */
export function seatLayoutDocument(e: PurchaseLayoutEvent, fields: string): string {
  const orderName = orderNameOf(e.title);
  const head = {
    perAccountLimit: e.perPersonLimit,
    saleEndsAt: saleEndsAt(e).toISOString(),
    saleOpensAt: e.openAt.toISOString(),
    ...(orderName !== undefined ? { orderName } : {}),
    ...(e.entryOpensAt !== null ? { entryOpensAt: e.entryOpensAt.toISOString() } : {}),
    virtualAccountAllowed: acceptsVirtualAccount(e),
  };
  return `${JSON.stringify(head).slice(0, -1)},${fields}}`;
}
