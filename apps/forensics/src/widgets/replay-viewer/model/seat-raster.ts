// 좌석맵 그림을 화소 배열에 만든다. 정본: docs/features/forensic-replay.md §3.4 '바뀐 좌석만'·§7.1, 시험 FX-T5.
// 3만 석을 좌석마다 캔버스 명령(칠하기·빗금)으로 그리면 한 번에 수십 ms가 든다. 모양이 같은 칸은 그림 조각 하나를 만들어 두고 화소를 베낀다.
// 캔버스를 만지지 않는다. 조각은 화면(SeatReplay)이 캔버스로 그려 넘긴다.
import type { SeatCamera, SeatGrid } from './seat-view.ts';

/** 좌석 하나의 모양. 값이 같으면 그림도 같다 */
export interface SeatLook {
  /** [상태]는 좌석 상태, [경합]·[이탈]은 단계(0~3) */
  value: number;
  /** [상태] 레이어면 참(무늬와 경합 표시를 그린다) */
  stateLayer: boolean;
  dimmed: boolean;
  marked: boolean;
  highlighted: boolean;
}

const DIMMED = 4;
const MARKED = 8;
const HIGHLIGHTED = 16;
const LAYERED = 32;

export function lookOf(code: number): SeatLook {
  return {
    value: code & 3,
    stateLayer: (code & LAYERED) === 0,
    dimmed: (code & DIMMED) !== 0,
    marked: (code & MARKED) !== 0,
    highlighted: (code & HIGHLIGHTED) !== 0,
  };
}

/** 좌석마다의 모양 번호. marks가 null이면 [경합]·[이탈] 레이어다(values는 단계) */
export function seatLooks(values: Uint8Array, dimmed: Uint8Array, marks: Uint8Array | null, highlighted: readonly number[]): Uint8Array {
  const out = new Uint8Array(dimmed.length);
  for (let seat = 0; seat < out.length; seat += 1) {
    out[seat] = (values[seat] & 3) | (dimmed[seat] === 1 ? DIMMED : 0) | (marks === null ? LAYERED : marks[seat] === 1 ? MARKED : 0);
  }
  for (const seat of highlighted) if (seat < out.length) out[seat] |= HIGHLIGHTED;
  return out;
}

/** 모양 번호와 칸 크기로 칸 그림(w×h 화소, 불투명)을 준다 */
export type SeatSprite = (code: number, w: number, h: number) => Uint32Array;

/** 만들어 둔 칸 그림이 이만큼 쌓이면 비운다(확대하는 동안 칸 크기가 계속 바뀐다) */
const SPRITE_CAP = 256;

export interface SeatRaster {
  /** 화소를 새 모양에 맞춘다. 바뀐 좌석이 없으면 거짓이다 */
  update(grid: SeatGrid, camera: SeatCamera, looks: Uint8Array): boolean;
}

/** pixels는 width×height 화소다. 격자와 카메라가 앞과 같으면 모양이 바뀐 좌석만 다시 베낀다 */
export function createSeatRaster(pixels: Uint32Array, width: number, height: number, background: number, draw: SeatSprite): SeatRaster {
  const sprites = new Map<number, Uint32Array>();
  let last: { grid: SeatGrid; camera: SeatCamera; looks: Uint8Array } | null = null;

  const spriteOf = (code: number, w: number, h: number): Uint32Array => {
    const key = (w * 4096 + h) * 64 + code;
    let sprite = sprites.get(key);
    if (sprite === undefined) {
      if (sprites.size >= SPRITE_CAP) sprites.clear();
      sprite = draw(code, w, h);
      sprites.set(key, sprite);
    }
    return sprite;
  };

  const blit = (sprite: Uint32Array, x: number, y: number, w: number, h: number): void => {
    const x0 = Math.max(0, x);
    const x1 = Math.min(width, x + w);
    const y1 = Math.min(height, y + h);
    for (let row = Math.max(0, y); row < y1; row += 1) {
      let from = (row - y) * w + (x0 - x);
      for (let at = row * width + x0; at < row * width + x1; at += 1) {
        pixels[at] = sprite[from];
        from += 1;
      }
    }
  };

  return {
    update(grid, camera, looks) {
      const before = last !== null && last.grid === grid && last.camera === camera && last.looks.length === looks.length ? last.looks : null;
      if (before === null) pixels.fill(background);
      const { scale, tx, ty } = camera;
      const size = grid.cell * scale;
      let changed = before === null;
      for (let seat = 0; seat < looks.length; seat += 1) {
        const code = looks[seat];
        if (before !== null && before[seat] === code) continue;
        const left = (grid.originX + (seat % grid.columns) * grid.cell) * scale + tx;
        const top = (grid.originY + Math.floor(seat / grid.columns) * grid.cell) * scale + ty;
        if (left >= width || top >= height || left + size <= 0 || top + size <= 0) continue;
        // 칸 좌표를 반올림해 칸 사이 틈이 생기지 않게 한다
        const x = Math.round(left);
        const y = Math.round(top);
        const w = Math.round(left + size) - x;
        const h = Math.round(top + size) - y;
        blit(spriteOf(code, w, h), x, y, w, h);
        changed = true;
      }
      last = { grid, camera, looks };
      return changed;
    },
  };
}
