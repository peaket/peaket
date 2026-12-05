// G-4-T1 온세일 창·미루기 공용 규칙의 전수 시험(F-07-16 남긴 몫 G-4, ADR-0442, ADR-0404, ADR-0433 결정 7,
// ADR-0069 결정 10, POL-028, docs/features/transfer-refund.md §5 '온세일 윈도우 미루기'·§11 R-T53·R-T16).
// - 대형·중형 오픈의 창은 [오픈 − 10분, 오픈 + 60분)이고 소형·규모 없음은 창이 아니다. 취소한 그 회차 자신(exceptEventId)은 뺀다.
// - 겹치거나 맞닿은 창은 하나로 잇는다. 미룸은 첫 미룸 시작부터 이어서 최대 70분이고, 창 끝과 첫 미룸 + 70분 중 이른 쪽까지다.
// - 새 창(지난 미룸 끝 < 창 시작)이면 시작을 새로 잡는다. 상한에 닿으면 창 안이어도 미루지 않는다(capped).
// 이 파일은 impl이 만드는 packages/onsale-window의 뼈대(package.json·tsconfig·vitest.config.mjs)와 src/index.ts가 있어야 돈다.
// 기준 트리에는 패키지 뼈대가 없어 `corepack pnpm --filter @peaket/onsale-window test`가 패키지를 찾지 못한다.
import { describe, expect, test } from 'vitest';
import {
  ONSALE_DEFERRAL_MAX_MS,
  ONSALE_WINDOW_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS,
  onsaleDeferralOf,
  onsaleWindowAt,
  type OnsaleOpen,
} from '../src/index.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T = Date.parse('2026-12-05T11:00:00.000Z');
const SELF = '0194f120-0000-7000-8000-000000000001';
const A = '0194f120-0000-7000-8000-00000000000a';
const B = '0194f120-0000-7000-8000-00000000000b';
const C = '0194f120-0000-7000-8000-00000000000c';
const open = (eventId: string, opensAtMs: number, scale: OnsaleOpen['scale']): OnsaleOpen => ({ eventId, opensAtMs, scale });

describe('G-4-T1 공용 온세일 창 규칙 (R-T53 ①~③, R-T16 ⑦과 같은 판정)', () => {
  test('G-4-T1 ① 대형 오픈 T의 창은 [T−10분, T+60분)이고 시작 −1ms·끝 시각은 창 밖이다', () => {
    const opens = [open(A, T, 'LARGE')];
    expect(onsaleWindowAt(opens, T - 10 * MIN - 1)).toBeUndefined();
    expect(onsaleWindowAt(opens, T - 10 * MIN)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(opens, T + 60 * MIN - 1)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(opens, T + 60 * MIN)).toBeUndefined();
  });

  test('G-4-T1 ① 중형도 같은 창이고, 창 한가운데와 경계 바로 안쪽은 들어간다', () => {
    const medium = [open(B, T, 'MEDIUM')];
    expect(onsaleWindowAt(medium, T - 10 * MIN)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(medium, T + 30 * MIN)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(medium, T + 60 * MIN - 1)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
  });

  test('G-4-T1 ② 소형·규모 없음(null)은 창이 아니고, exceptEventId의 오픈은 빼되 같은 때 다른 대형 오픈은 남긴다', () => {
    expect(onsaleWindowAt([open(A, T, 'SMALL'), open(B, T, null)], T)).toBeUndefined();
    expect(onsaleWindowAt([open(SELF, T, 'LARGE')], T, SELF)).toBeUndefined();
    // SELF만 빼고 A(T+5분)의 창 [T−5분, T+65분)이 남는다
    expect(onsaleWindowAt([open(SELF, T, 'LARGE'), open(A, T + 5 * MIN, 'LARGE')], T, SELF)).toEqual({
      startMs: T - 5 * MIN,
      endMs: T + 65 * MIN,
    });
    // 같은 때의 다른 중형 오픈은 SELF를 빼도 창을 만든다
    expect(onsaleWindowAt([open(SELF, T, 'LARGE'), open(B, T, 'MEDIUM')], T, SELF)).toEqual({
      startMs: T - 10 * MIN,
      endMs: T + 60 * MIN,
    });
    // exceptEventId가 어떤 오픈과도 맞지 않으면 아무것도 빼지 않는다
    expect(onsaleWindowAt([open(A, T, 'LARGE')], T, '없는-회차')).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
  });

  test('G-4-T1 ③ 겹치거나 맞닿은 창은 하나로 잇고, 떨어진 창은 잇지 않는다(입력 순서와 무관)', () => {
    // A 창 [T−10, T+60), B 오픈 T+50 → [T+40, T+110), C 오픈 T+120 → [T+110, T+180): B 끝과 C 시작이 맞닿는다
    const chained = [open(C, T + 120 * MIN, 'MEDIUM'), open(A, T, 'LARGE'), open(B, T + 50 * MIN, 'MEDIUM')];
    expect(onsaleWindowAt(chained, T)).toEqual({ startMs: T - 10 * MIN, endMs: T + 180 * MIN });
    expect(onsaleWindowAt(chained, T + 150 * MIN)).toEqual({ startMs: T - 10 * MIN, endMs: T + 180 * MIN });
    expect(onsaleWindowAt(chained, T + 180 * MIN)).toBeUndefined();

    // B 창 시작이 A 창 끝 1ms 뒤다: 잇지 않는다
    const apart = [open(A, T, 'LARGE'), open(B, T + 70 * MIN + 1, 'LARGE')];
    expect(onsaleWindowAt(apart, T)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(onsaleWindowAt(apart, T + 60 * MIN + 1)).toEqual({ startMs: T + 60 * MIN + 1, endMs: T + 130 * MIN + 1 });
    // 소형 오픈은 이어진 창을 늘리지 않는다
    const withSmall = [open(A, T, 'LARGE'), open(B, T + 30 * MIN, 'SMALL')];
    expect(onsaleWindowAt(withSmall, T + 59 * MIN)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
  });

  test('G-4-T1 ④ 첫 미룸은 지금부터 min(창 끝, 지금 + 70분)까지이고, 70분 상한에서는 capped다', () => {
    const now = T - 5 * MIN;
    // 창 끝이 상한보다 이르면 창 끝까지
    expect(onsaleDeferralOf(undefined, { startMs: T - 10 * MIN, endMs: T + 60 * MIN }, now)).toEqual({
      defer: true,
      deferral: { sinceMs: now, untilMs: T + 60 * MIN },
    });
    // 이어진 창이 길어도 첫 미룸 + 70분까지만
    const long = { startMs: T - 10 * MIN, endMs: T + 180 * MIN };
    const first = onsaleDeferralOf(undefined, long, now);
    expect(first).toEqual({ defer: true, deferral: { sinceMs: now, untilMs: now + 70 * MIN } });
    const prev = { sinceMs: now, untilMs: now + 70 * MIN };
    expect(onsaleDeferralOf(prev, long, now + 70 * MIN - 1)).toEqual({ defer: true, deferral: prev });
    expect(onsaleDeferralOf(prev, long, now + 70 * MIN)).toEqual({ defer: false, capped: true });
    // 창 시작 정각에 처음 미루면 그 시각부터, 창 끝 정각에는 미루지 않는다
    const short = { startMs: T - 10 * MIN, endMs: T + 60 * MIN };
    expect(onsaleDeferralOf(undefined, short, short.startMs)).toEqual({
      defer: true,
      deferral: { sinceMs: short.startMs, untilMs: short.endMs },
    });
    expect(onsaleDeferralOf(undefined, short, short.endMs)).toEqual({ defer: false, capped: true });
  });

  test('G-4-T1 ⑤ 창 밖·새 창이면 시작을 새로 잡고, 지난 미룸이 맞닿으면 이어서 센다', () => {
    expect(onsaleDeferralOf(undefined, undefined, T)).toEqual({ defer: false, capped: false });
    expect(onsaleDeferralOf({ sinceMs: T - 200 * MIN, untilMs: T - 130 * MIN }, undefined, T)).toEqual({ defer: false, capped: false });

    const window = { startMs: T - 10 * MIN, endMs: T + 60 * MIN };
    // 지난 미룸 끝(T−30분)이 창 시작보다 앞이다: 새 창이므로 지금부터 다시 센다
    expect(onsaleDeferralOf({ sinceMs: T - 100 * MIN, untilMs: T - 30 * MIN }, window, T)).toEqual({
      defer: true,
      deferral: { sinceMs: T, untilMs: T + 60 * MIN },
    });
    // 다음 날 새 창: 시작을 그때로 새로 잡는다
    const nextDay = { startMs: T + DAY - 10 * MIN, endMs: T + DAY + 60 * MIN };
    expect(onsaleDeferralOf({ sinceMs: T - 10 * MIN, untilMs: T + 60 * MIN }, nextDay, T + DAY - 5 * MIN)).toEqual({
      defer: true,
      deferral: { sinceMs: T + DAY - 5 * MIN, untilMs: T + DAY + 60 * MIN },
    });
    // 지난 미룸 끝이 새 창 시작과 맞닿으면(끝 ≥ 창 시작) 이어진 것으로 보고 그 시작을 유지한다
    expect(onsaleDeferralOf({ sinceMs: T - 40 * MIN, untilMs: T - 10 * MIN }, window, T)).toEqual({
      defer: true,
      deferral: { sinceMs: T - 40 * MIN, untilMs: T + 30 * MIN },
    });
    // 지난 미룸 시작이 지금보다 뒤면(시계가 뒤로 간 경우) 새로 잡는다
    expect(onsaleDeferralOf({ sinceMs: T + 10 * MIN, untilMs: T + 40 * MIN }, window, T)).toEqual({
      defer: true,
      deferral: { sinceMs: T, untilMs: T + 60 * MIN },
    });
  });

  test('G-4-T1 ⑥ 빈 목록·비유한 오픈은 창이 없고, 상수는 POL-028의 10·60·70분이다', () => {
    expect(onsaleWindowAt([], T)).toBeUndefined();
    expect(onsaleWindowAt([open(A, Number.NaN, 'LARGE')], T)).toBeUndefined();
    expect(onsaleWindowAt([open(A, Number.POSITIVE_INFINITY, 'LARGE')], T)).toBeUndefined();
    expect(onsaleWindowAt([open(A, Number.NEGATIVE_INFINITY, 'LARGE')], T)).toBeUndefined();
    // 비유한 오픈 하나가 섞여도 유한한 대형 창은 그대로다
    expect(onsaleWindowAt([open(A, T, 'LARGE'), open(B, Number.NaN, 'LARGE')], T)).toEqual({
      startMs: T - 10 * MIN,
      endMs: T + 60 * MIN,
    });

    expect(ONSALE_WINDOW_BEFORE_MS).toBe(10 * MIN);
    expect(ONSALE_WINDOW_AFTER_MS).toBe(60 * MIN);
    expect(ONSALE_DEFERRAL_MAX_MS).toBe(70 * MIN);
  });
});
