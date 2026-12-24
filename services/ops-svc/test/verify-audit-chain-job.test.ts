// 감사 체인 검증 잡의 시작 거절(정리 목록 lane4:36 BAT-355, CLEANUP-ops 2026-12-24). 정본: ADR-0341 결정 6(끝 코드 VALID 0, MISMATCH 1, ERROR 2).
// 끝 코드 0·1은 DB가 있어야 한다. 여기서는 '검증하지 못했는데 통과로 적지 않는다'만 진짜 진입점을 읽어 본다.
import { afterEach, describe, expect, test, vi } from 'vitest';

async function run(env: Record<string, string>): Promise<{ code: number; logs: string }> {
  vi.resetModules();
  for (const k of ['PEAKET_DATABASE_URL', 'PEAKET_AUDIT_MAC_KEY', 'PEAKET_AUDIT_MAC_KEY_ID', 'PEAKET_AUDIT_MAC_KMS_KEY_ID']) vi.stubEnv(k, undefined as unknown as string);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
  const code = await new Promise<number>((resolve) => {
    vi.spyOn(process, 'exit').mockImplementation(((c?: number) => resolve(c ?? 0)) as never);
    void import('../src/jobs/verify-audit-chain.js');
  });
  return { code, logs: lines.join('\n') };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// 진입점을 처음 읽을 때 서비스 전체를 불러와 바쁜 PC에서는 30초를 넘긴다
describe('감사 체인 검증 잡', { timeout: 120_000 }, () => {
  test('AUDITJOB ① DB 주소가 없으면 끝 코드 2다', async () => {
    expect((await run({ PEAKET_ENV: 'local' })).code).toBe(2);
  });

  test('AUDITJOB ② [ASVS v5.0.0-16.5.3] 임시 키로는 검증하지 않고 끝 코드 2다(DB에 붙기 전에 멈춘다)', async () => {
    const r = await run({ PEAKET_ENV: 'local', PEAKET_DATABASE_URL: 'postgresql://x:y@127.0.0.1:1/none' });
    expect(r.code).toBe(2);
    expect(r.logs).toContain('임시 키로 돌지 않는다');
  });
});
