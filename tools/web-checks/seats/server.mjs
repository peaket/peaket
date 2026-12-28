// 5만 석 좌석 화면 시험 서버(S-T21·S-T31 ⑥, BAT-182). Docker 없이 도는 realtime-gw 대역이다(감독 결정 2026-11-20).
// - 5만 석 좌석맵 파일·전체/구역 스냅샷을 내고, 스냅샷 요청 시각·구역·입장 토큰 유무를 기록한다.
// - 좌석 스트림은 apps/web/scripts/mock-api/seat-stream/의 대역을 그대로 쓴다(같은 바이트·하위 프로토콜·4429/4403).
// - 검사 제어: GET /__seats/log, /__seats/reset, /__seats/delta?section=&count=&every=&seat=, /__seats/interval?ms=, /__seats/close?code=
// - 전송 압축(F-08-1-net 계획 §2): 좌석맵 파일과 글 형식 정적 자원은 운영 CDN처럼 Accept-Encoding대로 br·gzip으로 보낸다.
//   귀를 열기 전에 한 번만 미리 압축하고(요청마다 다시 압축하지 않는다), 응답마다 전송 한 줄을 /__seats/log의 transfers에 남긴다.
//   좌석 스냅샷·제어·404 응답과 좌석 스트림은 압축하지 않는다.
// 서버 상한·프레임·Pub/Sub 자체는 realtime-gw 시험(BAT-052)이 본다. 이 서버는 화면의 구독·해제·닫힘 0을 보는 무대다.
// 시험은 startSeatsServer를 불러 쓰고, 준비(Vite 빌드)·귀 열기는 명령줄로 띄울 때만 한다(node seats/server.mjs --port <번호>).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createSeatStreamMock } from '../../../apps/web/scripts/mock-api/seat-stream/handlers.ts';
import { COMPRESSIBLE, fileIndex, keyOfUrl, pickEncoding, precompress } from '../lib/serve.mjs';
import { SECTIONS, SEATS_PER_SECTION, fullSnapshot, sectionSnapshot, layoutFile } from './layout.mjs';
import { PRELOAD_LIST_URL, WARM_PAGE_URL, lateSeatAssets, seatPreloadAssets } from './preload.mjs';
import { prepare } from './setup.mjs';

const DIST = fileURLToPath(new URL('./dist/', import.meta.url));
const GEN = new URL('./gen/', import.meta.url);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const JSON_TYPE = 'application/json; charset=utf-8';
/** /__seats/log의 encoded에서 좌석맵 파일을 가리키는 열쇠 */
const LAYOUT_KEY = 'layout';
/** 캐시 머리글(F-08-1-preload 계획 §5.3). 정본: docs/frontend.md §2.5 캐시 표, docs/devops.md §6.6, ADR-0063 */
const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
const CACHE_HTML = 'private, no-store';
const CACHE_LIST = 'no-cache';
const CACHE_NONE = 'no-store';

/** 설정한 폴더 안의 경로만(CodeQL js/path-injection) */
function within(root, p) {
  const rootAbs = resolve(root);
  const abs = resolve(rootAbs, p);
  const rel = relative(rootAbs, abs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)) ? abs : null;
}

const int = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
const sizes = (p) => ({ identity: p.identity.length, br: p.br.length, gzip: p.gzip.length });

/**
 * 좌석 화면 시험 서버를 띄운다. dist(빌드한 시험 페이지)를 훑고, 좌석맵 파일과 글 형식 자원을 미리 압축한 뒤 귀를 연다.
 * 준비(Vite 빌드)는 하지 않는다. port: 0이면 빈 포트.
 * @param {{ port: number, host?: string, dist: string, layoutBody: Buffer | string, now?: () => number }} opts
 * @returns {Promise<import('node:http').Server>}
 */
export async function startSeatsServer({ port, host = '127.0.0.1', dist, layoutBody, now = Date.now }) {
  const files = await fileIndex(dist);

  // 미리 받기 목록은 귀를 열기 전에 만든다. 첫 화면 스크립트나 늦은 파일을 못 찾으면 여기서 던져 서버를 남기지 않는다
  // (모자란 목록으로 조용히 재지 않는다. F-08-1-preload 계획 §5.2·§6.3, ADR-0475 결정 5)
  const indexPath = files.get('/index.html');
  if (!indexPath) throw new Error('dist/index.html이 없어 미리 받기 목록을 만들 수 없다');
  const firstScreen = seatPreloadAssets(await readFile(indexPath, 'utf8'));
  const lateFiles = lateSeatAssets({
    entryFiles: firstScreen.filter((path) => path.endsWith('.js')),
    read: (path) => {
      const abs = files.get(path);
      if (!abs) throw new Error(`dist에 ${path}가 없어 미리 받기 목록을 만들 수 없다`);
      return readFileSync(abs, 'utf8');
    },
  });
  // 차례는 제품처럼 첫 화면 자산 → 늦은 파일이고, 겹치면 한 번만 담는다
  const preload = [...new Set([...firstScreen, ...lateFiles])];
  const preloadBody = Buffer.from(JSON.stringify({ v: 1, assets: preload }));
  /** 같은 출처의 빈 페이지. 스크립트가 없고 전송 줄을 남기지 않는다 */
  const warmBody = Buffer.from('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>미리 받기</title></head><body></body></html>');

  // 귀를 열기 전에 한 번만 압축한다(계획 §2.3). 요청 때는 고른 벌을 그대로 보낸다
  let compressions = 0;
  const pack = (body) => {
    compressions += 2;
    return precompress(body);
  };
  const layout = pack(layoutBody);
  /** 정적 자원 지도 열쇠 → 세 벌 */
  const packs = new Map();
  for (const [key, abs] of files) if (COMPRESSIBLE.has(extname(abs))) packs.set(key, pack(await readFile(abs)));
  const encoded = { [LAYOUT_KEY]: sizes(layout), ...Object.fromEntries([...packs].map(([key, p]) => [key, sizes(p)])) };

  /** 구역 판(스냅샷 응답에 싣는다). 델타를 보낼 때마다 올린다 */
  const versions = new Map(Array.from({ length: SECTIONS }, (_, s) => [s, 1]));
  /** 스냅샷 요청 기록 { at(벽시계 ms), section(null이면 전체), admission } */
  let snapshots = [];
  let layoutRequests = 0;
  /** 전송 기록 { at, kind: 'layout' | 'asset', key, encoding: 'br' | 'gzip' | 'identity', bytes(보낸 바이트), rawBytes(원본 바이트) } */
  let transfers = [];
  /** 좌석 스트림 대역(같은 바이트·하위 프로토콜·닫힘 코드) */
  const stream = createSeatStreamMock({ now: () => now() });

  const send = (res, status, type, body, cache = CACHE_NONE) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': cache });
    res.end(body);
  };
  const json = (res, status, body) => send(res, status, JSON_TYPE, JSON.stringify(body));
  /** 좌석맵 파일·/assets/* 해시 자산은 immutable, 좌석 화면 HTML만 private, no-store, 나머지는 캐시하지 않는다 */
  const cacheControlFor = ({ kind, key, type }) => {
    if (kind === 'layout') return CACHE_IMMUTABLE;
    if (typeof key === 'string' && key.startsWith('/assets/')) return CACHE_IMMUTABLE;
    if (typeof type === 'string' && type.startsWith('text/html')) return CACHE_HTML;
    return CACHE_NONE;
  };

  /** 전송 한 줄을 남기고 본문을 보낸다. content-length는 실제로 보낸(압축 뒤) 바이트 수다 */
  const deliver = (res, { kind, key, type, encoding, body, rawBytes, vary }) => {
    const headers = { 'content-type': type, 'cache-control': cacheControlFor({ kind, key, type }), 'content-length': body.length };
    if (vary) headers.vary = 'accept-encoding';
    if (encoding !== 'identity') headers['content-encoding'] = encoding;
    transfers.push({ at: now(), kind, key, encoding, bytes: body.length, rawBytes });
    res.writeHead(200, headers);
    res.end(body);
  };
  /** 미리 압축한 세 벌 가운데 요청이 받는 것을 보낸다. 원본을 보낼 때도 vary를 단다(계획 §2.4) */
  const deliverPacked = (req, res, { kind, key, type, p }) => {
    const encoding = pickEncoding(req.headers['accept-encoding']) ?? 'identity';
    deliver(res, { kind, key, type, encoding, body: p[encoding], rawBytes: p.identity.length, vary: true });
  };

  /** /__seats/delta: 구독한 연결에 델타를 count번 every ms 간격으로 보낸다(화면 p99용) */
  function startDeltas(params) {
    const section = int(params.get('section'), 0, SECTIONS - 1);
    const count = int(params.get('count'), 1, 500);
    const every = int(params.get('every'), 1, 1_000);
    let seat = int(params.get('seat'), 0, SEATS_PER_SECTION - 1);
    if (section === null || count === null || every === null || seat === null) return { ok: false, error: 'bad-delta' };
    let frames = 0;
    const timer = setInterval(() => {
      const r = stream.control(new URLSearchParams({ op: 'delta', section: String(section), seat: String(seat), state: '1' }));
      if (r.ok) versions.set(section, Math.max(versions.get(section) ?? 1, r.sectionVersion));
      seat = (seat + 97) % SEATS_PER_SECTION;
      if (++frames >= count) clearInterval(timer);
    }, every);
    timer.unref?.();
    return { ok: true, section, count, every };
  }

  const server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', `http://${req.headers.host ?? `${host}:${port}`}`);
    try {
      if (req.method === 'GET' && u.pathname === '/__seats/log') {
        // preload: 서버가 낸 미리 받기 목록. 낡은 서버에는 이 칸이 없어 랩이 큰 소리로 실패한다
        return json(res, 200, { now: now(), layoutRequests, snapshots, stream: stream.log(), transfers, encoded, compressions, preload });
      }
      if (req.method === 'GET' && u.pathname === '/__seats/reset') {
        stream.control(new URLSearchParams({ op: 'reset' }));
        snapshots = [];
        layoutRequests = 0;
        transfers = [];
        for (const s of versions.keys()) versions.set(s, 1);
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && u.pathname === '/__seats/delta') return json(res, 200, startDeltas(u.searchParams));
      if (req.method === 'GET' && u.pathname === '/__seats/interval') {
        const ms = int(u.searchParams.get('ms'), 0, 65_535);
        if (ms === null) return json(res, 400, { ok: false, error: 'bad-ms' });
        return json(res, 200, stream.control(new URLSearchParams({ op: 'interval', ms: String(ms) })));
      }
      if (req.method === 'GET' && u.pathname === '/__seats/close') {
        const code = int(u.searchParams.get('code'), 1000, 4999);
        if (code === null) return json(res, 400, { ok: false, error: 'bad-code' });
        return json(res, 200, stream.control(new URLSearchParams({ op: 'close', code: String(code) })));
      }

      // 미리 받기 목록(제품 /_q/seat-preload.json의 대역). 목록 자체는 no-cache이고 전송 줄 kind:'list' 하나를 남긴다
      if (req.method === 'GET' && u.pathname === PRELOAD_LIST_URL) {
        transfers.push({ at: now(), kind: 'list', key: PRELOAD_LIST_URL, encoding: 'identity', bytes: preloadBody.length, rawBytes: preloadBody.length });
        res.writeHead(200, { 'content-type': JSON_TYPE, 'cache-control': CACHE_LIST, 'content-length': preloadBody.length });
        return res.end(preloadBody);
      }
      // 미리 받기를 하는 빈 페이지. 스크립트가 없고 전송 줄을 남기지 않는다(제어 응답과 같은 취급)
      if (req.method === 'GET' && u.pathname === WARM_PAGE_URL) return send(res, 200, 'text/html; charset=utf-8', warmBody);

      const layoutMatch = /^\/v1\/events\/[^/]+\/seatmap-layouts\/\d+\.json$/.exec(u.pathname);
      if (req.method === 'GET' && layoutMatch) {
        layoutRequests++;
        return deliverPacked(req, res, { kind: 'layout', key: LAYOUT_KEY, type: JSON_TYPE, p: layout });
      }
      const snapMatch = /^\/v1\/events\/[^/]+\/seatmap-snapshot$/.exec(u.pathname);
      if (req.method === 'GET' && snapMatch) {
        const raw = u.searchParams.get('section');
        const section = raw === null ? null : int(raw, 0, SECTIONS - 1);
        snapshots.push({ at: now(), section, admission: Boolean(req.headers['x-admission-token']) });
        if (raw !== null && section === null) return json(res, 400, { type: 'about:blank', title: 'Bad Section', status: 400 });
        // 스냅샷은 요청마다 새로 만드는 본문이라 미리 압축할 수 없어 원본 그대로 보낸다(계획 §2.2)
        const body = section === null ? fullSnapshot(1, versions) : sectionSnapshot(1, section, versions.get(section) ?? 1);
        return send(res, 200, 'application/octet-stream', Buffer.from(body.buffer, body.byteOffset, body.byteLength));
      }
      if (u.pathname.startsWith('/v1/')) return json(res, 404, { type: 'about:blank', title: 'Not Found', status: 404 });

      // 시험 페이지(빌드한 정적 파일). 폴더를 훑어 만든 지도의 열쇠로만 찾는다(압축 벌도 같은 열쇠로)
      if (req.method === 'GET') {
        const key = keyOfUrl(u.pathname);
        if (!key) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
        const abs = files.get(key);
        const inRoot = abs ? within(dist, relative(dist, abs)) : null;
        if (!inRoot) return send(res, 404, 'text/plain; charset=utf-8', 'not found');
        const type = TYPES[extname(inRoot)] ?? 'application/octet-stream';
        const p = packs.get(key);
        if (p) return deliverPacked(req, res, { kind: 'asset', key, type, p });
        const body = await readFile(inRoot);
        return deliver(res, { kind: 'asset', key, type, encoding: 'identity', body, rawBytes: body.length, vary: false });
      }
      return send(res, 404, 'text/plain; charset=utf-8', 'not found');
    } catch (e) {
      console.error(e);
      return send(res, 500, 'text/plain; charset=utf-8', 'internal error');
    }
  });
  // 좌석 스트림(WebSocket 업그레이드)만 받는다. 다른 업그레이드는 대역이 404로 거절한다
  server.on('upgrade', (req, socket, head) => stream.handleUpgrade(req, socket, head));
  return new Promise((ok, no) => {
    server.once('error', no);
    server.listen(port, host, () => {
      server.off('error', no);
      ok(server);
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '4130' }, host: { type: 'string', default: '127.0.0.1' } } });
  const port = Number(values.port);
  const host = values.host;
  prepare();
  const layoutBody = await readFile(layoutFile(GEN));
  await startSeatsServer({ port, host, dist: DIST, layoutBody });
  console.log(`seats check server http://${host}:${port}/ (5만 석)`);
}
