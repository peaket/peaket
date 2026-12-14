// 파트너 콘솔 정적 자산(/_next/static/*)의 CSP(docs/frontend.md §5.14.1, 계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 D2·§4 T4).
// 좌석맵 편집기 Worker는 자기 스크립트 응답의 CSP를 따른다. 값이 없으면 게이트웨이가 API 기본값을 붙여 Worker가 나머지 조각을 가져오지 못한다.
// 환경마다 새 worker_threads(모듈·환경이 따로다)에서 설정을 읽는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

const CONFIG = new URL('./next.config.ts', import.meta.url).href;

/** 그 환경에서 설정의 headers()가 주는 값. 설정에 headers가 없으면 'none' */
function headersIn(env) {
  const code = `import(${JSON.stringify(CONFIG)}).then(async ({ default: c }) => require('node:worker_threads').parentPort.postMessage(c.headers ? await c.headers() : 'none'))`;
  return new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, env: { ...process.env, ...env } });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (c) => reject(new Error(`설정을 읽다 끝났다(${c})`)));
  });
}

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T4 ⑤ 파트너 운영 빌드는 정적 자산에만 CSP를 주고 바깥 연결 출처가 없다(API 환경 값과 상관없이)', async () => {
  for (const env of [{}, { NEXT_PUBLIC_PARTNER_API_ORIGIN: 'https://partner-api.peaket.example:18441' }]) {
    const rules = await headersIn({ NODE_ENV: 'production', ...env });
    assert.ok(Array.isArray(rules), `next.config.ts에 headers()가 없다: ${rules}`);
    const csp = rules.flatMap((r) => r.headers.filter((h) => h.key.toLowerCase() === 'content-security-policy').map((h) => [r.source, h.value]));
    assert.deepEqual(csp, [['/_next/static/:path*', "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"]]);
  }
});

test('FIX-demo-findings T4 ⑥ 파트너 개발 서버에서는 정적 자산 머리를 주지 않는다', async () => {
  assert.deepEqual(await headersIn({ NODE_ENV: 'development' }), []);
});
