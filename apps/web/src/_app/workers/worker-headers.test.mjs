// 서비스 워커 경로의 응답 머리(계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 'T6에서 찾은 나머지' D4, docs/frontend.md §5.4·§5.14.1, ADR-0363 결정 5·6·7).
// 워커는 화면이 아니라 자기 스크립트 응답의 CSP를 따른다. 앱이 값을 주지 않으면 게이트웨이 기본값(default-src 'none')이 붙어 워커 안의 fetch가 모두 막히고 설치가 실패한다.
// 처리기 GET을 실제로 불러 응답을 본다. Next.js 서버 밖이라 요청 경계 함수 둘(connection·cacheLife)만 빈 것으로 두고, 워커 파일은 임시 폴더에 빌드 때와 같은 자리로 둔다.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { staticAssetCsp } from '@peaket/config/headers/security-headers.mjs';
import { PUSH_SW_FILE, SW_DIR, SW_FILES, SW_KILL_FILE } from '../../../scripts/service-worker.mjs';

const NEXT = { 'next/cache': 'export const cacheLife = () => undefined;', 'next/server': 'export const connection = async () => undefined;' };
registerHooks({
  resolve: (spec, ctx, next) => (Object.hasOwn(NEXT, spec) ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(NEXT[spec])}` } : next(spec, ctx)),
});

const FILES = { [SW_FILES[0]]: 'self.kind = "wallet";\n', [SW_KILL_FILE]: 'self.kind = "kill";\n', [PUSH_SW_FILE]: 'self.kind = "push";\n' };
const cwd = process.cwd();
const before = { mode: process.env.PEAKET_WALLET_SW_MODE, dist: process.env.PEAKET_NEXT_DIST };
const dir = mkdtempSync(join(tmpdir(), 'peaket-sw-headers-'));
mkdirSync(join(dir, '.next', SW_DIR), { recursive: true });
for (const [name, text] of Object.entries(FILES)) writeFileSync(join(dir, '.next', SW_DIR, name), text);
const setEnv = (key, value) => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
};
// 처리기는 실행 폴더 기준으로 읽는다
process.chdir(dir);
setEnv('PEAKET_NEXT_DIST', undefined);
after(() => {
  process.chdir(cwd);
  setEnv('PEAKET_WALLET_SW_MODE', before.mode);
  setEnv('PEAKET_NEXT_DIST', before.dist);
  rmSync(dir, { recursive: true, force: true });
});

/** 같은 출처만 여는 값(워커는 바깥 출처를 부르지 않는다) */
const WORKER_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";

for (const [n, what, route, mode, body, allowed] of [
  ['①', '월렛 워커 /my/tickets/sw.js', './wallet-worker-route.ts', undefined, FILES[SW_FILES[0]], '/my/tickets'],
  ['②', '월렛 킬 스위치(PEAKET_WALLET_SW_MODE=kill)', './wallet-worker-route.ts', 'kill', FILES[SW_KILL_FILE], '/my/tickets'],
  ['③', '웹 푸시 워커 /push/sw.js', './push-worker-route.ts', undefined, FILES[PUSH_SW_FILE], null],
]) {
  test(`[ASVS v5.0.0-3.4.3] FIX-demo-findings D4 ${n} ${what} 응답은 같은 출처만 여는 CSP를 주고 기존 머리는 그대로다`, async () => {
    setEnv('PEAKET_WALLET_SW_MODE', mode);
    const { GET } = await import(route);
    const res = await GET();
    assert.equal(res.status, 200);
    assert.equal(await res.text(), body);
    assert.equal(res.headers.get('content-type'), 'application/javascript; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.equal(res.headers.get('service-worker-allowed'), allowed);
    assert.equal(res.headers.get('content-security-policy'), WORKER_CSP);
    assert.equal(staticAssetCsp([]), WORKER_CSP, '값은 staticAssetCsp([]) 한 곳에서 나온다');
  });
}
