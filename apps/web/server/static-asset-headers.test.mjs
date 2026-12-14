// 소비자 웹 정적 자산(/_next/static/*)의 CSP(docs/frontend.md §5.14.1, 계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 D2·§4 T4).
// 앱이 값을 주지 않으면 게이트웨이가 API 기본값을 붙여 좌석맵 Worker가 나머지 조각을 가져오지 못한다.
// next.config.ts와 그것이 가져오는 모듈은 환경 값을 읽을 때 굳힐 수 있어, 환경마다 새 worker_threads(모듈·환경이 따로다)에서 읽는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

const CONFIG = new URL('../next.config.ts', import.meta.url).href;
const SOURCE = '/_next/static/:path*';

/** 그 환경에서 설정의 headers()가 주는 값. 설정에 headers가 없으면 'none' */
function headersIn(env) {
  const { NEXT_PUBLIC_API_ORIGIN: _drop, ...base } = process.env;
  const code = `import(${JSON.stringify(CONFIG)}).then(async ({ default: c }) => require('node:worker_threads').parentPort.postMessage(c.headers ? await c.headers() : 'none'))`;
  return new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, env: { ...base, ...env } });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (c) => reject(new Error(`설정을 읽다 끝났다(${c})`)));
  });
}
/** 정적 자산 규칙의 CSP 값(규칙도 머리도 하나뿐이어야 한다). CSP를 다른 주소에 붙이지 않는다(화면의 CSP는 proxy.ts·앞 서버 몫이다) */
function staticCsp(rules) {
  assert.ok(Array.isArray(rules), `next.config.ts에 headers()가 없다: ${rules}`);
  const csp = rules.flatMap((r) => r.headers.filter((h) => h.key.toLowerCase() === 'content-security-policy').map((h) => ({ source: r.source, value: h.value })));
  assert.deepEqual(csp.map((x) => x.source), [SOURCE]);
  return csp[0].value;
}

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T4 ① 웹 운영 빌드는 정적 자산에 CSP를 주고, API 출처를 주지 않으면 정본 이름이다', async () => {
  const want = "default-src 'none'; script-src 'self'; connect-src 'self' https://api.peaket.example wss://api.peaket.example; frame-ancestors 'none'";
  assert.equal(staticCsp(await headersIn({ NODE_ENV: 'production' })), want);
  assert.equal(staticCsp(await headersIn({ NODE_ENV: 'production', NEXT_PUBLIC_API_ORIGIN: '' })), want, '빈 값은 없는 것과 같다');
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T4 ② 웹의 API·WebSocket 출처가 환경 값을 따른다(포트까지)', async () => {
  assert.equal(
    staticCsp(await headersIn({ NODE_ENV: 'production', NEXT_PUBLIC_API_ORIGIN: 'https://api.peaket.example:18441' })),
    "default-src 'none'; script-src 'self'; connect-src 'self' https://api.peaket.example:18441 wss://api.peaket.example:18441; frame-ancestors 'none'",
  );
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T4 ③ 로컬 API 출처(http://localhost·127.0.0.1)면 WebSocket 출처는 wss가 아니라 ws다(apps/README.md의 로컬 빌드)', async () => {
  for (const host of ['localhost:18930', '127.0.0.1:4010']) {
    assert.equal(
      staticCsp(await headersIn({ NODE_ENV: 'production', NEXT_PUBLIC_API_ORIGIN: `http://${host}` })),
      `default-src 'none'; script-src 'self'; connect-src 'self' http://${host} ws://${host}; frame-ancestors 'none'`,
    );
  }
});

test('FIX-demo-findings T4 ④ 웹 개발 서버에서는 정적 자산 머리를 주지 않는다', async () => {
  assert.deepEqual(await headersIn({ NODE_ENV: 'development' }), []);
});
