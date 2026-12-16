// 좌석맵 랩의 미리 받기 단계 시험(F-08-1-preload, F-08-1 T1, LCH-200, 판정 FE-T10).
// 계획: docs/review/plans/F-08-1-preload.md §5·§6·§7. 정본: docs/frontend.md §5.1 '차례와 입장'·§5.2 단계 1·
// §5.9 '낮은 우선순위 미리 받기'·§2.5 캐시 표, docs/devops.md §6.6(대기실 경량 페이지의 /_q/seat-preload.json),
// ADR-0446(공식 조건은 미리 받은 캐시)·ADR-0216(대기실 좌석 자원 미리 받기)·ADR-0063(좌석맵 파일 immutable).
// 불러오기 규칙(계획 §8 머리):
// - 새 모듈 seats/preload.mjs와 새 판정 함수는 이름으로 가져오지 않고 모듈을 동적으로 불러와 typeof를 먼저 본다.
//   구현 전 트리에서도 이 파일이 읽히고, 각 시험이 '함수가 없다'로 실패해야 한다(파일 없음·문법 오류로 죽지 않는다).
// - 서버 모듈도 시험 안에서 동적으로 불러오고, 임시 dist와 작은 좌석맵 본문을 쓴다(실제 5만 석 파일을 만들지 않는다).
// 시험이 정한 약속(계획이 모양을 정하지 않은 것. 바꾸려면 계획 '시험 이의'에 적는다):
// - warmOf(...).list는 목록 전송 줄을 받았는지(boolean), .layout은 마지막 좌석맵 인코딩 문자열이다.
// - preloadSummary(...).list는 목록을 받은 회차 수, .assets는 회차를 더한 {expected, fetched} 수다.
// 늦은 묶음(SEATMAP-preload-2026-12-17, ADR-0475 결정 5): 좌석맵 패키지 청크와 Worker 스크립트도 제품처럼 미리 받는다. 이름은 Vite가
// 첫 화면 JS에 적은 주소에서 찾는다(lateSeatAssets). 제품과 다른 점: 랩 페이지에는 구매 세션·예매 흐름·API 클라이언트·행동 요약이 없고,
// Vite Worker는 파일 하나라 딸린 파일이 없다. 고정 자료의 꼴은 2026-12-17 랩 빌드(Vite 8.3.7)에서 옮겼다.
// 고정 대기·skip·only·retry는 쓰지 않는다. 브라우저 확인 ⑩·⑪은 이 파일이 아니라 계획 §7의 1회 실행이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as judge from './lab-judge.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PRELOAD_FILE = join(HERE, 'preload.mjs');
const SERVER_FILE = join(HERE, 'server.mjs');
const LAB_SPEC_FILE = join(HERE, 'lab.spec.mjs');
const PAGE_FILE = join(HERE, 'page', 'main.ts');

/** 정본 값: docs/frontend.md §2.5 캐시 표(해시 자산·좌석맵 `public, max-age=31536000, immutable`, 좌석 화면 `private, no-store`) */
const IMMUTABLE = 'public, max-age=31536000, immutable';
const PRIVATE_NO_STORE = 'private, no-store';
/** 정본 값: docs/devops.md §6.6(대기실 경량 페이지의 /_q/seat-preload.json은 `Cache-Control: no-cache`) */
const LIST_CACHE = 'no-cache';

const LIST_PATH = '/_q/seat-preload.json';
const WARM_PATH = '/__seats/warm';
const LAYOUT_PATH = '/v1/events/evt-50k/seatmap-layouts/1.json';
const SNAPSHOT_PATH = '/v1/events/evt-50k/seatmap-snapshot';
/** 첫 화면 태그에 있는 자산 */
const FIRST = ['/assets/index-x.css', '/assets/index-x.js'];
/** 첫 그림까지 기다리는 늦은 파일: 좌석맵 패키지 청크와 Worker 스크립트 */
const LATE = ['/assets/src-z.js', '/assets/worker-y.js'];
/** 대기 중에 미리 받는 자산 전부 */
const WARMED = [...FIRST, ...LATE];

/** 새 모듈(preload.mjs). 구현 전 트리에는 없어서 null이다(각 시험이 '함수가 없다'로 실패한다) */
async function loadPreload() {
  try {
    return await import(pathToFileURL(PRELOAD_FILE).href);
  } catch (e) {
    if (e?.code === 'ERR_MODULE_NOT_FOUND' && String(e.message).includes('preload.mjs')) return null;
    throw e;
  }
}

let serverModule;
/** 서버 모듈(한 번만). 불러오기만으로 준비(빌드)·귀 열기를 하지 않는 것은 F081-16 ④가 본다 */
async function loadServer() {
  serverModule ??= await import(pathToFileURL(SERVER_FILE).href);
  assert.equal(typeof serverModule.startSeatsServer, 'function', 'seats/server.mjs의 startSeatsServer가 함수가 아니다');
  return serverModule;
}

// ---------------------------------------------------------------------------------------------
// F081P ①: 미리 받기 목록의 선택 규칙(순수 함수 seats/preload.mjs)

test('F081P ① 미리 받기 목록은 빌드한 index.html의 첫 화면 JS·CSS만 담고 바깥 주소·상위 경로·다른 형식은 버린다', async () => {
  const preload = await loadPreload();
  assert.equal(preload?.PRELOAD_LIST_URL, LIST_PATH, 'seats/preload.mjs에 PRELOAD_LIST_URL이 없다(제품과 같은 /_q/seat-preload.json)');
  assert.equal(preload?.WARM_PAGE_URL, WARM_PATH, 'seats/preload.mjs에 WARM_PAGE_URL이 없다(랩 서버의 빈 페이지 /__seats/warm)');
  assert.equal(typeof preload?.seatPreloadAssets, 'function', 'seats/preload.mjs에 seatPreloadAssets가 없다');

  const html = [
    '<!doctype html><html lang="ko"><head>',
    '<link rel="stylesheet" href="/assets/first.css">',
    '<link rel="modulepreload" href="/assets/vendor.js">',
    '<link rel="modulepreload" href="/assets/first.css">',
    '<link rel="stylesheet" href="https://cdn.example/remote.css">',
    '<link rel="stylesheet" href="//cdn.example/proto.css">',
    '<link rel="stylesheet" href="/assets/../escape.css">',
    '<link rel="stylesheet" href="/assets/data.json">',
    '<link rel="icon" href="/assets/icon.png">',
    '<link rel="preload" as="font" href="/assets/font.woff2">',
    '<script type="module" src="/assets/first.js"></script>',
    '<script type="module" src="/assets/first.js"></script>',
    '<script>window.__inline = 1;</script>',
    '</head><body></body></html>',
  ].join('\n');
  assert.deepEqual(
    preload.seatPreloadAssets(html),
    ['/assets/first.css', '/assets/vendor.js', '/assets/first.js'],
    '문서 차례대로 첫 화면 JS·CSS만, 중복은 한 번, 바깥 주소·상위 경로·다른 형식은 버린다',
  );

  // 첫 화면 스크립트가 하나도 없으면 빈 목록으로 조용히 빈 캐시를 재지 않는다(계획 §5.2)
  assert.throws(() => preload.seatPreloadAssets('<link rel="stylesheet" href="/assets/only.css">'), /스크립트/, 'CSS만 있는 index.html');
  assert.throws(() => preload.seatPreloadAssets('<!doctype html><html><head></head><body></body></html>'), /스크립트/, '첫 화면 스크립트가 없는 index.html');
  assert.throws(
    () => preload.seatPreloadAssets('<script src="https://cdn.example/app.js"></script><script src="//cdn.example/app2.js"></script>'),
    /스크립트/,
    '바깥 주소 스크립트만 있는 index.html',
  );

  // 이 함수는 태그만 본다. 태그에 없는 좌석맵 패키지 청크·Worker는 lateSeatAssets가 찾는다(F081P ⑫)
  assert.deepEqual(
    preload.seatPreloadAssets('<script type="module" src="/assets/index-c.js"></script><link rel="stylesheet" href="/assets/index-c.css">'),
    ['/assets/index-c.js', '/assets/index-c.css'],
    '태그에 없는 worker·좌석맵 청크를 이름으로 더하지 않는다',
  );
});

// ---------------------------------------------------------------------------------------------
// F081P ⑫: 첫 그림까지 기다리는 늦은 파일(순수 함수 seats/preload.mjs lateSeatAssets, ADR-0475 결정 5)

/**
 * 빌드한 랩의 첫 화면 JS에서 늦은 파일을 적는 자리만 옮긴 것. 묶음은 상대 주소, Worker는 뿌리부터 쓴 주소다.
 * q는 따옴표, [a, b]는 줄인 변수다(빌드마다 바뀔 수 있다). other는 좌석맵이 아닌 늦은 묶음이다
 */
const entryJs = ({ q = '`', v: [a, b] = ['a', 'e'], chunk = './src-z.js', worker = '/assets/worker-y.js', other = null } = {}) =>
  [
    other ? `let o=()=>import(${q}${other}${q});` : '',
    chunk ? `let{createSeatMap:${a}}=await i(async()=>{let{createSeatMap:${b}}=await import(${q}${chunk}${q});return{createSeatMap:${b}}},[]);` : `let{createSeatMap:${a}}=h;`,
    `let m=${a}({canvas:l,theme:${q}light${q},createWorker:()=>${worker ? `new Worker(new URL(${q}${worker}${q},${q}${q}+import.meta.url),{type:${q}module${q}})` : 'null'}});`,
  ].join('');
const CHUNK_JS = 'function Pl(e){return{mode:`worker`,send:e=>void 0}}export{Pl as createSeatMap};\n';

test('F081P ⑫ FE-T10 첫 화면 JS에 적힌 좌석맵 패키지 청크와 Worker 스크립트를 늦은 파일로 찾고, 하나라도 못 찾으면 던진다', async () => {
  const preload = await loadPreload();
  assert.equal(typeof preload?.lateSeatAssets, 'function', 'seats/preload.mjs에 lateSeatAssets가 없다');
  const late = (entry, files = {}) => {
    const all = { '/assets/vendor.js': 'export const v=1;', '/assets/index-x.js': entry, '/assets/src-z.js': CHUNK_JS, '/assets/worker-y.js': 'self.onmessage=()=>{};', ...files };
    return preload.lateSeatAssets({
      entryFiles: ['/assets/vendor.js', '/assets/index-x.js'],
      read: (path) => {
        assert.ok(Object.hasOwn(all, path), `빌드에 없는 파일을 읽는다: ${path}`);
        return all[path];
      },
    });
  };

  assert.deepEqual(late(entryJs()).sort(), LATE);
  // 줄인 변수·따옴표·파일 이름이 바뀌어도 찾는다
  assert.deepEqual(
    late(entryJs({ q: '"', v: ['t', 'n'], chunk: './client-B2_c-9.js', worker: '/assets/seatmap.worker-Q1-w_2.js' }), { '/assets/client-B2_c-9.js': 'let q=1;export{q as layoutOf,x as createSeatMap};\n' }).sort(),
    ['/assets/client-B2_c-9.js', '/assets/seatmap.worker-Q1-w_2.js'],
  );
  // 좌석맵 패키지가 아닌 늦은 묶음은 담지 않는다(제품과 같은 규칙: 첫 그림이 기다리는 것만)
  assert.deepEqual(late(entryJs({ other: './report-k.js' }), { '/assets/report-k.js': 'export{r as openReport};\n' }).sort(), LATE);

  // 못 찾으면 조용히 빠진 목록을 내지 않고 던진다
  assert.throws(() => late(entryJs({ chunk: null })), /createSeatMap/, '첫 화면 JS에 좌석맵 패키지를 늦게 부르는 자리가 없다');
  assert.throws(() => late(entryJs(), { '/assets/src-z.js': 'export{Pl as drawSeats};\n' }), /createSeatMap/, '늦은 묶음이 createSeatMap을 내보내지 않는다');
  assert.throws(() => late(entryJs({ worker: null })), /Worker/, '첫 화면 JS에 Worker가 없다');
});

// ---------------------------------------------------------------------------------------------
// F081P ②: 랩 서버의 캐시 헤더·목록·빈 페이지(seats/server.mjs)

/** 압축이 잘 되는 작은 좌석맵 본문(실제 5만 석 파일 대신) */
const LAYOUT_BODY = Buffer.from(
  JSON.stringify({
    eventId: 'evt-50k',
    version: 1,
    sections: Array.from({ length: 6 }, (_, s) => ({ id: `S${s}`, seats: Array.from({ length: 80 }, (_, i) => ({ r: Math.floor(i / 10), c: i % 10, x: i * 3, y: s * 40 })) })),
  }),
);

/** 첫 화면 자산 태그가 있는 index.html(목록은 문서 차례대로 CSS → JS) */
const INDEX_HTML = [
  '<!doctype html><html lang="ko"><head>',
  '<meta charset="utf-8"><title>좌석</title>',
  '<link rel="stylesheet" href="/assets/index-x.css">',
  '</head><body>',
  '<div id="map"></div>',
  '<script type="module" src="/assets/index-x.js"></script>',
  '</body></html>',
].join('\n');

/** 임시 dist: index.html·해시 자산 넷(첫 화면 js·css, 좌석맵 패키지 청크, Worker)·그림 하나. entry는 첫 화면 JS가 늦은 파일을 적는 자리다 */
function makeDist(html = INDEX_HTML, entry = entryJs()) {
  const dist = mkdtempSync(join(tmpdir(), 'seats-preload-'));
  mkdirSync(join(dist, 'assets'), { recursive: true });
  const files = {
    '/index.html': Buffer.from(html),
    '/assets/index-x.js': Buffer.from(`${entry}\nexport const main = () => {\n${'  console.log("좌석 화면 시작", 1, 2, 3);\n'.repeat(80)}};\n`),
    '/assets/index-x.css': Buffer.from(`.seat {\n${'  display: inline-block;\n'.repeat(80)}}\n`),
    '/assets/src-z.js': Buffer.from(`${'const seat = { width: 12, height: 12 };\n'.repeat(80)}${CHUNK_JS}`),
    '/assets/worker-y.js': Buffer.from(`self.onmessage = () => {\n${'  self.postMessage({ type: "ready" });\n'.repeat(80)}};\n`),
    '/icon.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 64 }, (_, i) => i % 7)]),
  };
  for (const [key, body] of Object.entries(files)) writeFileSync(join(dist, ...key.slice(1).split('/')), body);
  return { dist, files };
}

/** 서버를 띄워 fn을 돌리고, 실패해도 서버·임시 폴더를 남기지 않는다 */
async function withServer(fn, html) {
  const { startSeatsServer } = await loadServer();
  const { dist, files } = makeDist(html);
  let server;
  try {
    server = await startSeatsServer({ port: 0, host: '127.0.0.1', dist, layoutBody: LAYOUT_BODY });
    const { port } = server.address();
    assert.ok(Number.isInteger(port) && port > 0, 'port: 0이면 빈 포트에 귀를 연다');
    return await fn({ port, files });
  } finally {
    if (server) await new Promise((ok) => (server.closeAllConnections(), server.close(ok)));
    rmSync(dist, { recursive: true, force: true });
  }
}

/** 날 바이트와 머리글을 본다(압축을 풀지 않는다) */
const raw = (port, path, enc) =>
  new Promise((ok, no) => {
    const req = request({ host: '127.0.0.1', port, path, headers: enc ? { 'accept-encoding': enc } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', no);
    req.end();
  });
const log = async (port) => JSON.parse((await raw(port, '/__seats/log')).body.toString('utf8'));

/** 서버를 부르는 시험의 시간 한도(정적 확인 없이 불러온 모듈이 포트를 잡거나 준비를 하면 멈추지 않고 실패하게) */
const SERVER_TEST = { timeout: 30_000 };

test('F081P ② 랩 서버는 목록을 no-cache로, 좌석맵·해시 자산을 immutable로 주고 HTML·스냅샷·제어는 캐시하지 않는다', SERVER_TEST, async () => {
  await withServer(async ({ port, files }) => {
    // 좌석맵 파일과 /assets/* 해시 자산은 제품과 같은 immutable(ADR-0063·docs/frontend.md §2.5)
    for (const [path, body, type] of [
      [LAYOUT_PATH, LAYOUT_BODY, 'application/json; charset=utf-8'],
      ['/assets/index-x.js', files['/assets/index-x.js'], 'text/javascript; charset=utf-8'],
      ['/assets/index-x.css', files['/assets/index-x.css'], 'text/css; charset=utf-8'],
      ['/assets/worker-y.js', files['/assets/worker-y.js'], 'text/javascript; charset=utf-8'],
    ]) {
      const r = await raw(port, path, 'br');
      assert.equal(r.status, 200, path);
      assert.equal(r.headers['content-type'], type, `${path}: 형식은 원래 파일의 것`);
      assert.equal(r.headers['cache-control'], IMMUTABLE, `${path}: docs/frontend.md §2.5의 immutable 값`);
    }

    // 좌석 화면 HTML만 private, no-store(요청마다 셸)
    const html = await raw(port, '/index.html');
    assert.equal(html.status, 200);
    assert.equal(html.headers['cache-control'], PRIVATE_NO_STORE, '/index.html: private, no-store');

    // 목록: no-cache, v1, 첫 화면 JS·CSS 뒤에 늦은 파일(좌석맵 패키지 청크·Worker). 늦은 파일끼리의 차례는 정하지 않는다
    const list = await raw(port, LIST_PATH);
    assert.equal(list.status, 200, `${LIST_PATH}가 없다(낡은 서버인가)`);
    assert.equal(list.headers['cache-control'], LIST_CACHE, `${LIST_PATH}: docs/devops.md §6.6의 no-cache`);
    const { v, assets } = JSON.parse(list.body.toString('utf8'));
    assert.equal(v, 1);
    assert.deepEqual(assets.slice(0, FIRST.length), FIRST, `${LIST_PATH}: 첫 화면 JS·CSS가 먼저다`);
    assert.deepEqual(assets.slice(FIRST.length).sort(), LATE, `${LIST_PATH}: 좌석맵 패키지 청크와 Worker를 한 번씩 담는다(ADR-0475)`);

    // 빈 페이지: 같은 출처의 작은 HTML, 스크립트 없음, 캐시하지 않음
    const warm = await raw(port, WARM_PATH);
    assert.equal(warm.status, 200, `${WARM_PATH}가 없다`);
    assert.equal(warm.headers['cache-control'], 'no-store', `${WARM_PATH}: 캐시하지 않는다`);
    assert.match(warm.body.toString('utf8'), /<!doctype html|<html/i, `${WARM_PATH}: 작은 HTML`);
    assert.doesNotMatch(warm.body.toString('utf8'), /<script\b/i, `${WARM_PATH}: 스크립트가 없다`);

    // 스냅샷·기록·404도 캐시하지 않는다
    assert.equal((await raw(port, SNAPSHOT_PATH)).headers['cache-control'], 'no-store', '스냅샷');
    const logRes = await raw(port, '/__seats/log');
    assert.equal(logRes.headers['cache-control'], 'no-store', '/__seats/log');
    assert.equal((await raw(port, '/v1/none')).headers['cache-control'], 'no-store', '404');

    // /__seats/log의 preload는 서버가 낸 목록과 같다(낡은 서버는 이 칸이 없어 랩이 큰 소리로 실패한다)
    const state = await log(port);
    assert.deepEqual(state.preload, assets, '/__seats/log의 preload가 서버 목록과 다르다');
    const listLines = state.transfers.filter((t) => t.kind === 'list');
    assert.equal(listLines.length, 1, `목록 응답은 전송 줄 kind:'list' 하나다(받은 줄: ${JSON.stringify(state.transfers)})`);
    assert.equal(state.transfers.filter((t) => String(t.key ?? '').includes('warm')).length, 0, `${WARM_PATH}는 전송 줄을 남기지 않는다`);
  });

  // index.html에 첫 화면 스크립트가 없으면 서버가 뜨지 않는다(빈 목록으로 조용히 빈 캐시를 재지 않는다)
  const noScript = await startError(makeDist('<!doctype html><html><head><link rel="stylesheet" href="/assets/index-x.css"></head><body></body></html>'));
  assert.ok(noScript, '첫 화면 스크립트가 없는 index.html로 서버가 떴다(빈 목록을 조용히 재면 안 된다)');
  assert.match(noScript.message, /스크립트/);
});

/** 뜨지 않아야 하는 dist로 서버를 띄워 본다. 던진 오류, 떠 버렸으면 null. 서버·임시 폴더를 남기지 않는다 */
async function startError({ dist }) {
  const { startSeatsServer } = await loadServer();
  let badServer = null;
  let badError = null;
  try {
    badServer = await startSeatsServer({ port: 0, host: '127.0.0.1', dist, layoutBody: LAYOUT_BODY });
  } catch (e) {
    badError = e;
  } finally {
    if (badServer) await new Promise((ok) => (badServer.closeAllConnections(), badServer.close(ok)));
    rmSync(dist, { recursive: true, force: true });
  }
  return badError;
}

// ---------------------------------------------------------------------------------------------
// F081P ⑬: 늦은 파일의 재전송(seats/server.mjs 목록 → seats/lab-judge.mjs refetchOf·invalidReason)

test('F081P ⑬ FE-T10 랩 서버가 낸 목록의 늦은 파일을 잰 구간에 다시 받으면 무효이고, 늦은 파일을 못 찾은 빌드로는 서버가 뜨지 않는다', SERVER_TEST, async () => {
  for (const key of LATE) {
    await withServer(async ({ port }) => {
      // 미리 받기 창: 목록·좌석맵·목록의 자산
      const { assets } = JSON.parse((await raw(port, LIST_PATH)).body.toString('utf8'));
      await raw(port, LAYOUT_PATH, 'br');
      for (const path of assets) assert.equal((await raw(port, path, 'br')).status, 200, path);
      const warmLog = await log(port);
      const warm = judge.warmOf(warmLog.transfers, warmLog.preload, { network: true, listOk: true });
      assert.equal(warm.complete, true, warm.reason);
      // 잰 구간: 늦은 파일 하나를 캐시에서 쓰지 못하고 망에서 다시 받았다
      await raw(port, key, 'br');
      const measured = (await log(port)).transfers.slice(warmLog.transfers.length);
      const refetchedWarm = judge.refetchOf(measured, warmLog.preload);
      assert.deepEqual(refetchedWarm, [key]);
      assert.match(judge.invalidReason(warmRun({ warm, refetchedWarm })) ?? '', /데운 자산을 망에서 다시 받았다/);
    });
  }

  for (const [entry, message] of [[entryJs({ chunk: null }), /createSeatMap/], [entryJs({ worker: null }), /Worker/]]) {
    const error = await startError(makeDist(INDEX_HTML, entry));
    assert.ok(error, `늦은 파일(${message.source})을 찾지 못한 빌드로 서버가 떴다`);
    assert.match(error.message, message);
  }
});

// ---------------------------------------------------------------------------------------------
// F081P ③: 미리 받기 기록의 완전성(seats/lab-judge.mjs warmOf)

const listEntry = { at: 1, kind: 'list', key: LIST_PATH, encoding: 'identity', bytes: 24, rawBytes: 24 };
const layoutEntry = (encoding) => ({ at: 2, kind: 'layout', key: 'layout', encoding, bytes: 120, rawBytes: 1_000 });
const assetEntry = (key, encoding = 'br') => ({ at: 3, kind: 'asset', key, encoding, bytes: 60, rawBytes: 220 });
const WARM_ASSETS = [...WARMED];

test('F081P ③ 회차의 미리 받기 기록은 목록·좌석맵·자산을 모두 세고 모자라면 무효다', () => {
  assert.equal(typeof judge.warmOf, 'function', 'seats/lab-judge.mjs에 warmOf가 없다');

  // 목록 + 좌석맵 br + 자산 넷 → 완전. 깨진 줄·모르는 kind는 버린다
  const complete = judge.warmOf([listEntry, layoutEntry('br'), ...WARM_ASSETS.map((a) => assetEntry(a)), null, { at: 9, kind: 'video' }], WARM_ASSETS, {
    network: true,
    listOk: true,
  });
  assert.equal(complete.complete, true, `완전한 기록인데 무효다: ${complete.reason}`);
  assert.ok(complete.reason == null, `완전하면 까닭이 없다(받은 값 ${complete.reason})`);
  assert.equal(complete.list, true, '목록을 받았다');
  assert.equal(complete.layout, 'br', '좌석맵 인코딩');
  assert.deepEqual(complete.assets.expected, WARM_ASSETS);
  assert.deepEqual(complete.assets.fetched, WARM_ASSETS);
  assert.deepEqual(complete.assets.missing, []);

  // 목록이 없으면 무효
  const noList = judge.warmOf([layoutEntry('br'), ...WARM_ASSETS.map((a) => assetEntry(a))], WARM_ASSETS, { network: true, listOk: true });
  assert.equal(noList.complete, false);
  assert.equal(noList.list, false);
  assert.match(noList.reason ?? '', /목록/);

  // 좌석맵 파일이 없으면 무효
  const noLayout = judge.warmOf([listEntry, ...WARM_ASSETS.map((a) => assetEntry(a))], WARM_ASSETS, { network: true, listOk: true });
  assert.equal(noLayout.complete, false);
  assert.equal(noLayout.layout, null);
  assert.match(noLayout.reason ?? '', /좌석맵/);

  // 자산이 빠지면(첫 화면 JS와 Worker) 무효이고, 빠진 열쇠를 남긴다
  const missing = judge.warmOf([listEntry, layoutEntry('br'), assetEntry('/assets/index-x.css'), assetEntry('/assets/src-z.js')], WARM_ASSETS, { network: true, listOk: true });
  assert.equal(missing.complete, false);
  assert.deepEqual(missing.assets.fetched, ['/assets/index-x.css', '/assets/src-z.js']);
  assert.deepEqual(missing.assets.missing, ['/assets/index-x.js', '/assets/worker-y.js']);
  assert.match(missing.reason ?? '', /자산/);

  // 브라우저가 받은 목록이 서버 목록과 다르면 무효
  const badList = judge.warmOf([listEntry, layoutEntry('br'), ...WARM_ASSETS.map((a) => assetEntry(a))], WARM_ASSETS, { network: true, listOk: false });
  assert.equal(badList.complete, false);
  assert.match(badList.reason ?? '', /목록/);

  // 망 흉내 회차에서 좌석맵이 압축 없이 오면 무효(운영은 CDN이 br·gzip으로 보낸다)
  const identity = judge.warmOf([listEntry, layoutEntry('identity'), ...WARM_ASSETS.map((a) => assetEntry(a))], WARM_ASSETS, { network: true, listOk: true });
  assert.equal(identity.complete, false);
  assert.equal(identity.layout, 'identity');
  assert.match(identity.reason ?? '', /압축 없이/);
  // 망 흉내를 끄면 identity도 완전하다
  const noNetwork = judge.warmOf([listEntry, layoutEntry('identity'), ...WARM_ASSETS.map((a) => assetEntry(a))], WARM_ASSETS, { network: false, listOk: true });
  assert.equal(noNetwork.complete, true, `망 흉내를 끈 회차: ${noNetwork.reason}`);

  // 모르는 인코딩·빈 기록은 통과로 세지 않는다
  assert.equal(judge.warmOf([listEntry, layoutEntry('zstd'), ...WARM_ASSETS.map((a) => assetEntry(a))], WARM_ASSETS, { network: true, listOk: true }).complete, false);
  assert.equal(judge.warmOf([], WARM_ASSETS, { network: true, listOk: true }).complete, false);
  assert.equal(judge.warmOf(null, WARM_ASSETS, { network: true, listOk: true }).complete, false);
});

// ---------------------------------------------------------------------------------------------
// F081P ④: 잰 구간의 재전송(seats/lab-judge.mjs refetchOf·invalidReason)

const EMPTY_ASSETS = { count: 0, bytes: 0, rawBytes: 0, encodings: { br: 0, gzip: 0, identity: 0 } };
const run = (o = {}) => ({
  mode: 'worker',
  expectedMode: 'worker',
  seats: 50_000,
  sectionCount: 25,
  firstPaintMs: 600,
  longTasks: [],
  loafCount: 0,
  messageP95Ms: 0.3,
  heapMB: 2.1,
  clicks: { asked: 10, hits: 10 },
  vitals: { status: 'ready', inpMs: 80, lcpMs: 700, cls: 0 },
  ...o,
});
/** 미리 받기를 마친 유효한 warm 회차(잰 구간에 좌석맵 파일이 없다) */
const warmRun = (o = {}) => {
  const warm = { complete: true, list: true, layout: 'br', assets: { expected: WARM_ASSETS, fetched: WARM_ASSETS, missing: [] } };
  return run({ cache: 'warm', network: true, warm, transfer: { layout: null, assets: EMPTY_ASSETS }, refetchedWarm: [], ...o });
};

test('F081P ④ 데운 좌석맵·자산(Worker·좌석맵 패키지 청크 포함)을 잰 구간에서 다시 받으면 무효이고 데우지 않은 파일은 받아도 된다', () => {
  assert.equal(typeof judge.refetchOf, 'function', 'seats/lab-judge.mjs에 refetchOf가 없다');

  // 잰 구간의 자산 줄 가운데 데운 열쇠만 낸다. Worker·좌석맵 패키지 청크도 데운다(ADR-0475). 데우지 않은 파일은 무시한다
  const measured = [
    { at: 10, kind: 'asset', key: '/assets/index-x.js', encoding: 'br', bytes: 60, rawBytes: 220 },
    { at: 11, kind: 'asset', key: '/assets/worker-y.js', encoding: 'br', bytes: 60, rawBytes: 220 },
    { at: 12, kind: 'asset', key: '/assets/report-k.js', encoding: 'br', bytes: 60, rawBytes: 220 },
    { at: 13, kind: 'asset', key: '/assets/index-x.js', encoding: 'br', bytes: 60, rawBytes: 220 },
    { at: 14, kind: 'layout', key: 'layout', encoding: 'br', bytes: 120, rawBytes: 1_000 },
    null,
  ];
  assert.deepEqual(judge.refetchOf(measured, WARM_ASSETS), ['/assets/index-x.js', '/assets/worker-y.js'], '데운 자산만, 같은 열쇠는 한 번');
  assert.deepEqual(judge.refetchOf(measured, []), []);
  assert.deepEqual(judge.refetchOf(null, WARM_ASSETS), []);
  assert.deepEqual(judge.refetchOf([{ at: 1, kind: 'asset', key: '/assets/report-k.js', encoding: 'br', bytes: 1, rawBytes: 2 }], WARM_ASSETS), []);

  // 유효한 warm 회차는 잰 구간에 좌석맵 파일이 없다
  assert.equal(judge.invalidReason(warmRun()), null, 'warm 회차의 정상 기록이 무효로 나온다');
  assert.equal(judge.invalidReason(warmRun({ network: false, transfer: undefined })), null, '망 흉내를 끈 warm 회차도 캐시 기록만 맞으면 유효하다');

  // 데운 좌석맵 파일을 잰 구간에서 다시 받으면 무효
  const layoutAgain = judge.invalidReason(warmRun({ transfer: { layout: { encoding: 'br', bytes: 120, rawBytes: 1_000 }, assets: EMPTY_ASSETS } }));
  assert.match(layoutAgain ?? '', /데운 좌석맵 파일을 망에서 다시 받았다/);
  // 데운 자산을 다시 받으면 무효
  const assetAgain = judge.invalidReason(warmRun({ refetchedWarm: ['/assets/index-x.js'] }));
  assert.match(assetAgain ?? '', /데운 자산을 망에서 다시 받았다/);
  // Worker·좌석맵 패키지 청크 하나만 다시 받아도 무효다
  for (const key of LATE) assert.match(judge.invalidReason(warmRun({ refetchedWarm: judge.refetchOf([assetEntry(key)], WARM_ASSETS) })) ?? '', new RegExp(`데운 자산을 망에서 다시 받았다: ${key}`));

  // 기존 규칙이 먼저다
  assert.match(judge.invalidReason(warmRun({ seats: 49_999, refetchedWarm: ['/assets/index-x.js'] })) ?? '', /좌석 수/);

  // cache가 없거나 cold면 지금과 같은 결과다(옛 기록 호환)
  const brTransfer = { layout: { encoding: 'br', bytes: 120, rawBytes: 1_000 }, assets: EMPTY_ASSETS };
  const identityTransfer = { layout: { encoding: 'identity', bytes: 1_000, rawBytes: 1_000 }, assets: EMPTY_ASSETS };
  assert.equal(judge.invalidReason(run({ network: true, transfer: brTransfer })), null);
  assert.equal(judge.invalidReason(run({ cache: 'cold', network: true, transfer: brTransfer })), null);
  assert.match(judge.invalidReason(run({ cache: 'cold', network: true, transfer: identityTransfer })) ?? '', /압축 없이/);
  assert.match(judge.invalidReason(run({ cache: 'cold', network: true })) ?? '', /전송 기록이 없다/);
});

// ---------------------------------------------------------------------------------------------
// F081P ⑤: 모르는 캐시 조건·미리 받기 기록 없는 warm 회차(seats/lab-judge.mjs invalidReason)

test('F081P ⑤ 캐시 조건을 모르거나 미리 받기 기록이 없는 warm 회차는 통과로 세지 않는다', () => {
  assert.match(judge.invalidReason(run({ cache: 'lukewarm' })) ?? '', /캐시/);
  assert.match(judge.invalidReason(run({ cache: 'warm' })) ?? '', /미리 받기/);
  assert.match(judge.invalidReason(warmRun({ warm: undefined })) ?? '', /미리 받기/);
  assert.match(judge.invalidReason(warmRun({ warm: { complete: false, reason: '목록을 받지 않았다' } })) ?? '', /미리 받기/);
  assert.match(judge.invalidReason(warmRun({ warm: { complete: false, reason: '좌석맵 파일을 받지 않았다' } })) ?? '', /미리 받기/);

  // cold·옛 기록(캐시 칸 없음)은 기존 규칙만 본다
  assert.equal(judge.invalidReason(run({ cache: 'cold' })), null);
  assert.equal(judge.invalidReason(run()), null);

  // 0건·null을 통과로 세지 않는다
  assert.equal(judge.invalidReason(null), '회차 기록이 없다');
  assert.equal(judge.judgeMode([], { mode: 'worker', reps: 1 }).verdict.status, 'unknown');
});

// ---------------------------------------------------------------------------------------------
// F081P ⑥: 보고 요약의 캐시 조건·미리 받기 결과(seats/lab-judge.mjs preloadSummary·summarizeMode)

test('F081P ⑥ 보고 요약은 캐시 조건·미리 받기 결과·공식 여부를 남긴다', () => {
  assert.equal(typeof judge.preloadSummary, 'function', 'seats/lab-judge.mjs에 preloadSummary가 없다');

  // 망 흉내를 켠 warm 회차 둘: 공식 조건이다. 좌석맵 인코딩·목록 수·자산 수를 모은다
  const warm = judge.preloadSummary([warmRun(), warmRun()]);
  assert.deepEqual(warm, {
    cache: 'warm',
    official: true,
    layout: { br: 2, gzip: 0, identity: 0, none: 0 },
    list: 2,
    assets: { expected: 8, fetched: 8 },
  });
  // gzip으로 미리 받은 회차도 인코딩별로 센다
  const gzip = judge.preloadSummary([warmRun({ warm: { ...warmRun().warm, layout: 'gzip' } })]);
  assert.deepEqual(gzip.layout, { br: 0, gzip: 1, identity: 0, none: 0 });
  // warm이라도 망 흉내를 끈 회차가 섞이면 공식이 아니다
  assert.equal(judge.preloadSummary([warmRun(), warmRun({ network: false })]).official, false);

  // cold 회차는 참고값이다(공식 아님)
  const cold = judge.preloadSummary([run({ cache: 'cold' }), run({ cache: 'cold' })]);
  assert.deepEqual(cold, {
    cache: 'cold',
    official: false,
    layout: { br: 0, gzip: 0, identity: 0, none: 2 },
    list: 0,
    assets: { expected: 0, fetched: 0 },
  });
  // 옛 기록(캐시 칸 없음)은 cold로 본다
  assert.equal(judge.preloadSummary([run(), run()]).cache, 'cold');

  // 섞인 조건·모르는 조건은 조용히 한쪽으로 세지 않고 던진다
  assert.throws(() => judge.preloadSummary([warmRun(), run({ cache: 'cold' })]), /섞/);
  assert.throws(() => judge.preloadSummary([run({ cache: 'lukewarm' })]), /캐시/);

  // summarizeMode가 모드 요약에 cache·official을 싣는다
  const warm20 = Array.from({ length: 20 }, () => warmRun());
  const warmSummary = judge.summarizeMode(warm20, { mode: 'worker', reps: 20 });
  assert.equal(warmSummary.cache, 'warm');
  assert.equal(warmSummary.official, true);
  const cold20 = Array.from({ length: 20 }, () => run({ cache: 'cold' }));
  const coldSummary = judge.summarizeMode(cold20, { mode: 'worker', reps: 20 });
  assert.equal(coldSummary.cache, 'cold');
  assert.equal(coldSummary.official, false);
  const oldSummary = judge.summarizeMode(Array.from({ length: 20 }, () => run()), { mode: 'worker', reps: 20 });
  assert.equal(oldSummary.cache, 'cold', '옛 기록(캐시 칸 없음)은 cold다');
  assert.equal(oldSummary.official, false);
  assert.throws(() => judge.summarizeMode([warmRun(), run()], { mode: 'worker', reps: 2 }), /섞/);

  // 정적 확인: 랩이 회차 기록에 cache·warm·refetchedWarm을 넣고, 파일과 보고서에 캐시 조건·미리 받기를 쓴다
  const spec = readFileSync(LAB_SPEC_FILE, 'utf8');
  const specLines = spec.split(/\r?\n/);
  const oneAt = specLines.findIndex((l) => /^async function one\(/.test(l));
  assert.ok(oneAt >= 0, 'lab.spec.mjs에 회차 함수 one()이 없다');
  const oneEnd = specLines.findIndex((l, k) => k > oneAt && /^\}/.test(l));
  assert.ok(oneEnd > oneAt, 'one() 본문의 끝을 못 찾았다');
  const oneBody = specLines.slice(oneAt, oneEnd + 1).join('\n');
  const pushes = spec.match(/\bruns\.push\([\s\S]*?\);/g) ?? [];
  const runRecord = [oneBody, ...pushes].join('\n');
  for (const [field, re] of [
    ['cache', /[{,]\s*cache\s*[,:}]|\.cache\s*=/],
    ['warm', /[{,]\s*warm\s*[,:}]|\.warm\s*=/],
    ['refetchedWarm', /[{,]\s*refetchedWarm\s*[,:}]|\.refetchedWarm\s*=/],
  ]) {
    assert.match(runRecord, re, `회차 기록(one()·runs.push)에 ${field} 칸이 없다`);
  }
  for (const fn of ['warmOf', 'refetchOf', 'preloadSummary']) assert.match(spec, new RegExp(`\\b${fn}\\s*\\(`), `lab.spec.mjs가 ${fn}를 부르지 않는다`);

  const workerWriteAt = spec.search(/writeFileSync\(new URL\(`\$\{name\}\.json`/);
  assert.ok(workerWriteAt >= 0, 'lab.spec.mjs의 ${name}.json 쓰기를 못 찾았다');
  const workerFile = spec.slice(workerWriteAt, workerWriteAt + 600);
  for (const field of ['cache', 'official']) assert.match(workerFile, new RegExp(`[{,]\\s*${field}\\s*[,:}]`), `결과 파일(worker.json·canvas.json)에 ${field} 칸이 없다`);

  const reportAt = spec.indexOf("test('F081-12");
  assert.ok(reportAt >= 0, 'F081-12 보고서 시험이 없다');
  const report = spec.slice(reportAt);
  const summaryAt = report.indexOf('summary.json');
  assert.ok(summaryAt >= 0, 'F081-12가 summary.json을 쓰지 않는다');
  const summaryFile = report.slice(summaryAt, summaryAt + 800);
  for (const field of ['cache', 'official', 'preload']) assert.match(summaryFile, new RegExp(`[{,]\\s*${field}\\s*[,:}]`), `summary.json에 ${field} 칸이 없다`);
  assert.match(report, /캐시 조건/, "report.md에 '캐시 조건' 줄이 없다");
  assert.match(report, /미리 받기/, "report.md에 '미리 받기' 줄이 없다");
});

// ---------------------------------------------------------------------------------------------
// F081P ⑦: 미리 받기 창의 위치와 요청 옵션(seats/lab.spec.mjs 정적 확인, 계획 §5.1·§5.6)

/** `name(`부터 짝이 맞는 `)`까지 잘라 낸다(중첩 호출을 센다) */
function callsOf(src, name) {
  const out = [];
  let at = 0;
  while ((at = src.indexOf(`${name}(`, at)) >= 0) {
    let depth = 0;
    let i = at + name.length;
    for (; i < src.length; i++) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')' && --depth === 0) {
        i++;
        break;
      }
    }
    out.push(src.slice(at, i));
    at = i;
  }
  return out;
}

test('F081P ⑦ 랩은 미리 받기를 잰 구간 밖에서 제품과 같은 요청으로 한다', () => {
  const spec = readFileSync(LAB_SPEC_FILE, 'utf8');
  const lines = spec.split(/\r?\n/);
  const oneAt = lines.findIndex((l) => /^async function one\(/.test(l));
  assert.ok(oneAt >= 0, 'lab.spec.mjs에 회차 함수 one()이 없다');
  const oneEnd = lines.findIndex((l, k) => k > oneAt && /^\}/.test(l));
  assert.ok(oneEnd > oneAt, 'one() 본문의 끝을 못 찾았다');
  const oneBody = lines.slice(oneAt, oneEnd + 1).join('\n');

  // 미리 받기 구간 표시(계획 §6.4). 이 표시가 없으면 정적 확인이 어느 구간을 읽을지 모른다
  const markerAt = oneBody.indexOf('// F081P warm');
  assert.ok(markerAt >= 0, "one()에 '// F081P warm' 표시가 없다");

  // 빈 페이지로 먼저 이동한 뒤 좌석 화면으로 이동한다(미리 받기는 잰 구간 밖)
  const gotoLines = lines.filter((l) => /\bpage\.goto\s*\(/.test(l) && !/^\s*\/\//.test(l));
  const warmGoto = gotoLines.findIndex((l) => /WARM_PAGE_URL|__seats\/warm/.test(l));
  assert.ok(warmGoto >= 0, '빈 페이지(/__seats/warm)로 먼저 이동하는 page.goto가 없다');
  const measuredGoto = gotoLines.findIndex((l, i) => i > warmGoto && /page\.goto\(\s*path\b/.test(l));
  assert.ok(measuredGoto > warmGoto, '미리 받기 창 뒤에 좌석 화면 page.goto(path)가 없다');

  // 미리 받기 창: 빈 페이지 이동부터 잰 구간 이동 전까지
  const warmStart = spec.indexOf(gotoLines[warmGoto]);
  const measuredAt = spec.indexOf(gotoLines[measuredGoto], warmStart);
  assert.ok(measuredAt > warmStart, '미리 받기 창과 잰 구간의 차례를 못 찾았다');
  const warmWindow = spec.slice(warmStart, measuredAt);

  // 제품 preloadSeat와 같은 요청: 좌석맵 omit·low, 목록 no-cache·same-origin·low, 자산 same-origin·low
  const fetches = callsOf(warmWindow, 'fetch');
  const has = (re) => fetches.some((c) => re.test(c));
  assert.ok(
    fetches.some((c) => /credentials:\s*'omit'/.test(c) && /priority:\s*'low'/.test(c)),
    `미리 받기 창에 좌석맵 fetch(priority:'low'·credentials:'omit')가 없다(받은 호출: ${fetches.length})`,
  );
  // 목록 주소는 상수에서 변수로 넘길 수 있으므로 창 밖에서 쓰였는지까지 본다(값은 F081P ①이 본다)
  assert.match(spec, /PRELOAD_LIST_URL|SEAT_PRELOAD_LIST|_q\/seat-preload\.json/, '랩이 제품의 목록 주소를 쓰지 않는다');
  assert.ok(
    fetches.some((c) => /cache:\s*'no-cache'/.test(c) && /credentials:\s*'same-origin'/.test(c) && /priority:\s*'low'/.test(c)),
    "미리 받기 창에 목록 fetch(priority:'low'·credentials:'same-origin'·cache:'no-cache')가 없다",
  );
  assert.ok(
    fetches.some((c) => /credentials:\s*'same-origin'/.test(c) && /priority:\s*'low'/.test(c) && !/cache:\s*'no-cache'/.test(c)),
    "미리 받기 창에 자산 fetch(priority:'low'·credentials:'same-origin')가 없다",
  );
  // 응답 본문을 끝까지 읽어 캐시에 넣는다(제품 preloadSeat와 같은 arrayBuffer. 도우미 함수에 있어도 된다)
  assert.match(spec, /arrayBuffer\s*\(/, '미리 받기 응답의 본문을 읽지 않는다(캐시에 들어가기 전에 이동할 수 있다)');

  // 잰 구간에는 미리 받기를 하지 않는다
  assert.doesNotMatch(oneBody.slice(oneBody.indexOf('page.goto(path')), /\bfetch\s*\(/, '잰 구간(page.goto(path) 뒤)에 fetch가 있다');

  // 첫 그림은 좌석 페이지의 navStart부터 센다(계획 §5.1·§7)
  const paintLine = oneBody.split(/\r?\n/).find((l) => /\bfirstPaintMs\b\s*=/.test(l));
  assert.ok(paintLine, 'firstPaintMs를 계산하는 줄이 없다');
  assert.match(paintLine, /navStart/, 'firstPaintMs가 좌석 페이지의 navStart부터 세지 않는다');

  // CACHE 기본값은 warm, cold는 미리 받기를 건너뛴다(계획 §5.6)
  assert.match(spec, /process\.env\.PEAKET_LAB_CACHE[^\n]*(\?\?|\|\|)[^\n]*'warm'/, "PEAKET_LAB_CACHE의 기본값이 warm이 아니다");
  assert.match(oneBody, /CACHE\s*===\s*'warm'/, "one()이 CACHE === 'warm'일 때만 미리 받지 않는다");
});

// ---------------------------------------------------------------------------------------------
// F081P ⑧: 좌석맵 패키지 늦게 싣기(seats/page/main.ts 정적 확인)와 첫 화면 태그 목록

test('F081P ⑧ 좌석맵 패키지는 늦게 싣고, 첫 화면 태그에서 만든 목록에는 들어가지 않는다', async () => {
  const src = readFileSync(PAGE_FILE, 'utf8');
  // 맨 위 정적 가져오기로 진입 묶음에 담지 않는다(제품 SeatsLive.tsx:275의 await import와 같은 차례).
  // 실패 메시지에 원문 전체를 쏟지 않게 assert.ok로 본다(net-transfer.test.mjs의 정적 확인과 같은 방식)
  assert.ok(!/^import[^\n]*\bcreateSeatMap\b[^\n]*\bfrom\b/m.test(src), 'createSeatMap을 맨 위에서 정적으로 가져온다(진입 JS에 좌석맵 패키지가 들어간다)');
  assert.match(src, /await\s+import\s*\(\s*['"][^'"]*seatmap\/src\/index(?:\.ts)?['"]\s*\)/, '좌석맵 패키지를 await import(...)로 늦게 싣지 않는다');
  assert.match(src, /\bcreateSeatMap\b/, 'createSeatMap을 쓰지 않는다');
  assert.match(src, /new\s+Worker\s*\(/, 'Worker를 시작하는 자리가 사라졌다');

  // seatPreloadAssets는 첫 화면 태그만 담는다. Worker·좌석맵 패키지 청크는 lateSeatAssets가 찾아 서버가 뒤에 붙인다(F081P ②·⑫)
  const preload = await loadPreload();
  assert.equal(typeof preload?.seatPreloadAssets, 'function', 'seats/preload.mjs에 seatPreloadAssets가 없다');
  const html = '<link rel="stylesheet" href="/assets/index-c.css"><script type="module" src="/assets/index-c.js"></script>';
  const assets = preload.seatPreloadAssets(html);
  assert.deepEqual(assets, ['/assets/index-c.css', '/assets/index-c.js']);
  assert.ok(!assets.some((a) => /worker|seatmap/i.test(a)), `첫 화면 태그 목록에 Worker·좌석맵 청크가 들어갔다: ${JSON.stringify(assets)}`);
});

// ---------------------------------------------------------------------------------------------
// F081P ⑨: 미달이어도 두 모드 파일과 보고서를 끝까지 남긴다(판정·seats/lab.spec.mjs 정적 확인)

test('F081P ⑨ 미달 판정도 두 모드와 보고서를 끝까지 남긴다', () => {
  // 판정이 fail이어도 요약·판정이 있고 unknown이 아니다(2026-12-08에 Worker 미달로 Canvas가 돌지 못한 일을 되풀이하지 않는다)
  const failing = Array.from({ length: 20 }, () => run({ firstPaintMs: 1_001 }));
  const { summary, verdict } = judge.judgeMode(failing, { mode: 'worker', reps: 20 });
  assert.equal(verdict.status, 'fail');
  assert.notEqual(verdict.status, 'unknown');
  assert.equal(summary.n, 20);
  assert.equal(summary.metrics.firstPaintMs.p75, 1_001);
  assert.ok(Array.isArray(verdict.reasons) && verdict.reasons.length > 0, '미달 까닭이 없다');

  // 정적 확인: Worker 단언은 '실패 아님'이 아니라 '모름 아님'이고, fail을 unknown으로 바꾸지 않는다
  const spec = readFileSync(LAB_SPEC_FILE, 'utf8');
  // 원문 전체를 실패 메시지에 쏟지 않게 assert.ok로 본다
  assert.ok(!/not\.toBe\('fail'\)/.test(spec), "lab.spec.mjs가 Worker 판정에 '실패 아님'을 단언한다(미달이면 Canvas·보고서가 돌지 못한다)");
  const workerAt = spec.indexOf('F081-11 좌석맵 랩');
  assert.ok(workerAt >= 0, 'F081-11 Worker 시험이 없다');
  const reportAt = spec.indexOf("test('F081-12");
  assert.ok(reportAt > workerAt, 'F081-12 보고서 시험이 없다');
  const workerTest = spec.slice(workerAt, reportAt);
  assert.match(workerTest, /not\.toBe\('unknown'\)/, "F081-11이 '모름 아님'을 단언하지 않는다");
  // 파일을 쓴 뒤에 단언한다(미달이어도 회차·요약이 남는다)
  const writeAt = workerTest.indexOf('writeFileSync');
  const expectAt = workerTest.indexOf('expect(summary.n');
  assert.ok(writeAt >= 0 && expectAt > writeAt, 'F081-11이 결과 파일을 쓰기 전에 단언한다(미달이면 파일이 남지 않는다)');

  // F081-12는 '모름'이 아니면 파일을 쓴다: 보고서·요약을 쓴 뒤에 단언한다
  const reportTest = spec.slice(reportAt);
  const reportWriteAt = reportTest.search(/writeFileSync\(new URL\('report\.md'/);
  const summaryWriteAt = reportTest.search(/writeFileSync\(new URL\('summary\.json'/);
  const reportExpectAt = reportTest.indexOf("expect(worker.verdict.status).not.toBe('unknown')");
  assert.ok(reportWriteAt >= 0, 'F081-12가 report.md를 쓰지 않는다');
  assert.ok(summaryWriteAt >= 0, 'F081-12가 summary.json을 쓰지 않는다');
  assert.ok(reportExpectAt > reportWriteAt && reportExpectAt > summaryWriteAt, 'F081-12가 파일을 쓰기 전에 단언한다');
  assert.match(reportTest, /not\.toBe\('unknown'\)/, "F081-12가 '모름 아님'을 단언하지 않는다");
});
