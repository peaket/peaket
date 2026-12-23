#!/usr/bin/env node
// 로컬 개발의 이미지 처리 대역. core-svc가 개발용 폴더(PEAKET_IMAGE_STORE_DIR)에 둔 원본을 읽어 파생본을 만든다.
// gRPC 서버, 크기·형식 검사, 파생본 만들기는 진짜 image-worker의 코드(services/core-svc/dist/image-worker)를 그대로 쓰고 저장소만 S3에서 폴더로 바꾼다.
// 악성 코드 검사기는 없다. 원본을 모두 '위협 없음'으로 답하므로 local·ci에서만 켜지고 루프백에만 뜬다.
// 이미지 출처(운영의 img.peaket.example)도 대신한다. HTTP 포트에서 게시된 파생본만 내준다: 폴더의 public/을 먼저, 없으면 시드 그림이 든 apps/web/public을 본다.
// 쓰는 법: PEAKET_ENV=local node tools/local/local-image-worker.mjs <gRPC 포트> <폴더> <HTTP 포트>
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WORKER = new URL('../../services/core-svc/dist/image-worker/', import.meta.url);
/** 진짜 image-worker가 S3에서 읽는 상한과 같다(services/core-svc/src/image-worker/s3.ts) */
const MAX_OBJECT_BYTES = 10 * 1024 * 1024;
const WEB_PUBLIC = fileURLToPath(new URL('../../apps/web/public', import.meta.url));
/** 게시된 파생본의 주소 꼴(core-svc image-store.ts의 PUBLIC과 같다). 이 꼴만 받으므로 원본(quarantine)·준비 위치(staging)·뿌리 밖 경로는 가리킬 수 없다 */
const PUBLISHED = /^\/((?:production|banner|review)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/(?:240|320|640|960|1280)\.(avif|webp))$/;

/** core-svc의 LocalFolderImageStore와 같은 폴더를 보는 저장소. 객체 키를 뿌리 아래의 경로로 쓴다 */
function folderStore(root, { ImageObjectTooLarge, SCAN_TAG_KEY }) {
  const base = resolve(root);
  const pathOf = (key) => {
    const p = resolve(base, key);
    if (!p.startsWith(base + sep)) throw new Error('뿌리 밖 경로');
    return p;
  };
  return {
    async scanTags() {
      return { [SCAN_TAG_KEY]: 'NO_THREATS_FOUND' };
    },
    async read(key) {
      const p = pathOf(key);
      const { size } = await stat(p);
      if (size > MAX_OBJECT_BYTES) throw new ImageObjectTooLarge(size);
      return new Uint8Array(await readFile(p));
    },
    async putStaging(key, bytes) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, bytes);
    },
  };
}

/** roots를 차례로 보고 처음 있는 파일을 읽는다. 어디에도 없으면 null */
async function readFirst(roots, key) {
  for (const root of roots) {
    try {
      return await readFile(join(root, key));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return null;
}

/** 게시된 파생본만 내주는 HTTP 서버(GET·HEAD) */
async function startImageOrigin({ port, roots }) {
  const server = createServer(async (req, res) => {
    const reply = (status, headers = {}, body) => res.writeHead(status, { 'x-content-type-options': 'nosniff', ...headers }).end(body);
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, { allow: 'GET, HEAD' });
    const [, key, format] = PUBLISHED.exec(req.url.split('?', 1)[0]) ?? [];
    if (!key) return reply(404);
    try {
      const bytes = await readFirst(roots, key);
      if (!bytes) return reply(404);
      // 출처 격리(COEP require-corp)를 켠 화면도 다른 출처의 그림을 그릴 수 있게 cross-origin을 단다
      return reply(200, { 'content-type': `image/${format}`, 'content-length': bytes.length, 'cache-control': 'no-cache', 'cross-origin-resource-policy': 'cross-origin' }, req.method === 'GET' ? bytes : undefined);
    } catch {
      return reply(500);
    }
  });
  await new Promise((ready, failed) => {
    server.once('error', failed);
    server.listen(port, '127.0.0.1', ready);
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

const jsonLine = (level) => (fields, msg) => console.log(JSON.stringify({ level, ts: new Date().toISOString(), service: 'local-image-worker', ...fields, msg }));

/** gRPC 처리 서버와 이미지 출처를 함께 띄운다. 포트가 0이면 빈 포트를 고른다 */
export async function startLocalImageWorker({ port, httpPort, dir, env, fallbackPublic = WEB_PUBLIC, logger = { info: jsonLine('info'), warn: jsonLine('warn') } }) {
  if (!['local', 'ci'].includes(env.PEAKET_ENV)) throw new Error('이미지 처리 대역은 PEAKET_ENV가 local이나 ci일 때만 뜬다');
  const [{ startImageWorker }, { ImageObjectTooLarge }, { SCAN_TAG_KEY }] = await Promise.all(['server.js', 's3.js', 'scan.js'].map((f) => import(new URL(f, WORKER).href)));
  const origin = await startImageOrigin({ port: httpPort, roots: [resolve(dir, 'public'), fallbackPublic] });
  try {
    const worker = await startImageWorker({ host: '127.0.0.1', port, store: folderStore(dir, { ImageObjectTooLarge, SCAN_TAG_KEY }), logger });
    return { port: worker.port, httpPort: origin.port, close: async () => void (await Promise.all([worker.close(), origin.close()])) };
  } catch (e) {
    await origin.close();
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [rawPort, dir, rawHttpPort] = process.argv.slice(2);
  const portOf = (raw) => (/^\d{1,5}$/.test(raw ?? '') && Number(raw) <= 65_535 ? Number(raw) : undefined);
  const port = portOf(rawPort);
  const httpPort = portOf(rawHttpPort);
  if (port === undefined || httpPort === undefined || !dir) {
    console.error('쓰는 법: PEAKET_ENV=local node tools/local/local-image-worker.mjs <gRPC 포트> <폴더> <HTTP 포트>');
    process.exit(2);
  }
  try {
    const worker = await startLocalImageWorker({ port, httpPort, dir, env: process.env });
    console.log(`이미지 처리 대역: gRPC 127.0.0.1:${worker.port}, 이미지 출처 http://127.0.0.1:${worker.httpPort} → ${resolve(dir)}`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void worker.close().finally(() => process.exit(0)));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
