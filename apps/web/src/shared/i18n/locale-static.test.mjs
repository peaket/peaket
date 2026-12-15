// 로케일 홈 틀(`/[locale]`)이 한 조각 주소를 모두 받게 되면서, proxy의 '로케일 자리에 모르는 글자' 판정이 public/ 정적 파일까지
// 404 화면으로 고쳐 쓰지 않는지 본다(ADR-0461 결정 3, 감독 reflow 검사에서 찾은 결함: /sale-paused.html이 404라 월렛 워커 설치가 실패).
// proxy를 실제 NextRequest로 부르고, 고쳐 쓴 곳은 응답 머리 x-middleware-rewrite로 읽는다(locale-cookie.test.mjs와 같은 방식).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (spec, ctx, next) => next(spec === 'next/server' ? 'next/server.js' : spec, ctx) });
const { NextRequest } = await import('next/server.js');
const { proxy, config } = await import('../../../proxy.ts');

const ORIGIN = 'https://www.peaket.example';
const publicDir = fileURLToPath(new URL('../../../public', import.meta.url));

/** public/ 아래 모든 파일의 주소 */
function publicPaths(dir = publicDir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? publicPaths(p) : [`/${relative(publicDir, p).split('\\').join('/')}`];
  });
}

/** proxy가 실제로 보는 주소인지. matcher 첫 줄 `/((?!…).*)`은 이름 없는 묶음 하나라 정규식으로 그대로 읽힌다 */
const matcherRe = new RegExp(`^${config.matcher[0]}$`);

const call = (path, headers = { 'accept-language': 'ko-KR' }) => proxy(new NextRequest(ORIGIN + path, { headers }));
const rewrittenTo = (res) => (res.headers.get('x-middleware-rewrite') ? new URL(res.headers.get('x-middleware-rewrite')).pathname : undefined);

test('NFR-024 L10N-STATIC ① public/의 정적 파일 가운데 proxy를 지나는 것은 404 화면으로 고쳐 쓰지 않는다', async () => {
  const seen = publicPaths().filter((p) => matcherRe.test(p));
  assert.ok(seen.includes('/sale-paused.html'), `matcher를 지나는 파일: ${seen.join(' ')}`);
  const broken = [];
  for (const path of seen) {
    const res = await call(path);
    const to = rewrittenTo(res);
    if (to !== undefined || res.status === 404) broken.push(`${path} → ${res.status} ${to ?? ''}`.trim());
  }
  assert.deepEqual(broken, []);
});

test('NFR-024 L10N-STATIC ② 로케일 자리에 모르는 언어 꼴(/fr, /fr/shop)은 계속 404 화면으로 고쳐 쓴다', async () => {
  for (const path of ['/fr/shop', '/fr', '/xx/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01']) {
    assert.equal(rewrittenTo(await call(path)), '/_peaket/not-found', path);
  }
  // 아는 언어와 한국어 주소는 고쳐 쓰지 않는다
  for (const path of ['/en/shop', '/ja', '/shop']) assert.equal(rewrittenTo(await call(path)), undefined, path);
});
