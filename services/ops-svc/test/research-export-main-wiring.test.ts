// ops main.ts의 F-04-19 연구 내보내기 환경 조립 시험(동결 로컬, LCH-330, RV0419-15).
// main.ts를 실제로 읽어 띄우고(바깥 연결만 가짜로 바꿈) 다섯 환경 값이 다 있을 때만 AppModule.register에 research를 넘기는지 본다.
// 정본: 계획 docs/review/plans/F-04-19.md §4.3, docs/features/forensic-replay.md §6.3, ADR-0386 결정 5.
// 모듈 가짜(vi.mock)는 파일 전체에 걸리므로 다른 시험과 섞지 않으려고 파일을 따로 둔다.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

interface ResearchArg {
  config?: { allowlistVersion: string; approvedReviewVersions: readonly string[]; keyVersion: string };
  [key: string]: unknown;
}
interface RegisterArg {
  research?: ResearchArg;
  [key: string]: unknown;
}

const seen = vi.hoisted(() => ({
  register: undefined as undefined | RegisterArg,
  order: [] as string[],
}));

vi.mock('@peaket/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@peaket/platform')>();
  return {
    ...actual,
    assertInternalGrpcToken: () => undefined,
    createDatabase: () => ({ db: {}, pool: {}, transaction: async () => undefined, close: async () => undefined }),
    createService: async () => {
      seen.order.push('createService');
      return {
        metrics: { registry: { registerMetric: () => undefined } },
        app: { get: () => ({ configure: () => undefined, buildDue: async () => 0, deliverDue: async () => 0 }) },
        logger: { warn: () => undefined, error: () => undefined, info: () => undefined },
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
    register: (o: RegisterArg) => {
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

afterAll(() => {
  vi.unstubAllEnvs();
});

async function bootMain(env: Record<string, string>): Promise<void> {
  for (const k of Object.keys(process.env)) if (/^PEAKET_/.test(k)) vi.stubEnv(k, '');
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.stubEnv('PEAKET_DATABASE_URL', 'postgres://ops_app@db.internal:5432/ops');
  vi.stubEnv('PEAKET_IDENTITY_GRPC_URL', '127.0.0.1:1');
  seen.register = undefined;
  seen.order.length = 0;
  vi.resetModules();
  const sigterm = process.listeners('SIGTERM');
  const sigint = process.listeners('SIGINT');
  try {
    await import('../src/main.js');
  } finally {
    for (const l of process.listeners('SIGTERM')) if (!sigterm.includes(l)) process.removeListener('SIGTERM', l);
    for (const l of process.listeners('SIGINT')) if (!sigint.includes(l)) process.removeListener('SIGINT', l);
  }
}

const RESEARCH_ENV = {
  PEAKET_RESEARCH_CLICKHOUSE_URL: 'http://clickhouse',
  PEAKET_RESEARCH_CLICKHOUSE_USER: 'an_forensic_reader',
  PEAKET_RESEARCH_ALLOWLIST_VERSION: 'v1',
  PEAKET_RESEARCH_APPROVED_REVIEW_VERSIONS: 'v1, v2',
  PEAKET_RESEARCH_PSEUDONYM_KEY_VERSION: 'analytics-v1',
};

// main.ts 전체를 처음 읽을 때 모듈 그래프 변환이 크므로 beforeAll에서 한 번 치르고 시험마다 다시 띄운다.
const BOOT_TEST_TIMEOUT_MS = 60_000;
beforeAll(async () => {
  await bootMain({ PEAKET_ENV: 'ci' });
}, 120_000);

describe('RV0419-15 main.ts 연구 내보내기 환경 조립', () => {
  test('RV0419-15 다섯 환경 값이 없으면 AppModule.register에 research를 넘기지 않는다', { timeout: BOOT_TEST_TIMEOUT_MS }, async () => {
    await bootMain({ PEAKET_ENV: 'ci' });
    expect(seen.order).toEqual(['createService', 'listen']);
    expect(seen.register).toBeTruthy();
    expect(seen.register?.research).toBeUndefined();
  });

  test('RV0419-15 다섯 환경 값 중 하나라도 빠지면 research를 넘기지 않는다', { timeout: BOOT_TEST_TIMEOUT_MS }, async () => {
    const partial: Record<string, string> = { ...RESEARCH_ENV };
    delete partial.PEAKET_RESEARCH_PSEUDONYM_KEY_VERSION;
    await bootMain({ PEAKET_ENV: 'ci', ...partial });
    expect(seen.order).toEqual(['createService', 'listen']);
    expect(seen.register?.research).toBeUndefined();
  });

  test('RV0419-15 다섯 환경 값이 모두 있으면 그 값으로 만든 research deps를 넘긴다', { timeout: BOOT_TEST_TIMEOUT_MS }, async () => {
    await bootMain({ PEAKET_ENV: 'ci', ...RESEARCH_ENV });
    expect(seen.order).toEqual(['createService', 'listen']);
    expect(seen.register?.research?.config).toEqual({
      allowlistVersion: 'v1',
      approvedReviewVersions: ['v1', 'v2'],
      keyVersion: 'analytics-v1',
    });
    expect(Object.keys(seen.register?.research ?? {}).sort()).toEqual([
      'alerts',
      'audit',
      'buffer',
      'config',
      'log',
      'now',
      'schedule',
      'silver',
      'store',
    ]);
  });
});
