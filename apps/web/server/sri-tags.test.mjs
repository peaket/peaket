// HTML 스크립트 태그의 integrity 채우기(ADR-0547, ASVS v5.0.0-3.6.1). 실행: pnpm --filter @peaket/web test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCspHashServer, CSP_TEMPLATE_HEADER, HASH_SENTINEL } from './csp-hash-server.mjs';
import { addIntegrity, integrityStream, readSriManifest, SRI_MANIFEST_FILE } from './sri-tags.mjs';

const A = `sha256-${'A'.repeat(43)}=`;
const B = `sha256-${'B'.repeat(43)}=`;
const SRI = new Map([['static/chunks/a.js', A], ['static/chunks/b.js', B]]);

test('[ASVS v5.0.0-3.6.1] 표에 있는 /_next/static/ 스크립트와 그 미리 받기 링크에만 integrity를 채운다', () => {
  assert.equal(addIntegrity('<script src="/_next/static/chunks/a.js?dpl=v1" async="" nonce="n"></script>', SRI), `<script src="/_next/static/chunks/a.js?dpl=v1" async="" nonce="n" integrity="${A}"></script>`);
  assert.equal(addIntegrity('<link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/b.js"/>', SRI), `<link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/b.js" integrity="${B}"/>`);
  for (const same of [
    `<script src="/_next/static/chunks/a.js" integrity="${B}"></script>`,
    '<script src="/_next/static/chunks/old.js"></script>',
    '<script src="/static/chunks/a.js"></script>',
    '<script src="https://evil.example/_next/static/chunks/a.js"></script>',
    '<script>self.__next_f.push([1,"static/chunks/a.js"])</script>',
    '<link rel="preload" as="style" href="/_next/static/chunks/a.js"/>',
    '<p>&lt;script src="/_next/static/chunks/a.js"&gt;</p>',
  ]) assert.equal(addIntegrity(same, SRI), same);
});

test('[ASVS v5.0.0-3.6.1] 흘려 보내는 HTML을 어디서 끊어도 결과 바이트가 같다(태그 한가운데·한글 글자 한가운데)', async () => {
  const html = Buffer.from('<html><p>좌석</p><script src="/_next/static/chunks/a.js" async=""></script>끝<link rel="preload" as="script" href="/_next/static/chunks/b.js"/>1 < 2</html>', 'utf8');
  const want = addIntegrity(html.toString('utf8'), SRI);
  assert.equal(want.match(/integrity=/g).length, 2);
  for (let cut = 1; cut < html.length; cut += 1) {
    const s = integrityStream(SRI);
    const out = [];
    s.on('data', (c) => out.push(c));
    const ended = new Promise((r) => s.on('end', r));
    s.write(html.subarray(0, cut));
    s.end(html.subarray(cut));
    await ended;
    assert.equal(Buffer.concat(out).toString('utf8'), want, `${cut}바이트에서 끊음`);
  }
});

test('[ASVS v5.0.0-3.6.1] 앞 서버는 요청 화면(틀 없음)도 앞 조각을 붙잡지 않고 흘리며, 캐시 화면·요청 화면 모두 integrity를 채운다', async () => {
  let finish;
  const up = createServer((req, res) => {
    const cached = req.url === '/cached';
    const body = '<script src="/_next/static/chunks/a.js" async=""></script>';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(cached ? { [CSP_TEMPLATE_HEADER]: `script-src 'self' ${HASH_SENTINEL}`, 'content-length': String(body.length) } : {}) });
    if (cached || req.method === 'HEAD') return res.end(req.method === 'HEAD' ? undefined : body);
    res.write(body);
    finish = () => res.end('<script src="/_next/static/chunks/b.js" async=""></script>');
  });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  const front = createCspHashServer({ upstream: `http://127.0.0.1:${up.address().port}`, sri: SRI });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${front.address().port}`;
  try {
    const cached = await fetch(`${base}/cached`);
    const text = await cached.text();
    assert.match(text, new RegExp(`integrity="${A.replace(/[+]/g, '\\+')}"`));
    assert.equal(cached.headers.get('content-length'), String(text.length));
    const head = await fetch(`${base}/cached`, { method: 'HEAD' });
    assert.equal(head.headers.get('content-length'), null, 'HEAD가 고치기 전 길이를 알리지 않는다');

    const res = await fetch(`${base}/request`);
    const reader = res.body.getReader();
    const first = Buffer.from((await reader.read()).value).toString('utf8');
    assert.ok(first.includes(`integrity="${A}"`), '뒤 조각이 오기 전에 앞 조각을 내보낸다');
    finish();
    let rest = '';
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += Buffer.from(r.value).toString('utf8');
    assert.ok(rest.includes(`integrity="${B}"`));
  } finally {
    for (const s of [front, up]) {
      s.closeAllConnections();
      await new Promise((r) => s.close(r));
    }
  }
});

test('[ASVS v5.0.0-3.6.1] 빌드 SRI 표가 없거나 비었거나 값의 꼴이 틀리면 던진다', () => {
  const dist = mkdtempSync(join(tmpdir(), 'sri-tags-'));
  try {
    assert.throws(() => readSriManifest(dist), /읽지 못했다/);
    mkdirSync(join(dist, 'server'));
    for (const [body, why] of [['{}', /비었다/], ['{"static/a.js":"md5-x"}', /꼴이 아니다/]]) {
      writeFileSync(join(dist, SRI_MANIFEST_FILE), body);
      assert.throws(() => readSriManifest(dist), why);
    }
    writeFileSync(join(dist, SRI_MANIFEST_FILE), JSON.stringify(Object.fromEntries(SRI)));
    assert.deepEqual(readSriManifest(dist), SRI);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
