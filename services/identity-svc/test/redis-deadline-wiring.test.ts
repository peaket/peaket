// 로그인 셈·가입 제안·기기 승인이 쓰는 세션·캐시 Redis의 호출 마감(architecture §5 '시간 초과 기본값': 핫패스 100ms·일반 500ms).
// 100ms로 부르면 비밀번호 확인(PBKDF2) 바로 뒤처럼 잠깐 바쁠 때 로그인 2단계가 503이 된다(2026-12-29 로컬 서버에서 두 번).
// main.ts는 가져오면 바로 돌아 부를 수 없다. 배선은 글로 보고, 마감의 동작은 packages/platform/test/redis.test.ts가 본다.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('BOT-120 identity-svc는 세션·캐시 Redis를 일반 API 마감으로 부른다', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const calls = [...main.matchAll(/createHotRedis\(\{[^}]*\}\)/g)].map((m) => m[0]);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('deadlineMs: REDIS_GENERAL_DEADLINE_MS');
});
