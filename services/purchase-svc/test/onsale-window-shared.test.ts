// G-4-T2 purchase-svc가 온세일 미루기 규칙을 공용 패키지 `@peaket/onsale-window`에서 읽는지 보는 시험
// (F-07-16 남긴 몫 G-4, ADR-0442 결정 3·4, docs/architecture.md §3.1).
// - purchase 도메인 파일과 refund/index.ts의 공개 이름이 패키지의 같은 함수·상수를 가리켜야 한다(재수출만).
// - 기준 트리에는 패키지가 없어 `@peaket/onsale-window` 동적 import가 모듈 없음으로 빨강이다.
// - 동적 import를 변수로 적어 Vite가 변환 때 해석하지 않게 하고, 시험 몸통에서 모듈 없음 실패를 분명히 보인다.
import { describe, expect, test } from 'vitest';
import {
  ONSALE_DEFERRAL_MAX_MS,
  ONSALE_WINDOW_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS,
  onsaleDeferralOf,
  onsaleWindowAt,
  type OnsaleOpen,
} from '../src/modules/refund/domain/onsale-deferral.js';
import * as refund from '../src/modules/refund/index.js';

const SHARED = '@peaket/onsale-window';
const MIN = 60_000;
const T = Date.parse('2026-12-05T11:00:00.000Z');
const SELF = '0194f120-0000-7000-8000-000000000001';
const A = '0194f120-0000-7000-8000-00000000000a';
const open = (eventId: string, opensAtMs: number, scale: OnsaleOpen['scale']): OnsaleOpen => ({ eventId, opensAtMs, scale });

interface SharedWindow {
  readonly startMs: number;
  readonly endMs: number;
}

interface SharedModule {
  readonly ONSALE_WINDOW_BEFORE_MS: number;
  readonly ONSALE_WINDOW_AFTER_MS: number;
  readonly ONSALE_DEFERRAL_MAX_MS: number;
  readonly onsaleWindowAt: (opens: readonly OnsaleOpen[], nowMs: number, exceptEventId?: string) => SharedWindow | undefined;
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
    throw new Error(`G-4-T2: @peaket/onsale-window를 읽지 못했다(공용 패키지가 아직 없다): ${reason}`);
  }
}

describe('G-4-T2 purchase-svc의 온세일 미루기 규칙이 공용 패키지에서 온다', () => {
  test('G-4-T2 purchase 도메인 재수출이 패키지의 함수·상수와 같은 객체이고 값은 10·60·70분이다', async () => {
    const s = await shared();
    expect(s.ONSALE_WINDOW_BEFORE_MS).toBe(ONSALE_WINDOW_BEFORE_MS);
    expect(s.ONSALE_WINDOW_AFTER_MS).toBe(ONSALE_WINDOW_AFTER_MS);
    expect(s.ONSALE_DEFERRAL_MAX_MS).toBe(ONSALE_DEFERRAL_MAX_MS);
    expect(s.ONSALE_WINDOW_BEFORE_MS).toBe(10 * MIN);
    expect(s.ONSALE_WINDOW_AFTER_MS).toBe(60 * MIN);
    expect(s.ONSALE_DEFERRAL_MAX_MS).toBe(70 * MIN);
    expect(s.onsaleWindowAt).toBe(onsaleWindowAt);
    expect(s.onsaleDeferralOf).toBe(onsaleDeferralOf);
  });

  test('G-4-T2 refund/index.ts가 내보내는 판정 함수·상한도 패키지의 같은 객체다', async () => {
    const s = await shared();
    expect(refund.onsaleWindowAt).toBe(s.onsaleWindowAt);
    expect(refund.onsaleDeferralOf).toBe(s.onsaleDeferralOf);
    expect(refund.ONSALE_DEFERRAL_MAX_MS).toBe(s.ONSALE_DEFERRAL_MAX_MS);
  });

  test('G-4-T2 패키지가 purchase의 창 경계와 exceptEventId를 그대로 낸다', async () => {
    const { onsaleWindowAt: sharedWindowAt } = await shared();
    const opens = [open(A, T, 'LARGE')];
    expect(sharedWindowAt(opens, T - 10 * MIN - 1)).toBeUndefined();
    expect(sharedWindowAt(opens, T - 10 * MIN)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(sharedWindowAt(opens, T + 60 * MIN - 1)).toEqual({ startMs: T - 10 * MIN, endMs: T + 60 * MIN });
    expect(sharedWindowAt(opens, T + 60 * MIN)).toBeUndefined();
    expect(sharedWindowAt([open(SELF, T, 'LARGE')], T, SELF)).toBeUndefined();
    expect(sharedWindowAt([open(SELF, T, 'LARGE'), open(A, T + 5 * MIN, 'LARGE')], T, SELF)).toEqual({
      startMs: T - 5 * MIN,
      endMs: T + 65 * MIN,
    });
  });
});
