// F-06-3 IR-02 U-20(조립): ops main.ts가 만료 밀림 지표 둘을 서비스 등록소에 붙이는지(시험 담당, 2026-12-14). 계획 §2.1·§2.6.
// main.ts를 실제로 읽어 띄우고 바깥 연결만 가짜로 바꾼다(cs-calendar-main-wiring.test.ts와 같은 방법).
// 모듈 가짜(vi.mock)는 파일 전체에 걸리므로 지표 값 시험(payout-expiry-signals.test.ts)과 파일을 나눴다.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

interface Metric {
  readonly name: string;
  get(): Promise<unknown>;
}
const seen = vi.hoisted(() => ({ metrics: [] as unknown[], warnings: [] as unknown[][] }));

vi.mock('@peaket/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@peaket/platform')>();
  return {
    ...actual,
    assertInternalGrpcToken: () => undefined,
    createDatabase: () => ({ db: {}, pool: {}, transaction: async () => undefined, close: async () => undefined }),
    createService: async () => ({
      metrics: { registry: { registerMetric: (m: unknown) => seen.metrics.push(m) } },
      app: { get: () => ({ configure: () => undefined }) },
      logger: { warn: (...a: unknown[]) => seen.warnings.push(a), error: () => undefined, info: () => undefined },
      listen: async () => undefined,
      close: async () => undefined,
    }),
  };
});
vi.mock('../src/app.module.js', () => ({ AppModule: { register: () => ({}) } }));
vi.mock('../src/adapters/identity-admin-authz.js', () => ({
  GrpcAdminAuthz: class {
    close(): void {}
  },
}));

beforeAll(async () => {
  for (const k of Object.keys(process.env)) if (/^PEAKET_/.test(k)) vi.stubEnv(k, '');
  vi.stubEnv('PEAKET_ENV', 'ci');
  vi.stubEnv('PEAKET_DATABASE_URL', 'postgres://ops_app@db.internal:5432/ops');
  vi.stubEnv('PEAKET_IDENTITY_GRPC_URL', '127.0.0.1:1');
  vi.stubEnv('PEAKET_PAYMENT_HTTP_URL', 'http://payment-svc:8080');
  const sigterm = process.listeners('SIGTERM');
  try {
    await import('../src/main.js');
  } finally {
    for (const l of process.listeners('SIGTERM')) if (!sigterm.includes(l)) process.removeListener('SIGTERM', l);
  }
}, 120_000);
afterAll(() => {
  vi.unstubAllEnvs();
});

describe('F-06-3 IR-02 main.ts의 만료 밀림 지표', () => {
  test('F-06-3 IR-02 J-T44 ⑦ U-20 main.ts가 지표 둘을 등록하고, DB를 읽지 못해도 긁기는 실패하지 않고 경고 로그를 남긴다', async () => {
    const metrics = (seen.metrics as Metric[]).filter((m) => m.name.startsWith('ops_payout_expiry_'));
    expect(metrics.map((m) => m.name).sort()).toEqual(['ops_payout_expiry_open', 'ops_payout_expiry_open_oldest_seconds']);
    // 여기의 DB는 빈 대역이라 읽기가 반드시 실패한다
    const before = seen.warnings.length;
    await Promise.all(metrics.map((m) => m.get()));
    expect(seen.warnings.length).toBeGreaterThan(before);
  });
});
