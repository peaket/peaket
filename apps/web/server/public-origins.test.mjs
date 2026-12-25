// 웹 서버의 바깥 주소 시작 검사(U-20, ADR-0563)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertPublicOrigins, isRealOrigin } from './public-origins.mjs';

const GOOD = { PEAKET_SITE_ORIGIN: 'https://www.peaket.site', PEAKET_STAFF_WEB_ORIGIN: 'https://staff.peaket.site/' };

test('HOT-390 ⑫ 운영으로 보는 환경은 두 출처가 없거나 자리 표시면 이름을 밝히고 멈추고, local·ci·demo는 그대로 뜬다', () => {
  for (const PEAKET_ENV of ['prod', 'staging', undefined, 'PROD']) {
    assert.doesNotThrow(() => assertPublicOrigins({ ...GOOD, PEAKET_ENV }));
    for (const name of Object.keys(GOOD)) for (const bad of [undefined, '', 'https://www.peaket.example', 'http://www.peaket.site']) assert.throws(() => assertPublicOrigins({ ...GOOD, PEAKET_ENV, [name]: bad }), new RegExp(name));
  }
  for (const PEAKET_ENV of ['local', 'ci', 'demo']) assert.doesNotThrow(() => assertPublicOrigins({ PEAKET_ENV }));
  for (const v of ['https://localhost', 'https://10.0.0.1', 'https://a.example.com', 'https://a.peaket.site/x', 'https://web', undefined]) assert.equal(isRealOrigin(v), false, String(v));
});

test('HOT-390 ⑫ 시작 파일이 Next.js를 띄우기 전에 이 검사로 멈춘다', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./start.mjs', import.meta.url))], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, PEAKET_ENV: 'prod', PEAKET_WEB_CACHE_REDIS_URL: 'redis://127.0.0.1:1', PEAKET_SITE_ORIGIN: '', PEAKET_STAFF_WEB_ORIGIN: '' } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PEAKET_SITE_ORIGIN·PEAKET_STAFF_WEB_ORIGIN/);
});
