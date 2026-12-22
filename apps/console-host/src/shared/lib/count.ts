/**
 * 목록 머리의 수. 목록을 받지 못했거나 아직 받는 중이면 '—'다. 받지 못한 것을 '0건'이라고 적으면 없는 것으로 읽힌다.
 * 다시 읽다 실패했어도 앞서 받은 줄이 화면에 있으면 그 수를 적는다.
 */
export function countText(known: boolean, n: number, unit = '건'): string {
  return known || n > 0 ? `${n}${unit}` : '—';
}
