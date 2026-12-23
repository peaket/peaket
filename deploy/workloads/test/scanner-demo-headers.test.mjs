// 데모 스캐너 nginx의 응답 헤더 정적 시험(O-T54 SW-22, docs/frontend.md §5.14.1 묶음 D, ASVS 3.4.3).
// 기준은 패키지 생성기 staticAppHeaders('scanner')이고 출처의 데모 포트만 다르다. 이 CSP에서 앱이 뜨는지는 tools/web-checks/scanner-scan이 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { staticAppHeaders } from '../../../packages/config/headers/security-headers.mjs';

const conf = readFileSync(new URL('../../local/demo/nginx/scanner.conf', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const variables = new Map([...conf.matchAll(/^\s*set \$([A-Za-z0-9_]+) (?:"([^"]*)"|'([^']*)');/gm)].map((m) => [m[1], m[2] ?? m[3]]));
const expected = staticAppHeaders('scanner', { origins: { scannerApi: 'https://scanner-api.peaket.example:18445' } });

/** location 블록의 이름과 본문 */
const locations = [...conf.matchAll(/^ {2}location ([^{]+?) \{\n([\s\S]*?)\n {2}\}/gm)].map((m) => ({ selector: m[1], body: m[2] }));
/** 앱 문서(index.html)를 주는 경로. nginx는 블록에 add_header가 있으면 바깥 것을 물려받지 않으므로 블록마다 본다 */
const documents = ['= /index.html', '/'];
/** 해시 자산 경로. 판정 Worker의 CSP는 문서가 아니라 이 스크립트 응답에서 온다 */
const ASSETS = '/assets/';

/** 모든 상태 코드에 붙는(always) 헤더를 이름→값으로 */
function headersOf(selector) {
  const block = locations.find((l) => l.selector === selector);
  assert.ok(block, `nginx에 location ${selector} 블록이 없다`);
  const out = {};
  for (const m of block.body.matchAll(/add_header\s+([A-Za-z-]+)\s+(?:"([^"]*)"|'([^']*)'|\$([A-Za-z0-9_]+))\s+always;/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? variables.get(m[4]);
  return out;
}

/** CSP를 지시문→정렬한 출처로. 줄 차례만 다른 정책은 같은 뜻이다 */
const cspOf = (policy) =>
  Object.fromEntries(
    String(policy ?? '')
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name, sources.sort()]),
  );

for (const selector of [...documents, ASSETS]) {
  const ir = selector === ASSETS ? 'IR-09 ' : '';
  test(`O-T54 SW-22 ${ir}① ${selector} 응답의 CSP가 생성기의 스캐너 정책과 같은 뜻이고 WebAssembly 판독을 허용한다 [ASVS v5.0.0-3.4.3]`, () => {
    const csp = cspOf(headersOf(selector)['content-security-policy']);
    assert.deepEqual(csp['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
    assert.deepEqual(csp, cspOf(expected['Content-Security-Policy']));
  });

  test(`O-T54 SW-22 ${ir}② ${selector} 응답이 카메라를 이 출처에만 열고 나머지 헤더도 생성기와 같다`, () => {
    const got = headersOf(selector);
    assert.match(got['permissions-policy'] ?? '', /(^|, )camera=\(self\)(,|$)/);
    for (const [name, value] of Object.entries(expected)) {
      if (name !== 'Content-Security-Policy') assert.equal(got[name.toLowerCase()], value, name);
    }
  });
}
