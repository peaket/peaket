// 자동 배정이 먼저 주는 좌석의 차례(ADR-0608 결정 4, POL-035). 순수 함수만 둔다.
// purchase-svc의 배정, core-svc의 저장, 파트너 에디터의 미리보기가 같은 함수를 불러 화면에서 본 차례와 실제 배정이 같다.

export interface OrderPoint {
  x: number;
  y: number;
}

type Polygon = readonly (readonly [number, number])[];

/** 좌우 치우침의 비중 [가정]. 0.5면 한 칸 옆이 반 칸 뒤와 같은 손해다(템플릿 10종으로 정했다, ADR-0608) */
export const SIDE_WEIGHT = 0.5;

function weighted(points: Polygon): { area: number; x: number; y: number } {
  let double = 0;
  let x = 0;
  let y = 0;
  points.forEach(([x0, y0], i) => {
    const [x1, y1] = points[(i + 1) % points.length]!;
    const cross = x0 * y1 - x1 * y0;
    double += cross;
    x += (x0 + x1) * cross;
    y += (y0 + y1) * cross;
  });
  if (Math.abs(double) < 1e-9) return { area: 1, x: points.reduce((n, p) => n + p[0], 0) / points.length, y: points.reduce((n, p) => n + p[1], 0) / points.length };
  return { area: Math.abs(double) / 2, x: x / (3 * double), y: y / (3 * double) };
}

/** 무대들의 무게중심(넓이 가중, 정수 cm). 무대가 없으면 undefined이고 자동 배정은 구역 차례대로다 */
export function stageCenterOf(stage: readonly { points: Polygon }[]): OrderPoint | undefined {
  const shapes = stage.filter((s) => s.points.length > 0).map((s) => weighted(s.points));
  if (shapes.length === 0) return undefined;
  const area = shapes.reduce((n, s) => n + s.area, 0);
  return { x: Math.round(shapes.reduce((n, s) => n + s.x * s.area, 0) / area), y: Math.round(shapes.reduce((n, s) => n + s.y * s.area, 0) / area) };
}

/**
 * 좌석의 점수를 매기는 함수를 만든다. 낮을수록 먼저 준다: 기준점까지의 거리 + 좌우 치우침 × SIDE_WEIGHT.
 * 좌우는 기준점에서 좌석들의 한가운데로 보는 방향에 수직인 거리다. 가운데 무대처럼 좌석이 사방에 있으면 보는 방향이 없으므로 그만큼 치우침을 덜 본다.
 * 같은 좌석과 기준점이면 늘 같은 점수다(좌석을 넘기는 차례와도 상관없다)
 */
export function seatScorer(seats: readonly OrderPoint[], focus: OrderPoint): (seat: OrderPoint) => number {
  const distanceOf = (p: OrderPoint) => Math.hypot(p.x - focus.x, p.y - focus.y);
  // 정수로 더하고 나중에 나눠, 더하는 차례가 달라도 값이 같다
  const sumX = seats.reduce((n, p) => n + p.x, 0);
  const sumY = seats.reduce((n, p) => n + p.y, 0);
  const far = seats.reduce((n, p) => Math.max(n, distanceOf(p)), 0);
  if (seats.length === 0 || far === 0) return distanceOf;
  const view = { x: sumX / seats.length - focus.x, y: sumY / seats.length - focus.y };
  const reach = Math.hypot(view.x, view.y);
  if (reach === 0) return distanceOf;
  // 좌석들의 한가운데가 가장 먼 좌석의 절반쯤에 있으면(엔드 스테이지) 치우침을 다 본다
  const weight = SIDE_WEIGHT * Math.min(1, (2 * reach) / far);
  return (p) => distanceOf(p) + weight * Math.abs(((p.x - focus.x) * view.y - (p.y - focus.y) * view.x) / reach);
}
