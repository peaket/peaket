// 로컬 개발의 흉내 검증 서버(tools/local/mock-siteverify.mjs)와 사람 확인 검증 부품의 왕복(auth-controls §2.3, SCR-020, FR-021).
// 계획 FEAT-partner-account-security-2026-12-23 AS-19. 검증 부품(turnstileFromEnv, TurnstileHumanCheck)은 진짜이고, 로컬 dev 스택이 주는 것과 같은 환경 값으로 만든다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { turnstileFromEnv } from '../src/modules/admin/adapters/turnstile-human-check.js';

/** 흉내 모듈 가운데 이 시험이 쓰는 모양. 모듈은 실행 때 가져온다(JS라 타입 검사 범위에 넣지 않는다) */
interface Verifier {
  url: string;
  close(): Promise<void>;
}
interface MockSiteverify {
  startSiteverify(o: { port: number; env: Record<string, string | undefined> }): Promise<Verifier>;
}
const MODULE = new URL('../../../tools/local/mock-siteverify.mjs', import.meta.url).href;

let verifier: Verifier;
// real-time: 진짜 바깥 호출 클라이언트로 왕복하려면 루프백 포트가 필요하다(admin-login-http.test.ts와 같은 꼴) FEAT-partner-account-security-2026-12-23
beforeEach(async () => {
  verifier = await ((await import(MODULE)) as MockSiteverify).startSiteverify({ port: 0, env: { PEAKET_ENV: 'local' } });
});
afterEach(() => verifier?.close());

const check = (url: string) => turnstileFromEnv({ PEAKET_ENV: 'local', PEAKET_TURNSTILE_URL: url, PEAKET_TURNSTILE_SECRET: 'local-only' });
const partner = { aud: 'partner', remoteIp: '203.0.113.5' } as const;

test('AS-19 ③ 개발용 흉내 창의 로그인 토큰을 identity-svc가 받고, 같은 토큰을 다시 쓰면 거절한다', async () => {
  const human = check(verifier.url);
  const token = `sim.login.${randomUUID()}`;
  expect(await human.verify(token, partner)).toBe('OK');
  expect(await human.verify(token, partner)).toBe('FAILED');
  expect(await human.verify(`sim.login.${randomUUID()}`, partner)).toBe('OK');
});

test.each([
  ['다른 화면에서 받은 토큰', `sim.preverify.${randomUUID()}`],
  ['흉내 창의 것이 아닌 토큰', 'XXXX.DUMMY.TOKEN.XXXX'],
  ['고유 값이 없는 토큰', 'sim.login.'],
])('AS-19 ④ %s은 흉내 검증 서버를 거쳐도 거절한다', async (_what, token) => {
  expect(await check(verifier.url).verify(token, partner)).toBe('FAILED');
});
