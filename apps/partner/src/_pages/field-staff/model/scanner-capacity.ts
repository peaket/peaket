// 게이트 구역마다 권장하는 스캐너 대수(SCR-037 ⑥, docs/features/offline-gate.md §0 '스캐너 대수 산정', ADR-0708).
// 정본의 어림 식을 그대로 계산한다. 도착이 흔들리는 만큼은 예비로 더하고, 큰 공연은 모의로 다시 본다.

/** 스캐너 한 대가 1분에 들이는 사람. 정본 예시와 화면이 함께 쓰는 하나뿐인 값이고, 현장에서 잰 값이 나오면 여기만 바꾼다 */
export const SCANNER_ENTRIES_PER_MINUTE = 8;
/** 줄 서는 시간의 목표(분) [가정] */
const MAX_WAIT_MINUTES = 10;
/** 절반은 마지막 30분에, 나머지는 그 앞 60분에 온다 [가정] */
const LAST_MINUTES = 30;
const EARLY_MINUTES = 60;
/** 고장·배터리에 대비한 예비의 비율 [가정]. 적어도 한 대다 */
const SPARE_RATIO = 0.1;

export interface RecommendedScanners {
  /** 예비까지 더한 대수 */
  readonly total: number;
  readonly spare: number;
}

/** 표가 없으면 undefined다 */
export function recommendedScannersOf(tickets: number): RecommendedScanners | undefined {
  if (tickets <= 0) return undefined;
  let working = 1;
  while (longestWaitMinutes(tickets, working) > MAX_WAIT_MINUTES) working += 1;
  const spare = Math.ceil(working * SPARE_RATIO);
  return { total: working + spare, spare };
}

/** 화면 글. 표가 없으면 undefined다 */
export function recommendedScannersText(tickets: number): string | undefined {
  const recommended = recommendedScannersOf(tickets);
  return recommended && `권장 ${recommended.total}대(예비 ${recommended.spare}대 포함)`;
}

/** 공연 시작까지 1분씩 넘기며 줄의 길이를 세고, 가장 오래 기다린 시간을 준다 */
function longestWaitMinutes(tickets: number, scanners: number): number {
  const perMinute = scanners * SCANNER_ENTRIES_PER_MINUTE;
  const arrivals = [...Array<number>(EARLY_MINUTES).fill(tickets / 2 / EARLY_MINUTES), ...Array<number>(LAST_MINUTES).fill(tickets / 2 / LAST_MINUTES)];
  let line = 0;
  let longest = 0;
  for (const arrived of arrivals) {
    line = Math.max(0, line + arrived - perMinute);
    longest = Math.max(longest, line);
  }
  return longest / perMinute;
}
