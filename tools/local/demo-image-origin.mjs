#!/usr/bin/env node
// 로컬 데모의 이미지 출처 대역(LCH-150 T2, F-07-10, ADR-0528). 운영에서 CDN이 맡는 자리다: 로컬 S3(moto)에 게시된 파생본만 읽어 준다.
// - 받는 주소는 게시된 파생본의 꼴 하나뿐이다. 원본(quarantine/)·준비 위치(staging/)·버킷 목록·다른 경로는 S3에 묻지 않고 404로 끝낸다.
// - 쿼리와 요청 머리는 S3로 넘기지 않는다(?tagging·?acl 같은 S3 하위 기능과 쿠키가 새지 않게).
// - 자격 증명이 없다. 버킷 정책이 공개 접두사만 열어 두므로, 이 서버가 틀려도 비공개 객체는 S3가 거절한다.
// PEAKET_ENV가 local·ci일 때만 뜬다. ConfigMap 하나로 파드에 싣기 때문에 다른 파일을 가져오지 않는다.
// 쓰는 법: PEAKET_ENV=local node tools/local/demo-image-origin.mjs --endpoint http://127.0.0.1:5000 --bucket peaket-image --host 127.0.0.1 --port 8080
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

/** 게시된 파생본의 주소 꼴. core-svc image-store-s3.ts의 PUBLIC과 같아야 한다(demo-image-origin.test.mjs가 견준다). */
export const PUBLISHED_IMAGE_PATH =
  '^/(?:production|banner|review)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(?:(?:320|640|960|1280)\\.(?:avif|webp)|(?:240|1280)\\.webp)$';
const PUBLISHED = new RegExp(PUBLISHED_IMAGE_PATH);
const S3_TIMEOUT_MS = 5_000;

/** 요청 주소에서 S3 객체 키를 얻는다. 게시된 파생본의 꼴이 아니면 undefined */
export function publishedKey(url) {
  const path = String(url).split('?', 1)[0];
  return PUBLISHED.test(path) ? path.slice(1) : undefined;
}

/** 읽기 전용 HTTP 서버를 띄운다. 포트가 0이면 빈 포트를 고른다 */
export async function startDemoImageOrigin({ endpoint, bucket, host, port, env, fetchImpl = fetch }) {
  if (!['local', 'ci'].includes(env.PEAKET_ENV)) throw new Error('이미지 출처 대역은 PEAKET_ENV가 local이나 ci일 때만 뜬다');
  const base = `${endpoint.replace(/\/+$/, '')}/${bucket}`;
  const server = createServer(async (req, res) => {
    const reply = (status, headers = {}, body) => res.writeHead(status, { 'x-content-type-options': 'nosniff', ...headers }).end(body);
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, { allow: 'GET, HEAD' });
    const key = publishedKey(req.url);
    if (!key) return reply(404);
    try {
      // 꼴을 이미 확인했지만 조각마다 다시 인코딩해, 꼴이 느슨해져도 다른 경로·쿼리를 부르지 못하게 한다
      const objectPath = key.split('/').map(encodeURIComponent).join('/');
      const r = await fetchImpl(`${base}/${objectPath}`, { redirect: 'error', signal: AbortSignal.timeout(S3_TIMEOUT_MS) });
      // 없는 객체와 거절된 객체를 가르지 않는다(있는지 알려 주지 않는다)
      if (r.status === 404 || r.status === 403) return reply(404);
      if (r.status !== 200) throw new Error(`S3 응답 ${r.status}`);
      const bytes = Buffer.from(await r.arrayBuffer());
      // 형식은 확장자로 정한다. 모의 검사기가 태그를 붙이며 객체를 다시 넣어 S3의 형식·캐시 머리가 지워지기 때문이다.
      // 캐시 값은 core-svc가 게시할 때 다는 값(PUBLIC_CACHE)과 같다. 관제 콘솔처럼 다른 출처의 화면도 그리도록 cross-origin을 단다
      return reply(
        200,
        {
          'content-type': `image/${key.slice(key.lastIndexOf('.') + 1)}`,
          'content-length': bytes.length,
          'cache-control': 'public, max-age=31536000, immutable',
          'cross-origin-resource-policy': 'cross-origin',
        },
        req.method === 'GET' ? bytes : undefined,
      );
    } catch (e) {
      console.error(JSON.stringify({ event: 'demo_image_origin_failed', key, error: e instanceof Error ? e.message : String(e) }));
      return reply(502);
    }
  });
  await new Promise((ready, failed) => {
    server.once('error', failed);
    server.listen(port, host, ready);
  });
  return {
    port: server.address().port,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

/** @param {string[]} argv */
export function parseOriginArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = /^--(endpoint|bucket|host|port)$/.exec(argv[i])?.[1];
    if (!name) throw new Error(`모르는 인자: ${argv[i]}`);
    if (!argv[i + 1]) throw new Error(`${argv[i]} 값이 없다`);
    out[name] = argv[i + 1];
  }
  for (const name of ['endpoint', 'bucket', 'host', 'port']) if (!out[name]) throw new Error(`--${name}이 필요하다`);
  if (!/^\d{1,5}$/.test(out.port) || Number(out.port) > 65_535) throw new Error(`--port가 틀렸다: ${out.port}`);
  return { ...out, port: Number(out.port) };
}

/** ConfigMap 볼륨은 파일을 심링크로 놓으므로 실제 경로끼리 견준다(mock-malware-scanner.mjs와 같은 까닭) */
function isEntryPoint(argv1) {
  try {
    return Boolean(argv1) && realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint(process.argv[1])) {
  const o = parseOriginArgs(process.argv.slice(2));
  const origin = await startDemoImageOrigin({ ...o, env: process.env });
  console.log(JSON.stringify({ event: 'demo_image_origin_started', port: origin.port, bucket: o.bucket }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void origin.close().finally(() => process.exit(0)));
}
