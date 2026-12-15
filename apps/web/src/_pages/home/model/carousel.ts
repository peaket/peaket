/**
 * 배너 장 i가 지금 장에서 떨어진 칸 수(왼쪽 음수, 오른쪽 양수). 끝과 처음이 이어지도록 가까운 쪽으로 잰다.
 * 두 장이면 다른 한 장은 늘 오른쪽이다(왼쪽 화살표로도 같은 장이 나온다).
 */
export function offsetOf(i: number, index: number, n: number): number {
  const ahead = (i - index + n) % n;
  return ahead > n / 2 ? ahead - n : ahead;
}
