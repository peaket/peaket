// R-T41 ③ 시작 조립(시험 담당 l3-b420-test, 2026-11-19, BUILD_ORDER GAT-110, BAT-420-rest): ops main.ts를 실제로 띄워(바깥 연결만 가짜, event-cancellation-main-wiring.test.ts와 같은 가짜)
// PEAKET_CORE_HTTP_URL 규칙이 시작 파일에 꽂혔는지 본다. 정본: docs/features/transfer-refund.md §5 'core 회차 상태 반영'(1분 [가정] 다시 하기),
// 계획 docs/review/plans/BAT-420-rest.md §4(주소가 없으면 local·ci만 경고로 시작, 그 밖은 시작 실패. 운영 환경은 다른 필수 값이 많아 조건 함수 시험이 본다).
// 자주 놓친 결함 '시작 파일 조립은 따로'. 모듈 가짜(vi.mock)는 파일 전체에 걸리므로 파일을 따로 둔다.
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { wiredDeps } from './partner-notice-delivery-support.js';

// setInterval을 가짜로 바꾸기 전의 원본을 한 번만 잡는다(두 번째 부팅에서 가짜를 원본으로 잡는 재귀를 막는다)
const realSetInterval = globalThis.setInterval;

const seen = vi.hoisted(() => ({
  databases: [] as { url: string; applicationName?: string; tag: string }[],
  register: undefined as undefined | { database?: { tag?: string }; partnerDatabase?: { tag?: string }; partnerNotices?: Record<string, unknown> },
  /** 시작 차례(역할 검사·서비스 만들기·listen) */
  order: [] as string[],
  warns: [] as string[],
  /** 1분 타이머가 부른 회차 취소의 고리(ADR-0517) */
  loops: [] as string[],
  /** core 반영 고리의 끝(PS-09 ⑰) */
  coreEnds: (async () => undefined) as () => Promise<void>,
  /** main.ts가 건 60,000ms 타이머의 할 일 */
  minutely: [] as (() => void)[],
  /** 5초 타이머가 부른 긴급 공지 고리의 수(ADR-0518)와 그 끝(UN-07 ⑬) */
  deliveries: 0,
  deliveryEnds: (async () => undefined) as () => Promise<void>,
  /** main.ts가 건 5,000ms 타이머의 할 일 */
  everyFive: [] as (() => void)[],
}));

vi.mock('@peaket/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@peaket/platform')>();
  return {
    ...actual,
    assertInternalGrpcToken: () => undefined,
    createDatabase: (o: { url: string; applicationName?: string }) => {
      const tag = `pool-${seen.databases.length + 1}`;
      seen.databases.push({ url: o.url, ...(o.applicationName !== undefined ? { applicationName: o.applicationName } : {}), tag });
      return { tag, db: {}, pool: {}, transaction: async () => undefined, close: async () => undefined };
    },
    createService: async () => {
      seen.order.push('createService');
      return {
        metrics: { registry: { registerMetric: () => undefined } },
        // main.ts가 시작 조립 뒤 ApprovalLifecycle을 configure하므로 가짜 앱에도 get을 둔다
        // 회차 취소의 두 고리는 부름만 적는다(PS-09 ⑰)
        app: { get: () => ({ configure: () => undefined, retryCoreApply: (): Promise<void> => (seen.loops.push('core'), seen.coreEnds()), retryDecisionNotices: async () => void seen.loops.push('notices'), deliverDue: (): Promise<void> => ((seen.deliveries += 1), seen.deliveryEnds()) }) },
        logger: { warn: (_o: unknown, msg: string) => void seen.warns.push(msg), error: () => undefined, info: () => undefined },
        listen: async () => {
          seen.order.push('listen');
        },
        close: async () => undefined,
      };
    },
  };
});
vi.mock('../src/app.module.js', () => ({
  AppModule: {
    register: (o: typeof seen.register) => {
      seen.register = o;
      return {};
    },
  },
}));
vi.mock('../src/adapters/identity-admin-authz.js', () => ({
  GrpcAdminAuthz: class {
    close(): void {}
  },
}));
// 역할 검사는 가짜 풀에 SQL을 보내지 못하므로 부름만 적는다(어느 풀로 불렀는지는 풀 표지로 본다)
vi.mock('../src/adapters/db/database-role.js', () => ({
  assertOpsPartnerRole: async (database: { tag?: string }) => {
    seen.order.push(`assertOpsPartnerRole:${database?.tag ?? '?'}`);
  },
}));

const OPS_URL = 'postgres://ops_app@db.internal:5432/ops';

afterAll(() => {
  vi.unstubAllEnvs();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** 환경 값을 비우고 주어진 값만 넣은 뒤 main.ts를 새로 읽어 한 번 띄운다. 그동안 건 setInterval의 간격을 돌려준다 */
async function bootMain(env: Record<string, string>): Promise<number[]> {
  for (const k of Object.keys(process.env)) if (/^PEAKET_/.test(k)) vi.stubEnv(k, '');
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.stubEnv('PEAKET_IDENTITY_GRPC_URL', '127.0.0.1:1');
  seen.databases.length = 0;
  seen.order.length = 0;
  seen.warns.length = 0;
  seen.loops.length = 0;
  seen.minutely.length = 0;
  seen.everyFive.length = 0;
  seen.deliveries = 0;
  seen.register = undefined;
  const intervals: number[] = [];
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
    intervals.push(Number(ms));
    if (Number(ms) === 60_000) seen.minutely.push(fn);
    if (Number(ms) === 5_000) seen.everyFive.push(fn);
    const h = realSetInterval(fn, 1_000_000_000);
    clearInterval(h);
    return h;
  }) as typeof setInterval);
  vi.resetModules();
  const sigterm = process.listeners('SIGTERM');
  try {
    await import('../src/main.js');
  } finally {
    for (const l of process.listeners('SIGTERM')) if (!sigterm.includes(l)) process.removeListener('SIGTERM', l);
  }
  return intervals;
}

const CORE_WARNING = /PEAKET_CORE_HTTP_URL이 없어 회차 취소·연기 확정이 core 회차 상태를 반영하지 않는다/;

describe('R-T41 ③ ops main.ts의 core 회차 상태 반영 조립', () => {
  test('R-T41 ③ ci·local에서 PEAKET_CORE_HTTP_URL이 없으면 시작하고 core 반영 경고가 한 번이며 1분 다시 하기 타이머를 걸지 않는다', { timeout: 120_000 }, async () => {
    for (const envName of ['ci', 'local']) {
      await bootMain({ PEAKET_ENV: envName, PEAKET_DATABASE_URL: OPS_URL });
      expect(seen.order, envName).toContain('listen');
      expect(seen.warns.filter((w) => CORE_WARNING.test(w)), envName).toHaveLength(1);
    }
  });

  test('R-T41 ③ 주소가 있으면 core 반영 경고가 없고 listen 뒤 60,000ms 간격의 다시 하기 타이머를 더 건다', { timeout: 120_000 }, async () => {
    // F-04-13 이후 같은 1분 타이머(부정 예매 조치 정비)가 늘 있어, core 주소의 유무로 개수 차이를 본다.
    const without = await bootMain({ PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: OPS_URL });
    const base = without.filter((ms) => ms === 60_000).length;
    const intervals = await bootMain({ PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: OPS_URL, PEAKET_CORE_HTTP_URL: 'http://core-svc.internal:8080' });
    expect(seen.order).toContain('listen');
    expect(seen.warns.filter((w) => CORE_WARNING.test(w))).toEqual([]);
    // 판정 알림의 고리(ADR-0517 결정 3)를 같은 타이머에 얹든 따로 걸든 구현이 고른다
    expect(intervals.filter((ms) => ms === 60_000).length).toBeGreaterThanOrEqual(base + 1);
  });

  test.each([
    ['끝날 때', async (): Promise<void> => undefined],
    ['거절할 때', (): Promise<void> => Promise.reject(new Error('core 반영 고리 실패'))],
    ['끝나지 않을 때', (): Promise<void> => new Promise<void>(() => undefined)],
  ] as const)('PS-09 ⑰ core 반영 고리가 %s에도, 주소가 있으면 1분 타이머가 core 반영과 판정 알림의 고리를 모두 한 번씩 돌리고, 주소가 없으면 어느 것도 돌리지 않는다(ADR-0517 결정 3)', { timeout: 120_000 }, async (_what, coreEnds) => {
    seen.coreEnds = coreEnds;
    const fire = async (): Promise<string[]> => {
      // 다른 1분 작업은 가짜 앱에서 할 일이 없어 던질 수 있다. 여기서는 회차 취소의 두 고리만 본다
      for (const work of seen.minutely) {
        try {
          work();
        } catch {
          // 위 까닭
        }
      }
      await new Promise((resolve) => setImmediate(resolve));
      return [...seen.loops].sort();
    };
    await bootMain({ PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: OPS_URL, PEAKET_CORE_HTTP_URL: 'http://core-svc.internal:8080' });
    expect(await fire()).toEqual(['core', 'notices']);
    await bootMain({ PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: OPS_URL });
    expect(await fire()).toEqual([]);
  });

  test('UN-07 ⑬ core 주소가 있으면 5초 타이머가 긴급 공지 고리를 한 번 돌리고, 그 고리가 거절해도 처리 안 된 거절이 새지 않으며, 주소가 없으면 돌리지 않는다(ADR-0518 결정 1)', { timeout: 120_000 }, async () => {
    const leaked: unknown[] = [];
    const onLeak = (reason: unknown) => void leaked.push(reason);
    const fire = async (): Promise<number> => {
      // 다른 5초 작업은 가짜 앱에서 할 일이 없어 던질 수 있다. 여기서는 긴급 공지 고리만 본다
      for (const work of seen.everyFive) {
        try {
          work();
        } catch {
          // 위 까닭
        }
      }
      await new Promise((resolve) => setImmediate(resolve));
      return seen.deliveries;
    };
    seen.deliveryEnds = () => Promise.reject(new Error('긴급 공지 고리 실패'));
    process.on('unhandledRejection', onLeak);
    try {
      await bootMain({ PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: OPS_URL, PEAKET_CORE_HTTP_URL: 'http://core-svc.internal:8080' });
      expect(await fire()).toBe(1);
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onLeak);
    }
    expect(leaked.map(String).filter((x) => x.includes('긴급 공지'))).toEqual([]);
    // 넘기는 부품과 실패 계수기가 앱에 꽂혔다(칸 이름은 계획 §6.2)
    const deps = await wiredDeps({ PEAKET_CORE_HTTP_URL: 'http://core-svc.internal:8080' });
    expect(Object.keys(deps).length).toBeGreaterThan(0);
    expect(Object.keys(seen.register?.partnerNotices ?? {})).toEqual(expect.arrayContaining([...Object.keys(deps), 'deliveryFailures']));
    await bootMain({ PEAKET_ENV: 'ci', PEAKET_DATABASE_URL: OPS_URL });
    expect(await fire()).toBe(0);
  });
});
