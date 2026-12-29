// 그림 크게 보기의 확대·이동 계산. 화면과 떼어 두어 숫자만으로 시험한다.
// 그림은 보는 칸 한가운데에 맞춰 놓고(배율 1), x·y는 거기서 옮긴 거리(px)다.

export interface View {
  scale: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
export const STEP = 1.4;
export const FITTED: View = { scale: 1, x: 0, y: 0 };

/** 그림을 칸 안에 다 보이게 맞춘 크기. 작은 그림을 늘리지는 않는다 */
export function fittedSize(image: Size, box: Size): Size {
  if (image.width === 0 || image.height === 0) return { width: 0, height: 0 };
  const ratio = Math.min(1, box.width / image.width, box.height / image.height);
  return { width: image.width * ratio, height: image.height * ratio };
}

/** 그림이 칸보다 큰 만큼만 옮길 수 있다. 칸보다 작은 방향은 가운데에 둔다 */
export function clampView(view: View, fitted: Size, box: Size): View {
  const reach = (length: number, room: number) => Math.max(0, (length * view.scale - room) / 2);
  const within = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value)) + 0;
  return { scale: view.scale, x: within(view.x, reach(fitted.width, box.width)), y: within(view.y, reach(fitted.height, box.height)) };
}

/** 가리킨 자리(칸 한가운데 기준)가 그대로 머물게 확대·축소한다 */
export function zoomAt(view: View, factor: number, at: Point, fitted: Size, box: Size): View {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
  const ratio = scale / view.scale;
  return clampView({ scale, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }, fitted, box);
}

export const moveBy = (view: View, by: Point, fitted: Size, box: Size): View => clampView({ ...view, x: view.x + by.x, y: view.y + by.y }, fitted, box);

export const canMove = (view: View, fitted: Size, box: Size): boolean => fitted.width * view.scale > box.width + 1 || fitted.height * view.scale > box.height + 1;
