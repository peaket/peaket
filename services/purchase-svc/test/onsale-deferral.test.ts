// R-T53 ①②③ 일괄 환불의 온세일 윈도우 판정과 미룸 판정(GAT-120 잔여, ADR-0404, ADR-0069 결정 10, POL-028, docs/devops.md §8.2 '배경 작업 미루기').
// 창은 대형·중형 회차의 [오픈 − 10분, 오픈 + 60분)이고 소형·규모 없는 회차는 미루지 않으며(ADR-0334 결정 3과 같은 규칙), 겹친 창은 이어진 끝까지다.
// 미루는 시간은 요청마다 이어서 최대 70분이다(ADR-0069 결정 10 '미루는 시간은 최대 70분').
// 기준 트리: onsale-deferral.ts가 없어 실패한다.
import { describe, expect, test } from 'vitest';
import { onsaleDeferralOf, onsaleWindowAt, type OnsaleOpen } from '../src/modules/refund/domain/onsale-deferral.js';

const MIN = 60_000;
const T = Date.parse('2026-12-05T11:00:00.000Z');
const SELF = '0194f120-0000-7000-8000-000000000001';
const A = '0194f120-0000-7000-8000-00000000000a';
const B = '0194f120-0000-7000-8000-00000000000b';
const C = '0194f120-0000-7000-8000-00000000000c';
const open = (eventId: string, opensAtMs: number, scale: OnsaleOpen['scale']): OnsaleOpen => ({ eventId, opensAtMs, scale });

describe('R-T53 ① 대형·중형 온세일 윈도우의 경계', () => {
  test('R-T53 ① 대형 오픈 T의 창은 T−10분(들어감)부터 T+60분(나감) 전까지이고, 그 직전 −1ms와 끝 시각은 창 밖이다', () => {
    const opens = [open(A, T, 'LARGE')];
    expect(onsaleWindowAt(opens, T - 10 * MIN - 1, SELF)).toBeUndefined();
    expect(onsaleWindowAt(opens, T - 10 * MIN, SELF)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(opens, T + 60 * MIN - 1, SELF)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(opens, T + 60 * MIN, SELF)).toBeUndefined();
  });

  test('R-T53 ① 중형도 같은 창이다(T+30분은 창 안)', () => {
    expect(onsaleWindowAt([open(A, T, 'MEDIUM')], T + 30 * MIN, SELF)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
  });
});

describe('R-T53 ② 미루지 않는 오픈', () => {
  test('R-T53 ② 소형·규모 없는(null) 회차의 오픈은 창이 아니다', () => {
    expect(onsaleWindowAt([open(A, T, 'SMALL'), open(B, T, null)], T, SELF)).toBeUndefined();
  });

  test('R-T53 ② 취소한 그 회차 자신의 오픈은 창으로 보지 않지만, 같은 때의 다른 대형 회차는 창이다', () => {
    expect(onsaleWindowAt([open(SELF, T, 'LARGE')], T, SELF)).toBeUndefined();
    expect(onsaleWindowAt([open(SELF, T, 'LARGE'), open(A, T + 5 * MIN, 'LARGE')], T, SELF)).toEqual({ startMs: T - 5 * MIN, endMs: T + 65 * MIN });
  });
});

describe('R-T53 ③ 겹친 창과 미루는 시간의 상한', () => {
  test('R-T53 ③ 겹치거나 맞닿은 창은 하나로 잇는다: A(T)·B(T+50분)·C(B 창 끝에 시작) → T−10분 ~ C 창 끝. 떨어진 창은 잇지 않는다', () => {
    // A 창 [T−10, T+60), B 창 [T+40, T+110), C 오픈 T+120 → 창 [T+110, T+180): B 끝과 맞닿아 이어진다
    const chained = [open(C, T + 120 * MIN, 'MEDIUM'), open(A, T, 'LARGE'), open(B, T + 50 * MIN, 'MEDIUM')];
    expect(onsaleWindowAt(chained, T, SELF)).toEqual({ startMs: T - 10 * MIN, endMs: T + 180 * MIN });
    expect(onsaleWindowAt(chained, T + 150 * MIN, SELF)).toEqual({ startMs: T - 10 * MIN, endMs: T + 180 * MIN });
    // D는 A 창 끝 1ms 뒤에 창이 열린다: 잇지 않는다
    const apart = [open(A, T, 'LARGE'), open(B, T + 70 * MIN + 1, 'LARGE')];
    expect(onsaleWindowAt(apart, T, SELF)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
  });

  test('R-T53 ③ 처음 미루면 지금부터 창 끝까지, 이어진 창이 길어도 시작 + 70분까지만 미루고 그 시각에는 보낸다(capped)', () => {
    const window = { startMs: T - 10 * MIN, endMs: T + 180 * MIN };
    const now = T - 5 * MIN;
    expect(onsaleDeferralOf(undefined, { startMs: T - 10 * MIN, endMs: T + 60 * MIN }, now)).toEqual({ defer: true, deferral: { sinceMs: now, untilMs: T + 60 * MIN } });
    const first = onsaleDeferralOf(undefined, window, now);
    expect(first).toEqual({ defer: true, deferral: { sinceMs: now, untilMs: now + 70 * MIN } });
    const prev = { sinceMs: now, untilMs: now + 70 * MIN };
    // 끝 −1ms까지는 같은 미룸, 끝(시작 + 70분)에는 더 미루지 않는다
    expect(onsaleDeferralOf(prev, window, now + 70 * MIN - 1)).toEqual({ defer: true, deferral: prev });
    expect(onsaleDeferralOf(prev, window, now + 70 * MIN)).toEqual({ defer: false, capped: true });
    expect(onsaleDeferralOf(prev, window, now + 100 * MIN)).toEqual({ defer: false, capped: true });
  });

  test('R-T53 ③ 창 밖이면 미루지 않고, 지난 미룸이 지금 창보다 앞서 끝났으면(사이에 창 없는 때가 있었으면) 새로 70분을 센다', () => {
    expect(onsaleDeferralOf(undefined, undefined, T)).toEqual({ defer: false, capped: false });
    expect(onsaleDeferralOf({ sinceMs: T - 200 * MIN, untilMs: T - 130 * MIN }, undefined, T)).toEqual({ defer: false, capped: false });
    // 지난 미룸 끝(T−30분)이 지금 창 시작(T−10분)보다 앞이다: 이어진 창이 아니므로 지금부터 다시 센다
    expect(onsaleDeferralOf({ sinceMs: T - 100 * MIN, untilMs: T - 30 * MIN }, { startMs: T - 10 * MIN, endMs: T + 60 * MIN }, T)).toEqual({
      defer: true,
      deferral: { sinceMs: T, untilMs: T + 60 * MIN },
    });
  });
});
