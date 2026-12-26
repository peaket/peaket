// 자동 배정이 먼저 주는 좌석(ADR-0608 결정 4, POL-035). 템플릿 10종에서 결과를 눈으로 보는 것은 파트너 에디터의 미리보기다.
import { describe, expect, test } from 'vitest';
import { seatScorer, stageCenterOf } from '../src/auto-order/index.js';

const rect = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const best = (seats: { x: number; y: number }[], focus: { x: number; y: number }, n: number) => {
  const score = seatScorer(seats, focus);
  return [...seats].sort((a, b) => score(a) - score(b)).slice(0, n);
};

describe('ADR-0608 자동 배정 차례', () => {
  test('AO-01 기준점은 무대의 무게중심이고, 여럿이면 넓이로 나눈다. 무대가 없으면 없다', () => {
    expect(stageCenterOf([{ points: rect(100, 0, 200, 100) }])).toEqual({ x: 200, y: 50 });
    expect(stageCenterOf([{ points: rect(0, 0, 100, 100) }, { points: rect(1000, 0, 100, 300) }])).toEqual({ x: 800, y: 125 });
    expect(stageCenterOf([])).toBeUndefined();
  });

  test('AO-02 앞을 보는 공연장은 첫 줄 가운데부터 주고, 맨 앞 가장자리보다 몇 줄 뒤의 가운데를 먼저 준다', () => {
    const seats = Array.from({ length: 20 * 41 }, (_, i) => ({ x: (i % 41) * 50 - 1000, y: 500 + Math.floor(i / 41) * 90 }));
    expect(best(seats, { x: 0, y: 0 }, 1)).toEqual([{ x: 0, y: 500 }]);
    const score = seatScorer(seats, { x: 0, y: 0 });
    expect(score({ x: 0, y: 500 + 5 * 90 })).toBeLessThan(score({ x: 1000, y: 500 }));
    expect(score({ x: 300, y: 600 })).toBe(score({ x: -300, y: 600 }));
  });

  test('AO-03 가운데 무대는 어느 쪽이든 가까운 자리부터다', () => {
    const seats = Array.from({ length: 360 }, (_, i) => [500, 1000].map((r) => ({ x: Math.round(r * Math.cos((i * Math.PI) / 180)), y: Math.round(r * Math.sin((i * Math.PI) / 180)) }))).flat();
    expect(best(seats, { x: 0, y: 0 }, 360).every((p) => Math.hypot(p.x, p.y) < 502)).toBe(true);
  });

  test('AO-04 좌석을 넘기는 차례가 달라도 점수가 같고, 좌석이 없거나 한곳뿐이어도 수가 나온다', () => {
    const seats = Array.from({ length: 500 }, (_, i) => ({ x: (i * 7919) % 3001, y: (i * 104729) % 2003 }));
    const [a, b] = [seatScorer(seats, { x: 1500, y: 0 }), seatScorer([...seats].reverse(), { x: 1500, y: 0 })];
    for (const p of seats) expect(a(p)).toBe(b(p));
    expect(seatScorer([], { x: 0, y: 0 })({ x: 3, y: 4 })).toBe(5);
    expect(seatScorer([{ x: 1, y: 1 }], { x: 1, y: 1 })({ x: 1, y: 1 })).toBe(0);
  });
});
