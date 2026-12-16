// 1초 차례의 격자 자(S-T14 ① RF-T12). 느린 연결의 묶음이 1,000ms 고정 격자의 차례마다 '차례가 된 뒤 첫 박자'에 나갔는지 본다.
// 정본: ADR-0298 결정 5, docs/features/seat-hold.md §7 '1초로 보내기'. 묶음 사이 간격은 보지 않는다: 박자가 격자 어디에 놓이느냐에 따라
// 정상 간격도 1,000ms에서 앞뒤로 박자 하나(약 100ms)까지 움직인다. 순수 계산이라 test/grid.test.ts가 Docker 없이 틀린 서버를 넣어 본다.

/** 묶음 하나: 보낸 시각(serverTimeMs)과 그 안의 마지막 sectionVersion */
export interface Sent {
  atMs: number;
  lastVersion: number;
}

/** 격자 어긋남 허용 폭 [가정]: 격자는 단조 시계, serverTimeMs는 벽시계라 29초에 최대 14.5ms(500ppm) 벌어지고, ms 버림 1ms와 박자 안의 몇 ms를 더한다 */
export const MAX_GRID_MISMATCH_MS = 20;
/** 빠른 묶음 사이 가운데값의 위쪽 끝: 박자 100ms와 한 박자씩 거른 200ms의 가운데 */
export const MAX_BEAT_MEDIAN_MS = 150;

/**
 * 느린 묶음을 모두 설명하는 periodMs 격자가 없으면 모자란 ms(양수), 있으면 0 이하.
 * k번째 묶음의 차례는 (그 앞 박자, 보낸 박자] 안에 있어야 한다. 박자 시각은 박자마다 받는 빠른 연결의 묶음(fast)에서 읽는다.
 * 같은 박자의 두 묶음은 마지막 sectionVersion이 같으므로, 번호가 더 작은 마지막 빠른 묶음이 앞 박자다.
 */
export function gridMismatchMs(slow: readonly Sent[], fast: readonly Sent[], periodMs = 1_000): number {
  if (slow.length === 0) throw new Error('느린 묶음이 없다');
  let after = -Infinity; // 첫 차례는 이보다 뒤다
  let until = Infinity; // 첫 차례는 이때거나 이보다 앞이다
  slow.forEach((s, k) => {
    const prev = fast.findLast((f) => f.lastVersion < s.lastVersion);
    if (!prev) throw new Error(`느린 묶음 ${k}번 앞의 박자를 모른다`);
    after = Math.max(after, prev.atMs - periodMs * k);
    until = Math.min(until, s.atMs - periodMs * k);
  });
  return after - until;
}

/** 이웃한 묶음 사이 ms(받은 차례대로) */
export const gapsMs = (sent: readonly Sent[]): number[] => sent.slice(1).map((s, i) => s.atMs - sent[i]!.atMs);

/** 가운데값(짝수 개면 가운데 둘의 평균) */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('값이 없다');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
