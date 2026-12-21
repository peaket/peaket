// 전체 배치도(CMP-021 overview, docs/design/d2-design-system.md CMP-024·§5, docs/features/seat-hold.md §10, BUILD_ORDER HOT-120).
// 전체 배치에서도 구역 면을 등급 색·남은 좌석 상태로 칠하지 않고, 좌석마다 상태 점(가능·선점·판매 등)을 그린다(ADR-0482).
// 글자는 구역 이름·등급만 쓰고 외곽선 둘레에 border를 긋는다. 남은 좌석 상태 집계는 접근성 목록의 구역 요약에만 쓴다.
import { color } from '@peaket/ds/tokens';
import { FLAG, type DecodedLayout } from './layout';
import type { ColorMode } from './paint';
import { STATE } from './wire';

/** 남은 좌석이 이 비율 이하면 '적음', 0이면 '매진'(경계는 아직 정하지 않았다, docs/design/d5 §6 33번) [가정] */
export const FEW_RATIO = 0.1;

export type SectionStatus = 'plenty' | 'few' | 'soldout';
export const STATUS_LABEL: Record<SectionStatus, string> = { plenty: '많음', few: '적음', soldout: '매진' };

/** 구역마다 좌석이 가장 많은 등급의 tiers 색인(같으면 앞 등급) */
export function sectionTiers(L: DecodedLayout): Uint8Array {
  const out = new Uint8Array(L.S);
  const count = new Uint32Array(16);
  for (let s = 0; s < L.S; s++) {
    count.fill(0);
    for (let k = L.sectionStart[s]!; k <= L.sectionEnd[s]!; k++) count[L.attr[k]! & 15]!++;
    let best = 0;
    for (let t = 1; t < 16; t++) if (count[t]! > count[best]!) best = t;
    out[s] = best;
  }
  return out;
}

/** 구역마다 좌석이 하나라도 있는 등급 색인 비트(비트 t = tiers[t]가 있다) */
export function sectionTierMask(L: DecodedLayout): Uint16Array {
  const out = new Uint16Array(L.S);
  for (let s = 0; s < L.S; s++) for (let k = L.sectionStart[s]!; k <= L.sectionEnd[s]!; k++) out[s]! |= 1 << (L.attr[k]! & 15);
  return out;
}

/** 구역 하나의 남은 좌석(판매 제외 좌석은 세지 않는다)과 상태 */
export function sectionStatus(L: DecodedLayout, state: Uint8Array, s: number): { free: number; sellable: number; status: SectionStatus } {
  let free = 0;
  let sellable = 0;
  for (let k = L.sectionStart[s]!; k <= L.sectionEnd[s]!; k++) {
    if ((L.attr[k]! >> 4) & FLAG.EXCLUDED) continue;
    sellable++;
    if (state[k] === STATE.AVAILABLE) free++;
  }
  const status: SectionStatus = free === 0 ? 'soldout' : free / sellable <= FEW_RATIO ? 'few' : 'plenty';
  return { free, sellable, status };
}

/** 전체 배치도에 쓰는 색(토큰). 외곽 틀은 연한 회색 바탕과 2px 진한 회색 테두리다 */
export function overviewPalette(mode: ColorMode) {
  const c = color[mode];
  return {
    bg: c.surface,
    line: c.border,
    ink: c.text,
    stage: c.text,
    text: c.text,
    frameFill: c['surface-basement'],
    frameLine: c['border-input'],
  };
}

/** 점(세계 좌표)이 다각형 안인가(짝수-홀수 규칙) */
export function pointInPolygon(points: ReadonlyArray<readonly [number, number]>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
