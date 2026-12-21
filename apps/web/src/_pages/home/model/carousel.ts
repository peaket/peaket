/**
 * 배너 장 i가 지금 장에서 떨어진 칸 수(왼쪽 음수, 오른쪽 양수). 끝과 처음이 이어지도록 가까운 쪽으로 잰다.
 * 두 장이면 다른 한 장은 늘 오른쪽이다(왼쪽 화살표로도 같은 장이 나온다).
 */
export function offsetOf(i: number, index: number, n: number): number {
  const ahead = (i - index + n) % n;
  return ahead > n / 2 ? ahead - n : ahead;
}

/** 무한 트랙의 한 칸: 실제 장이거나 경계를 잇는 복제 장이다 */
export interface TrackSlide {
  key: string;
  index: number;
  clone: boolean;
}

/**
 * 장 n개를 한 줄 트랙으로 펼친다. 경계에서 점프하지 않고 양옆 미리보기까지 이어지게
 * 앞쪽에 이전 두 장(마지막·그 앞)·뒤쪽에 다음 두 장(첫 장·그 다음)의 복제를 둔다.
 * 한 장이면 복제 없이 실제 장 하나만 둔다.
 */
export function trackOf(n: number): TrackSlide[] {
  if (n <= 1) return n === 1 ? [{ key: 'real-0', index: 0, clone: false }] : [];
  return [
    { key: 'clone-before-last', index: n - 2, clone: true },
    { key: 'clone-last', index: n - 1, clone: true },
    ...Array.from({ length: n }, (_, index) => ({ key: `real-${index}`, index, clone: false })),
    { key: 'clone-first', index: 0, clone: true },
    { key: 'clone-after-first', index: 1, clone: true },
  ];
}

/** 첫 실제 장이 놓인 트랙 위치(앞쪽 복제 장 두 칸 다음) */
export function startPosition(n: number): number {
  return n > 1 ? 2 : 0;
}

/** 트랙 위치에 보이는 논리 장 번호(복제 장 포함) */
export function currentIndexOf(position: number, n: number): number {
  if (n <= 1) return 0;
  return (((position - 2) % n) + n) % n;
}

/** 경계 복제 장에 닿았으면 같은 그림인 실제 장 자리로 돌려줄 위치. 아니면 null */
export function afterWrap(position: number, n: number): number | null {
  if (n <= 1) return null;
  if (position === 1) return n + 1;
  if (position === n + 2) return 2;
  if (position === 0) return n;
  if (position === n + 3) return 3;
  return null;
}

/** 한 장 이동한 트랙 위치. 트랙 끝 밖으로는 넘기지 않는다 */
export function movePosition(position: number, delta: number, n: number): number {
  if (n <= 1) return 0;
  return Math.min(n + 3, Math.max(0, position + delta));
}
