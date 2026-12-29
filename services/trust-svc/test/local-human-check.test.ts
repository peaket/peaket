// 로컬 개발의 흉내 검증 서버(tools/local/mock-siteverify.mjs)와 추가 검증의 사람 확인 검증 부품의 왕복(docs/features/bot-defense.md §6, B-T5).
// 검증 부품(turnstileFromEnv, TurnstileHumanCheck)은 진짜이고, 로컬 dev 스택이 주는 것과 같은 환경 값으로 만든다. 로그인 쪽 짝은 services/identity-svc/test/local-human-check.test.ts다.
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { turnstileFromEnv } from '../src/modules/scoring/adapters/turnstile-human-check.js';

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
// real-time: 진짜 바깥 호출 클라이언트로 왕복하려면 루프백 포트가 필요하다
beforeEach(async () => {
  verifier = await ((await import(MODULE)) as MockSiteverify).startSiteverify({ port: 0, env: { PEAKET_ENV: 'local' } });
});
afterEach(() => verifier?.close());

const verify = (token: string) =>
  turnstileFromEnv({ PEAKET_ENV: 'local', PEAKET_TURNSTILE_URL: verifier.url, PEAKET_TURNSTILE_SECRET: 'local-only' }).verify({ token, action: 'verify', deadlineAtMs: Date.now() + 5_000 });

test('B-T5 팬 웹 추가 검증의 흉내 토큰을 trust-svc가 받고, 같은 토큰을 다시 쓰면 거절한다', async () => {
  const token = `sim.verify.${randomUUID()}`;
  expect(await verify(token)).toBe('PASSED');
  expect(await verify(token)).toBe('FAILED');
});

test.each([
  ['로그인 화면에서 받은 토큰', `sim.login.${randomUUID()}`],
  ['흉내 창의 것이 아닌 토큰', 'XXXX.DUMMY.TOKEN.XXXX'],
])('B-T5 %s은 흉내 검증 서버를 거쳐도 거절한다', async (_what, token) => {
  expect(await verify(token)).toBe('FAILED');
});
