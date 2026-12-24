// 화면이 쓰는 기술의 범위(ASVS 3.7.1·1.3.2·1.3.7): 플러그인 없이 브라우저 표준 기능만, 글을 코드로 바꿔 실행하는 길 없음, 템플릿은 코드에 고정.
// 팬 웹과 그 화면이 싣는 대기실 셸·좌석맵 패키지의 원본을 함께 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageHeaders, ROUTES } from './page-headers.ts';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIRS = ['apps/web/app', 'apps/web/src', 'apps/web/queue-room/src', 'packages/seatmap/src'];
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const files = DIRS.flatMap((d) => walk(join(ROOT, d))).filter((f) => /\.(m?js|tsx?|html)$/.test(f) && !/\.test\./.test(f));
/** 주석을 뺀 원본 */
const code = (f) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const hits = (re) => files.filter((f) => re.test(code(f))).map((f) => relative(ROOT, f).replaceAll('\\', '/'));

test('[ASVS v5.0.0-3.7.1] 팬 화면·대기실·좌석맵은 플러그인·Flash·애플릿·ActiveX를 쓰지 않는다', () => {
  assert.ok(files.length > 300, `본 파일 ${files.length}`);
  assert.deepEqual(hits(/<(object|embed|applet)[\s>]|createElement\(\s*['"](object|embed|applet)['"]|ActiveXObject|x-shockwave-flash|x-silverlight/i), []);
});

test('[ASVS v5.0.0-1.3.2] [ASVS v5.0.0-3.7.1] 모든 화면 경로의 CSP에 unsafe-eval이 없고 플러그인 내용을 막는다', () => {
  let seen = 0;
  for (const r of ROUTES.filter((x) => x.kind === 'page')) {
    const h = pageHeaders(r.pattern.replace(/\[[^\]]+\]/g, 'x-1'), { nonce: 'bm9uY2Utbm9uY2Utbm9uY2U' });
    for (const [name, value] of Object.entries(h)) {
      if (!/content-security-policy/i.test(name)) continue;
      seen++;
      assert.doesNotMatch(value, /'unsafe-eval'/, r.pattern);
      assert.match(value, /object-src 'none'/, r.pattern);
    }
  }
  assert.ok(seen > 10, `본 정책 ${seen}`);
});

test('[ASVS v5.0.0-1.3.2] [ASVS v5.0.0-1.3.7] 글을 코드나 템플릿으로 바꿔 실행하는 길이 없다', () => {
  assert.deepEqual(hits(/\beval\(|new Function\(|set(?:Timeout|Interval)\(\s*['"`]/), []);
  const deps = JSON.parse(readFileSync(join(ROOT, 'apps/web/package.json'), 'utf8'));
  const names = Object.keys({ ...deps.dependencies, ...deps.devDependencies });
  assert.deepEqual(names.filter((n) => /^(handlebars|mustache|ejs|pug|nunjucks|liquidjs|eta|lodash\.template|dot|squirrelly)$/.test(n)), []);
});
