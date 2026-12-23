// 로컬 데모 이미지 출처 대역(LCH-150 T2, F-07-10, ADR-0528). S3 자리에 가짜 HTTP 서버를 두고 무엇이 S3까지 가는지 본다.
// 실제 moto·올리기까지 잇는 시험은 services/core-svc/test-int/review-image-worker.int.test.ts IMG-27이다.
// 실행(저장소 뿌리): node --test tools/local/demo-image-origin.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { parseOriginArgs, PUBLISHED_IMAGE_PATH, startDemoImageOrigin } from './demo-image-origin.mjs';

const ID = '01a27d5d-76f8-71ca-8a3e-f33e4eca4fdf';
const PHOTO = `/review/${ID}/240.webp`;

/** 가짜 S3와 이미지 출처를 띄운다. seen에는 S3가 받은 요청이 쌓인다 */
async function stage(t, answer = (_req, res) => res.writeHead(200, { 'content-type': 'binary/octet-stream', 'x-amz-meta-secret': 'x' }).end('IMG')) {
  const seen = [];
  const s3 = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    answer(req, res);
  });
  await new Promise((r) => s3.listen(0, '127.0.0.1', r));
  const origin = await startDemoImageOrigin({ endpoint: `http://127.0.0.1:${s3.address().port}`, bucket: 'peaket-image', host: '127.0.0.1', port: 0, env: { PEAKET_ENV: 'ci' } });
  t.after(async () => {
    await origin.close();
    s3.closeAllConnections();
    await new Promise((r) => s3.close(r));
  });
  return { seen, port: origin.port };
}

/** 주소를 다듬지 않고 그대로 보낸다(fetch는 ../를 먼저 풀어 버린다) */
const send = (port, path, { method = 'GET', headers = {} } = {}) =>
  new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString() }));
    });
    req.on('error', fail);
    req.end();
  });

test('LCH150-T2 ④ [F-07-10] 게시된 파생본은 200이고 형식·캐시 머리를 새로 달며, 쿼리·쿠키·인증 머리를 S3로 넘기지 않는다', async (t) => {
  const { seen, port } = await stage(t);
  const r = await send(port, `${PHOTO}?tagging&versionId=1`, { headers: { cookie: 'a=b', authorization: 'Bearer x' } });
  assert.equal(r.status, 200);
  assert.equal(r.body, 'IMG');
  assert.equal(r.headers['content-type'], 'image/webp');
  assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(r.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['x-amz-meta-secret'], undefined, 'S3 머리가 새어 나간다');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `/peaket-image${PHOTO}`);
  assert.equal(seen[0].headers.cookie, undefined);
  assert.equal(seen[0].headers.authorization, undefined);
  const head = await send(port, PHOTO, { method: 'HEAD' });
  assert.deepEqual([head.status, head.body, head.headers['content-length']], [200, '', '3']);
  const avif = await send(port, `/production/${ID}/640.avif`);
  assert.equal(avif.headers['content-type'], 'image/avif');
});

test('LCH150-T2 ⑤ [F-07-10] 원본·준비 위치·목록·경로 벗어나기·쓰기 요청은 S3에 닿지 않고 거절된다', async (t) => {
  const { seen, port } = await stage(t);
  const bad = [
    `/quarantine/review/${ID}`,
    `/staging${PHOTO}`,
    '/',
    '/?list-type=2',
    '/review/',
    `/review/${ID}`,
    `/review/${ID}/`,
    `/review/${ID}/original.png`,
    `/review/${ID}/240.avif`,
    `/review/${ID}/241.webp`,
    `/review/${ID.toUpperCase()}/240.webp`,
    `${PHOTO}/x`,
    `${PHOTO}%0a`,
    `/peaket-image${PHOTO}`,
    `/review/../quarantine/review/${ID}`,
    `/review/..%2fquarantine%2freview%2f${ID}`,
    `//review/${ID}/240.webp`,
  ];
  for (const path of bad) assert.equal((await send(port, path)).status, 404, path);
  for (const method of ['PUT', 'POST', 'DELETE', 'PATCH', 'OPTIONS']) {
    const r = await send(port, PHOTO, { method });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.allow, 'GET, HEAD');
  }
  assert.deepEqual(seen, [], 'S3까지 간 요청이 있다');
});

test('LCH150-T2 ⑥ [F-07-10] S3가 없음·거절이면 404, 고장이면 502이고 S3 본문을 내보내지 않는다', async (t) => {
  let status = 404;
  const { port } = await stage(t, (_req, res) => res.writeHead(status).end('<Error>bucket detail</Error>'));
  for (const [s3, want] of [[404, 404], [403, 404], [500, 502], [204, 502]]) {
    status = s3;
    const r = await send(port, PHOTO);
    assert.deepEqual([r.status, r.body], [want, ''], `S3 ${s3}`);
  }
});

test('LCH150-T2 ⑦ [F-07-10] 받는 주소의 꼴은 core-svc가 게시하는 키의 꼴과 같다', () => {
  const src = readFileSync(new URL('../../services/core-svc/src/modules/catalog/adapters/image-store-s3.ts', import.meta.url), 'utf8');
  const part = (name) => {
    const m = new RegExp(`^const ${name} = '(.+)';$`, 'm').exec(src);
    assert.ok(m, `image-store-s3.ts에 ${name}이 없다`);
    return m[1].replaceAll('\\\\', '\\');
  };
  assert.match(src, /^const PUBLIC = new RegExp\(`\^\$\{KIND\}\/\$\{ID\}\/\$\{NAME\}\$`\);$/m, 'PUBLIC의 짜임이 바뀌었다');
  assert.equal(PUBLISHED_IMAGE_PATH, `^/${part('KIND')}/${part('ID')}/${part('NAME')}$`);
  const cache = /^const PUBLIC_CACHE = '(.+)';$/m.exec(src)?.[1];
  assert.equal(cache, 'public, max-age=31536000, immutable', '게시할 때 다는 캐시 값이 바뀌었다');
});

test('LCH150-T2 ⑧ [F-07-10] local·ci가 아니면 뜨지 않고, 인자가 틀리면 멈춘다', async () => {
  for (const PEAKET_ENV of [undefined, 'demo', 'staging', 'prod']) {
    await assert.rejects(startDemoImageOrigin({ endpoint: 'http://127.0.0.1:1', bucket: 'b', host: '127.0.0.1', port: 0, env: { PEAKET_ENV } }), /local이나 ci/);
  }
  const ok = ['--endpoint', 'http://127.0.0.1:1', '--bucket', 'b', '--host', '127.0.0.1', '--port', '8080'];
  assert.deepEqual(parseOriginArgs(ok), { endpoint: 'http://127.0.0.1:1', bucket: 'b', host: '127.0.0.1', port: 8080 });
  for (const bad of [ok.slice(0, 6), [...ok, '--write', '1'], [...ok.slice(0, 7), '99999'], ok.slice(0, 7)]) assert.throws(() => parseOriginArgs(bad));
});
