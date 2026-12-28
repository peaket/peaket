// 이전 판과 비교(d5 §7.20 ④): 두 본문을 줄 단위로 견준다. 문안은 많아야 스무 줄 남짓이라 가장 긴 공통 부분을 표로 구한다.
export interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  text: string;
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  /** common[i][j]: a의 i번째, b의 j번째부터 끝까지의 가장 긴 공통 줄 수 */
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i]! });
      i += 1;
      j += 1;
    } else if (i < a.length && (j >= b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) {
      lines.push({ kind: 'removed', text: a[i]! });
      i += 1;
    } else {
      lines.push({ kind: 'added', text: b[j]! });
      j += 1;
    }
  }
  return lines;
}

/** 바뀐 줄 수. 한 줄을 고치면 지운 줄과 더한 줄이 하나씩이라 많은 쪽을 센다 */
export const changedLineCount = (lines: readonly DiffLine[]): number =>
  Math.max(lines.filter((l) => l.kind === 'removed').length, lines.filter((l) => l.kind === 'added').length);
