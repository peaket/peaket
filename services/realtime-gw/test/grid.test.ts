// 통합 시험 'S-T14 ① RF-T12'가 쓰는 격자 자(test-int/grid.ts)의 시험: 정상 서버의 기록은 통과시키고 틀린 서버의 기록은 잡는지 본다.
// 정본: ADR-0298 결정 5(다음 차례 = 지난 차례 + 1,000ms, 차례가 된 뒤 첫 박자에 보낸다), docs/features/seat-hold.md §7·§12 S-T14.
// 실제 시계를 쓰지 않는다. 시각은 모두 손으로 적거나 아래 작은 서버 흉내로 만든다.
import { describe, expect, test } from 'vitest';
import { gapsMs, gridMismatchMs, MAX_BEAT_MEDIAN_MS, MAX_GRID_MISMATCH_MS, median, type Sent } from '../test-int/grid.js';

/** 박자 시각들 → 빠른 연결의 묶음(박자마다 하나, 번호는 1부터) */
const fastOf = (beats: readonly number[]): Sent[] => beats.map((atMs, i) => ({ atMs, lastVersion: i + 1 }));
/** 차례마다 그 시각이거나 그 뒤인 첫 박자에 느린 묶음을 보낸다(같은 박자의 빠른 묶음과 번호가 같다) */
const slowOf = (fast: readonly Sent[], turns: readonly number[]): Sent[] =>
  turns.map((t) => {
    const beat = fast.find((f) => f.atMs >= t);
    if (!beat) throw new Error(`차례 ${t} 뒤의 박자가 없다`);
    return beat;
  });
/** −period부터 35초까지의 박자 */
const beatsEvery = (period: number): number[] => Array.from({ length: Math.ceil(35_000 / period) + 2 }, (_, i) => (i - 1) * period);
/** 0부터 period마다 차례 28개(통합 시험이 요구하는 가장 적은 수) */
const turnsEvery = (period: number): number[] => Array.from({ length: 28 }, (_, k) => k * period);

describe('S-T14 ① RF-T12 격자 자', () => {
  test.each<{ name: string; beats: number[]; sentAt: number[]; gaps: number[]; mismatch: number }>([
    // CI 실행 49720250954와 같은 간격. 박자 주기 약 100.1ms라 늦음이 97·98·99로 크다가 한 박자 앞의 박자가 차례를 맡는다
    { name: 'CI에서 본 간격 1,001·1,001·901·1,001', beats: [-3, 97, 998, 1_098, 1_999, 2_099, 2_900, 3_000, 3_901, 4_001], sentAt: [97, 1_098, 2_099, 3_000, 4_001], gaps: [1_001, 1_001, 901, 1_001], mismatch: -1 },
    { name: '첫 묶음만 90ms 늦음', beats: [-100, 90, 900, 1_000, 1_900, 2_000, 2_900, 3_000], sentAt: [90, 1_000, 2_000, 3_000], gaps: [910, 1_000, 1_000], mismatch: -100 },
    { name: '한 박자가 300ms 멈칫(빠른 묶음도 함께)', beats: [-100, 0, 900, 1_000, 1_900, 2_300, 2_900, 3_000], sentAt: [0, 1_000, 2_300, 3_000], gaps: [1_000, 1_300, 700], mismatch: -100 },
  ])('S-T14 ① RF-T12 격자 자 G1 정상: $name: 어긋남이 0 이하다', ({ beats, sentAt, gaps, mismatch }) => {
    const fast = fastOf(beats);
    const slow = fast.filter((f) => sentAt.includes(f.atMs));
    expect(gapsMs(slow)).toEqual(gaps);
    expect(gridMismatchMs(slow, fast)).toBe(mismatch);
  });

  test.each([100, 100.1, 101, 109])('S-T14 ① RF-T12 격자 자 G1 정상: 박자 주기 %dms로 차례 28개를 1,000ms 격자에 보내면 어긋남이 0 이하다', (period) => {
    const fast = fastOf(beatsEvery(period));
    expect(gridMismatchMs(slowOf(fast, turnsEvery(1_000)), fast)).toBeLessThanOrEqual(0);
  });

  // 박자 주기 101ms: 박자가 격자를 훑고 지나가 밀림이 드러난다(100ms에 딱 맞으면 W2·W6은 가짜 시계 시험 degraded.test.ts가 맡는다)
  const fast101 = fastOf(beatsEvery(101));
  const normal = slowOf(fast101, turnsEvery(1_000));
  test.each<{ name: string; slow: Sent[] }>([
    { name: 'W1 1초로 바꾼다고 알리고 100ms로 계속 보냄', slow: fast101.slice(1, 291) },
    { name: 'W2 다음 차례 = 보낸 박자 + 1,000', slow: fast101.filter((_, i) => i >= 1 && (i - 1) % 10 === 0).slice(0, 28) },
    { name: 'W3 격자 900ms', slow: slowOf(fast101, turnsEvery(900)) },
    { name: 'W3 격자 990ms', slow: slowOf(fast101, turnsEvery(990)) },
    { name: 'W3 격자 1,050ms', slow: slowOf(fast101, turnsEvery(1_050)) },
    { name: 'W4 10번째 차례를 빠뜨림', slow: normal.filter((_, k) => k !== 10) },
    { name: 'W5 10번째 차례 500ms 뒤에 하나를 더 보냄', slow: slowOf(fast101, [...turnsEvery(1_000), 10_500].sort((a, b) => a - b)) },
    { name: 'W6 14번째 차례부터 격자가 100ms 밀림', slow: slowOf(fast101, turnsEvery(1_000).map((t, k) => (k < 14 ? t : t + 100))) },
  ])('S-T14 ① RF-T12 격자 자 G2 틀린 서버: $name: 어긋남이 20ms를 넘는다', ({ slow }) => {
    expect(slow.length).toBeGreaterThanOrEqual(27);
    expect(MAX_GRID_MISMATCH_MS).toBe(20);
    expect(gridMismatchMs(slow, fast101)).toBeGreaterThan(MAX_GRID_MISMATCH_MS);
  });

  test('S-T14 ① RF-T12 격자 자 G3 자가 없음: 앞선 빠른 묶음이 없거나 느린 묶음이 없으면 던지고, 박자가 200ms면 가운데값이 150ms를 넘는다(W7)', () => {
    const fast = fastOf([0, 100, 1_000]);
    expect(() => gridMismatchMs([{ atMs: 0, lastVersion: 1 }], fast)).toThrow('느린 묶음 0번 앞의 박자를 모른다');
    expect(() => gridMismatchMs([], fast)).toThrow('느린 묶음이 없다');
    expect(() => median([])).toThrow('값이 없다');
    expect(MAX_BEAT_MEDIAN_MS).toBe(150);
    expect(median(gapsMs(fastOf(beatsEvery(200))))).toBe(200);
    // 정상 박자 100ms에 멈칫과 빈 박자가 섞여도 가운데값은 그대로다
    expect(median(gapsMs(fastOf([0, 100, 200, 500, 600, 800, 900, 1_000])))).toBe(100);
    expect(median([300, 100, 200, 120])).toBe(160);
  });
});
