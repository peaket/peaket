// 로컬 개발의 사람 확인 흉내 검증 서버(Cloudflare siteverify의 꼴). 계획 FEAT-partner-account-security-2026-12-23 AS-19, SCR-020, FR-021, docs/security/auth-controls.md §2.3.
// identity-svc의 진짜 검증 부품과의 왕복은 services/identity-svc/test/local-human-check.test.ts가 본다.
// 실행(저장소 뿌리): node --test tools/local/mock-siteverify.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const MODULE = new URL('./mock-siteverify.mjs', import.meta.url);
const load = () => import(MODULE.href);
const post = async (url, form) => (await fetch(url, { method: 'POST', body: new URLSearchParams(form) })).json();

async function started(t, env = { PEAKET_ENV: 'local' }) {
  const verifier = await (await load()).startSiteverify({ port: 0, env });
  t.after(() => verifier.close());
  return verifier;
}

for (const [n, name] of [['⑤', 'local'], ['⑥', 'ci']]) {
  test(`AS-19 ${n} ${name}에서는 루프백에만 뜨고, 흉내 창의 토큰에 siteverify 꼴로 답한다`, async (t) => {
    const { url } = await started(t, { PEAKET_ENV: name });
    assert.match(url, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/.*siteverify$/);
    const token = `sim.login.${randomUUID()}`;
    assert.partialDeepStrictEqual(await post(url, { secret: 's', response: token }), { success: true, action: 'login', hostname: 'partner.peaket.example' });
    // 관제 콘솔의 흉내 창(토큰 끝 .console, ADR-0590)은 관제의 hostname으로 답한다
    assert.partialDeepStrictEqual(await post(url, { secret: 's', response: `sim.login.${randomUUID()}.console` }), { success: true, action: 'login', hostname: 'console.peaket.example' });
    // 팬 웹 추가 검증의 흉내 창(action verify)은 팬 웹의 hostname으로 답한다
    assert.partialDeepStrictEqual(await post(url, { secret: 's', response: `sim.verify.${randomUUID()}` }), { success: true, action: 'verify', hostname: 'www.peaket.example' });
    const again = await post(url, { secret: 's', response: token });
    assert.deepEqual([again.success, again['error-codes']], [false, ['timeout-or-duplicate']]);
  });
}

test('AS-19 ⑦ 답이 늦어 같은 멱등 키로 다시 물으면 같은 답이고, 비밀이나 토큰이 없으면 거절한다', async (t) => {
  const { url } = await started(t);
  const form = { secret: 's', response: `sim.login.${randomUUID()}`, idempotency_key: randomUUID() };
  assert.equal((await post(url, form)).success, true);
  assert.equal((await post(url, form)).success, true);
  assert.equal((await post(url, { ...form, idempotency_key: randomUUID() })).success, false);
  assert.equal((await post(url, { response: `sim.login.${randomUUID()}` })).success, false);
  assert.equal((await post(url, { secret: 's' })).success, false);
});

for (const [n, env] of [['⑧', {}], ['⑨', { PEAKET_ENV: 'prod' }], ['⑩', { PEAKET_ENV: 'demo' }]]) {
  test(`AS-19 ${n} local·ci가 아니면(${env.PEAKET_ENV ?? '값 없음'}) 켜지지 않는다`, async () => {
    const { startSiteverify } = await load();
    await assert.rejects(async () => {
      const verifier = await startSiteverify({ port: 0, env });
      await verifier.close();
    }, /local/);
  });
}

test('AS-19 ⑪ 명령으로 띄워도 local·ci가 아니면 뜨지 않고 끝난다', async () => {
  const child = spawn(process.execPath, [fileURLToPath(MODULE), '0'], { env: { ...process.env, PEAKET_ENV: 'prod' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const timer = setTimeout(() => child.kill(), 10_000);
  let said = '';
  child.stderr.on('data', (c) => (said += c));
  const [code] = await once(child, 'exit');
  clearTimeout(timer);
  assert.ok(code > 0, `끝 코드 ${code}`);
  assert.match(said, /PEAKET_ENV|local/);
  assert.doesNotMatch(said, /Cannot find module/);
});

// dev-stack.mjs는 가져오면 바로 돌아 부를 수 없다. 배선은 글로 보고, 실제로 도는 것은 화면 확인이 본다
test('AS-19 ⑫ 로컬 dev 스택이 흉내 검증 서버를 띄우고 identity-svc에 그 주소와 비밀을 준다', () => {
  const stack = readFileSync(new URL('./dev-stack.mjs', import.meta.url), 'utf8');
  assert.match(stack, /start\(\s*'mock-siteverify',[^\n]*mock-siteverify\.mjs/);
  const identity = stack.slice(stack.indexOf('const identity = {'), stack.indexOf('const coreSecret'));
  assert.match(identity, /PEAKET_TURNSTILE_URL: `http:\/\/127\.0\.0\.1:\$\{P\.\w+\}\/[^`]*siteverify`/);
  assert.match(identity, /PEAKET_TURNSTILE_SECRET: '[^']+'/);
});

test('B-T5 로컬 dev 스택이 trust-svc에도 흉내 검증 서버의 주소와 비밀을 준다(없으면 팬 웹의 사람 확인이 늘 보류다)', () => {
  const stack = readFileSync(new URL('./dev-stack.mjs', import.meta.url), 'utf8');
  const trust = stack.slice(stack.indexOf('const trust = {'), stack.indexOf('const realtime = {'));
  assert.match(trust, /PEAKET_TURNSTILE_URL: `http:\/\/127\.0\.0\.1:\$\{P\.\w+\}\/[^`]*siteverify`/);
  assert.match(trust, /PEAKET_TURNSTILE_SECRET: '[^']+'/);
});
