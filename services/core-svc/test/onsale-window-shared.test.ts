// G-4-T3 core-svc KOPIS 재전송이 온세일 미루기 규칙을 공용 패키지 `@peaket/onsale-window`에서 읽는지 보는 시험
// (F-07-16 남긴 몫 G-4, ADR-0442 결정 3·4, ADR-0433 결정 7, docs/architecture.md §3.1).
// - core 도메인 파일의 `KOPIS_*`·`kopis*` 별칭과 kopis/index.ts의 공개 이름이 패키지의 같은 함수·상수를 가리켜야 한다.
// - 기준 트리에는 패키지가 없어 `@peaket/onsale-window` 동적 import가 모듈 없음으로 빨강이다.
// - 동적 import를 변수로 적어 Vite가 변환 때 해석하지 않게 하고, 시험 몸통에서 모듈 없음 실패를 분명히 보인다.
import { describe, expect, test } from 'vitest';
import {
  KOPIS_DEFERRAL_MAX_MS,
  KOPIS_ONSALE_AFTER_MS,
  KOPIS_ONSALE_BEFORE_MS,
  kopisDeferralOf,
  kopisOnsaleWindowAt,
  type KopisOnsaleOpen,
} from '../src/modules/kopis/domain/onsale-deferral.js';
import * as kopis from '../src/modules/kopis/index.js';

const SHARED = '@peaket/onsale-window';
const MIN = 60_000;
const O = Date.parse('2026-12-02T20:00:00+09:00');
const EVENT = '0193a5f0-0000-7000-8000-0000000000f1';
const open = (eventId: string, opensAtMs: number, scale: KopisOnsaleOpen['scale']): KopisOnsaleOpen => ({ eventId, opensAtMs, scale });

interface SharedWindow {
  readonly startMs: number;
  readonly endMs: number;
}

interface SharedModule {
  readonly ONSALE_WINDOW_BEFORE_MS: number;
  readonly ONSALE_WINDOW_AFTER_MS: number;
  readonly ONSALE_DEFERRAL_MAX_MS: number;
  readonly onsaleWindowAt: (opens: readonly KopisOnsaleOpen[], nowMs: number, exceptEventId?: string) => SharedWindow | undefined;
  readonly onsaleDeferralOf: (
    prev: { readonly sinceMs: number; readonly untilMs: number } | undefined,
    window: SharedWindow | undefined,
    nowMs: number,
  ) => unknown;
}

async function shared(): Promise<SharedModule> {
  try {
    return (await import(SHARED)) as SharedModule;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`G-4-T3: @peaket/onsale-window를 읽지 못했다(공용 패키지가 아직 없다): ${reason}`);
  }
}

describe('G-4-T3 core-svc KOPIS 온세일 미루기 규칙이 공용 패키지에서 온다', () => {
  test('G-4-T3 core의 KOPIS 별칭이 패키지의 함수·상수와 같은 객체이고 값은 10·60·70분이다', async () => {
    const s = await shared();
    expect(s.ONSALE_WINDOW_BEFORE_MS).toBe(KOPIS_ONSALE_BEFORE_MS);
    expect(s.ONSALE_WINDOW_AFTER_MS).toBe(KOPIS_ONSALE_AFTER_MS);
    expect(s.ONSALE_DEFERRAL_MAX_MS).toBe(KOPIS_DEFERRAL_MAX_MS);
    expect(s.ONSALE_WINDOW_BEFORE_MS).toBe(10 * MIN);
    expect(s.ONSALE_WINDOW_AFTER_MS).toBe(60 * MIN);
    expect(s.ONSALE_DEFERRAL_MAX_MS).toBe(70 * MIN);
    expect(s.onsaleWindowAt).toBe(kopisOnsaleWindowAt);
    expect(s.onsaleDeferralOf).toBe(kopisDeferralOf);
  });

  test('G-4-T3 kopis/index.ts가 내보내는 판정 함수·상수도 패키지의 같은 객체다', async () => {
    const s = await shared();
    expect(kopis.kopisOnsaleWindowAt).toBe(s.onsaleWindowAt);
    expect(kopis.kopisDeferralOf).toBe(s.onsaleDeferralOf);
    expect(kopis.KOPIS_DEFERRAL_MAX_MS).toBe(s.ONSALE_DEFERRAL_MAX_MS);
  });

  test('G-4-T3 패키지가 core의 창 경계와 70분 상한을 그대로 낸다', async () => {
    const { onsaleWindowAt: sharedWindowAt, onsaleDeferralOf: sharedDeferralOf } = await shared();
    const opens = [open(EVENT, O, 'LARGE')];
    expect(sharedWindowAt(opens, O - 10 * MIN - 1)).toBeUndefined();
    expect(sharedWindowAt(opens, O - 10 * MIN)).toEqual({ startMs: O - 10 * MIN, endMs: O + 60 * MIN });
    expect(sharedWindowAt(opens, O + 60 * MIN - 1)).toEqual({ startMs: O - 10 * MIN, endMs: O + 60 * MIN });
    expect(sharedWindowAt(opens, O + 60 * MIN)).toBeUndefined();
    expect(sharedWindowAt([open(EVENT, O, 'SMALL')], O)).toBeUndefined();
    expect(sharedWindowAt([open(EVENT, O, null)], O)).toBeUndefined();

    // 이어진 창 [O−10, O+110)에서 첫 미룸 O−10 → O+60(첫 미룸 + 70분), O+60에는 상한이라 보낸다
    const window = { startMs: O - 10 * MIN, endMs: O + 110 * MIN };
    expect(sharedDeferralOf(undefined, window, O - 10 * MIN)).toEqual({
      defer: true,
      deferral: { sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN },
    });
    expect(sharedDeferralOf({ sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN }, window, O + 60 * MIN - 1)).toEqual({
      defer: true,
      deferral: { sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN },
    });
    expect(sharedDeferralOf({ sinceMs: O - 10 * MIN, untilMs: O + 60 * MIN }, window, O + 60 * MIN)).toEqual({
      defer: false,
      capped: true,
    });
  });
});
