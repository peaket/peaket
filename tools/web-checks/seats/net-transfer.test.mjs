// 좌석맵 랩 서버의 전송 압축·전송 기록·무효 규칙 시험(F-08-1-net, LCH-200, FE-T10).
// 계획: docs/review/plans/F-08-1-net.md §2·§3·§4. 정본: docs/frontend.md §4.4.2 '전송할 때의 압축은 HTTP Content-Encoding(br·gzip)에 맡긴다',
// §5.2 '좌석맵 파일 크기', §5.8 '판정은 둘로 나눈다', §5.17 FE-T10 줄.
// 불러오기 규칙(계획 §4 머리):
// - 새 함수는 이름으로 가져오지 않고 모듈 통째로 가져와 시험 안에서 typeof를 먼저 본다(구현 전 트리에서 모듈 연결 오류로 깨지지 않게).
// - 서버 모듈(seats/server.mjs)은 F081-16 ④의 정적 확인을 통과한 뒤에만 동적으로 불러온다. 구현 전 서버 모듈은 불러오기만 해도
//   준비(Vite 빌드)를 하고 4130 포트에 귀를 열어 프로세스가 끝나지 않기 때문이다.
// - 실제 5만 석 파일 대신 시험 안에서 만든 작은 JSON·JS 글과 임시 폴더를 쓰고, 날 바이트·머리글은 node:http request로 본다
//   (fetch는 압축을 스스로 풀어 버린다. lib/serve.test.mjs와 같은 방법).
// 시험 담당(claude-lane-measure-f081net-test)이 구현 전에 썼다(ADR-0372).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, constants, gunzipSync, gzipSync } from 'node:zlib';
import * as serve from '../lib/serve.mjs';
import * as judge from './lab-judge.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SERVER_FILE = join(HERE, 'server.mjs');
const LAB_SPEC_FILE = join(HERE, 'lab.spec.mjs');

/** 계획 §2.2 '압축 수준': brotli 품질 11, gzip 수준 6(seatmap/RESULT.md PoC와 같은 값) */
const br11 = (b) => brotliCompressSync(Buffer.from(b), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
const gz6 = (b) => gzipSync(Buffer.from(b), { level: 6 });

// ---------------------------------------------------------------------------------------------
// 서버 모듈 정적 확인(F081-16 ④). 통과해야만 동적으로 불러온다.

/** 줄 머리(0열)에서 시작하는 문장인가. 주석 줄은 뺀다 */
const topLevel = (line) => /^\S/.test(line) && !/^(\/\/|\/\*|\*)/.test(line);

/**
 * seats/server.mjs 원문을 보고 '불러오기만으로 준비·귀 열기를 하지 않는다'를 확인한다(계획 §3.2).
 * 맨 위(0열) 문장에 prepare()·parseArgs()·.listen( 호출이 없고, 명령줄 진입 조건(process.argv[1] 대조) 안에서만 prepare()와 startSeatsServer()를 부른다.
 */
function checkServerSource() {
  const src = readFileSync(SERVER_FILE, 'utf8');
  // 원문 전체를 실패 메시지에 쏟지 않게 assert.ok로 본다
  assert.ok(
    /export\s+(?:async\s+)?function\s+startSeatsServer\b|export\s+const\s+startSeatsServer\b|export\s*\{[^}]*\bstartSeatsServer\b[^}]*\}/.test(src),
    'seats/server.mjs가 startSeatsServer를 내보내지 않는다',
  );
  const lines = src.split(/\r?\n/);
  const entry = lines.findIndex((l) => /^if\s*\(.*process\.argv\[1\]/.test(l));
  assert.ok(entry >= 0, 'seats/server.mjs에 명령줄 진입 조건(줄 머리의 if (… process.argv[1] …))이 없다');
  let end = lines.findIndex((l, i) => i > entry && /^\}/.test(l));
  if (end < 0) end = lines.length - 1;
  const entryBlock = lines.slice(entry, end + 1).join('\n');
  const outside = lines.filter((l, i) => (i < entry || i > end) && topLevel(l));
  for (const [what, re] of [
    ['prepare()', /\bprepare\s*\(/],
    ['parseArgs()', /\bparseArgs\s*\(/],
    ['listen(', /\.listen\s*\(/],
    ['startSeatsServer()', /(?<!function\s)\bstartSeatsServer\s*\(/],
  ]) {
    const hit = outside.find((l) => re.test(l));
    assert.equal(hit, undefined, `명령줄 진입 조건 밖 맨 위 문장에서 ${what}를 부른다: ${hit}`);
  }
  assert.ok(/\bprepare\s*\(/.test(entryBlock), '명령줄 진입 조건 안에서 prepare()를 부르지 않는다');
  assert.ok(/\bstartSeatsServer\s*\(/.test(entryBlock), '명령줄 진입 조건 안에서 startSeatsServer()를 부르지 않는다');
  assert.ok(/\bparseArgs\s*\(/.test(src), '명령줄의 --port·--host를 읽는 parseArgs가 없다');
  assert.ok(/server\.on\(\s*'upgrade'/.test(src), "좌석 스트림 업그레이드 처리(server.on('upgrade')가 사라졌다");
}

let serverModule;
/** 정적 확인을 통과한 뒤에만 서버 모듈을 불러온다(한 번만) */
async function loadServer() {
  if (!serverModule) {
    checkServerSource();
    serverModule = await import(pathToFileURL(SERVER_FILE).href);
  }
  assert.equal(typeof serverModule.startSeatsServer, 'function', 'seats/server.mjs의 startSeatsServer가 함수가 아니다');
  return serverModule;
}

// ---------------------------------------------------------------------------------------------
// 시험 무대: 임시 dist와 작은 좌석맵 파일

const LAYOUT_PATH = '/v1/events/evt-50k/seatmap-layouts/1.json';
const SNAPSHOT_PATH = '/v1/events/evt-50k/seatmap-snapshot';

/** 압축이 잘 되는 작은 좌석맵 파일 본문(실제 5만 석 파일 대신) */
const LAYOUT_BODY = Buffer.from(
  JSON.stringify({
    eventId: 'evt-50k',
    version: 1,
    sections: Array.from({ length: 6 }, (_, s) => ({ id: `S${s}`, seats: Array.from({ length: 80 }, (_, i) => ({ r: Math.floor(i / 10), c: i % 10, x: i * 3, y: s * 40 })) })),
  }),
);

/**
 * 임시 dist: 글 형식 넷(html·js 셋)과 그림 하나. 첫 화면 JS에는 빌드한 랩처럼 좌석맵 패키지 청크와 Worker의 주소가 적혀 있다
 * (서버가 그 주소로 미리 받기 목록을 만든다, ADR-0475. 찾지 못하면 뜨지 않는다)
 */
function makeDist() {
  const dist = mkdtempSync(join(tmpdir(), 'seats-net-'));
  mkdirSync(join(dist, 'assets'));
  const files = {
    '/index.html': Buffer.from(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>좌석</title></head><body>${'<div class="seat"></div>'.repeat(60)}<script type="module" src="/assets/index-x.js"></script></body></html>`),
    '/assets/index-x.js': Buffer.from(`let{createSeatMap:a}=await import("./src-z.js");a({createWorker:()=>new Worker(new URL("/assets/worker-y.js",""+import.meta.url),{type:"module"})});\nexport const main = () => {\n${'  console.log("좌석 화면 시작", 1, 2, 3);\n'.repeat(80)}};\n`),
    '/assets/src-z.js': Buffer.from(`${'const seat = { width: 12, height: 12 };\n'.repeat(80)}function P(){}export{P as createSeatMap};\n`),
    '/assets/worker-y.js': Buffer.from(`self.onmessage = (e) => {\n${'  self.postMessage({ type: "ready", seats: e.data });\n'.repeat(80)}};\n`),
    '/icon.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 64 }, (_, i) => i % 7)]),
  };
  for (const [key, body] of Object.entries(files)) writeFileSync(join(dist, ...key.slice(1).split('/')), body);
  return { dist, files };
}

/** 서버를 띄워 fn을 돌리고, 실패해도 서버·임시 폴더를 남기지 않는다 */
async function withServer(fn) {
  const { startSeatsServer } = await loadServer();
  const { dist, files } = makeDist();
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

const decode = { br: brotliDecompressSync, gzip: gunzipSync };

/**
 * 서버를 부르는 시험의 시간 한도(F081NET-TR-05). 정적 확인을 지나 불러온 서버 모듈이 그래도 포트를 잡거나
 * 준비(빌드)를 하면 실행기가 멈추지 않고 이 시간 뒤 실패로 끝난다
 */
const SERVER_TEST = { timeout: 30_000 };

// ---------------------------------------------------------------------------------------------
// F081-15: 순수 함수(lib/serve.mjs)

test('F081-15 ① Accept-Encoding에 맞춰 br을 먼저, 없으면 gzip을, 둘 다 없으면 원본을 고른다', () => {
  assert.equal(typeof serve.pickEncoding, 'function', 'lib/serve.mjs에 pickEncoding이 없다');
  const cases = [
    ['gzip, deflate, br, zstd', 'br'],
    ['gzip', 'gzip'],
    ['br;q=0, gzip', 'gzip'],
    ['GZIP ', 'gzip'],
    ['gzip;q=0', null],
    ['identity', null],
    [undefined, null],
    ['', null],
    ['*', 'br'],
    ['br;q=0, *', 'gzip'],
    [['gzip', 'br'], 'br'],
  ];
  for (const [header, want] of cases) assert.equal(serve.pickEncoding(header), want, `Accept-Encoding ${JSON.stringify(header)}`);
});

test('F081-15 ② 미리 압축한 세 벌은 풀면 원본과 같고 br은 품질 11, gzip은 수준 6이다', () => {
  assert.equal(typeof serve.precompress, 'function', 'lib/serve.mjs에 precompress가 없다');
  assert.ok(serve.COMPRESSIBLE instanceof Set, 'lib/serve.mjs에 COMPRESSIBLE(Set)이 없다');
  const text = LAYOUT_BODY.toString('utf8');
  for (const input of [text, LAYOUT_BODY]) {
    const out = serve.precompress(input);
    assert.ok(Buffer.isBuffer(out.identity) && Buffer.isBuffer(out.br) && Buffer.isBuffer(out.gzip), '세 벌 모두 Buffer다');
    assert.deepEqual(out.identity, LAYOUT_BODY);
    assert.deepEqual(out.br, br11(LAYOUT_BODY), 'br은 brotli 품질 11과 바이트까지 같다');
    assert.deepEqual(out.gzip, gz6(LAYOUT_BODY), 'gzip은 수준 6과 바이트까지 같다');
    assert.deepEqual(brotliDecompressSync(out.br), LAYOUT_BODY);
    assert.deepEqual(gunzipSync(out.gzip), LAYOUT_BODY);
    assert.ok(out.br.length < out.identity.length && out.gzip.length < out.identity.length, '압축 벌이 원본보다 작다');
  }
  assert.deepEqual([...serve.COMPRESSIBLE].sort(), ['.css', '.html', '.js', '.json', '.svg']);
  assert.equal(serve.COMPRESSIBLE.has('.png'), false);
  assert.equal(serve.COMPRESSIBLE.has('.ico'), false);
});

// ---------------------------------------------------------------------------------------------
// F081-16: 랩 서버(seats/server.mjs)

test('F081-16 ① 랩 서버는 좌석맵 파일과 글 형식 정적 자원을 Accept-Encoding대로 압축해 content-encoding·vary·content-length를 단다', SERVER_TEST, async () => {
  await withServer(async ({ port, files }) => {
    const targets = [
      [LAYOUT_PATH, LAYOUT_BODY, 'application/json; charset=utf-8'],
      ['/assets/index-x.js', files['/assets/index-x.js'], 'text/javascript; charset=utf-8'],
      ['/index.html', files['/index.html'], 'text/html; charset=utf-8'],
    ];
    // 캐시 계약은 F-08-1-preload 계획 §5.3이 바꿨다(docs/frontend.md §2.5): 좌석맵 파일·해시 자산은 immutable,
    // 좌석 화면 HTML만 private, no-store다. 나머지 압축 단언은 F-08-1-net 그대로다.
    const cacheControlOf = (path) => (path === '/index.html' ? 'private, no-store' : 'public, max-age=31536000, immutable');
    for (const [path, original, type] of targets) {
      for (const enc of ['br', 'gzip', null]) {
        const r = await raw(port, path, enc ?? undefined);
        const where = `${path} (Accept-Encoding ${enc ?? '없음'})`;
        assert.equal(r.status, 200, where);
        assert.equal(r.headers['content-type'], type, `${where}: 형식은 원래 파일의 것`);
        assert.equal(r.headers['cache-control'], cacheControlOf(path), `${where}: F-08-1-preload의 캐시 계약`);
        assert.match(r.headers.vary ?? '', /(^|,)\s*accept-encoding\s*(,|$)/i, `${where}: vary에 accept-encoding`);
        assert.equal(r.headers['content-length'], String(r.body.length), `${where}: content-length는 보낸 바이트 수`);
        assert.equal(r.headers['content-encoding'], enc ?? undefined, where);
        const plain = enc ? decode[enc](r.body) : r.body;
        assert.deepEqual(plain, original, `${where}: 풀면 원본과 같다`);
        if (enc) assert.ok(r.body.length < original.length, `${where}: 압축해 보냈다`);
      }
    }
    // 그림은 br을 청해도 압축하지 않는다
    const png = await raw(port, '/icon.png', 'gzip, deflate, br');
    assert.equal(png.status, 200);
    assert.equal(png.headers['content-type'], 'image/png');
    assert.equal(png.headers['content-encoding'], undefined);
    assert.deepEqual(png.body, files['/icon.png']);
  });
});

test('F081-16 ② 압축은 서버가 귀를 열기 전에 한 번만 하고 요청마다 다시 하지 않는다', SERVER_TEST, async () => {
  await withServer(async ({ port, files }) => {
    // 압축 대상: 좌석맵 파일 + 글 형식 자원 넷(index.html·index-x.js·src-z.js·worker-y.js). icon.png는 아니다
    const expectedKeys = ['/assets/index-x.js', '/assets/src-z.js', '/assets/worker-y.js', '/index.html', 'layout'];
    const first = await log(port);
    assert.equal(first.compressions, 2 * expectedKeys.length, '뜬 직후 압축 횟수 = 2 × 압축 대상 수');
    assert.deepEqual(Object.keys(first.encoded ?? {}).sort(), expectedKeys);
    const bytesOf = (b) => ({ identity: b.length, br: br11(b).length, gzip: gz6(b).length });
    assert.deepEqual(first.encoded.layout, bytesOf(LAYOUT_BODY));
    for (const key of expectedKeys.filter((k) => k !== 'layout')) assert.deepEqual(first.encoded[key], bytesOf(files[key]), key);

    for (const [path, enc] of [
      [LAYOUT_PATH, 'br'],
      [LAYOUT_PATH, 'gzip'],
      [LAYOUT_PATH, undefined],
      ['/assets/index-x.js', 'br'],
      ['/assets/worker-y.js', 'gzip'],
      ['/index.html', undefined],
    ]) {
      assert.equal((await raw(port, path, enc)).status, 200, `${path} ${enc}`);
    }
    const after = await log(port);
    assert.equal(after.compressions, 2 * expectedKeys.length, '요청 여섯 번 뒤에도 압축 횟수가 그대로다');
    assert.deepEqual(after.encoded, first.encoded);
  });
});

test('F081-16 ③ 제어·스냅샷·layoutRequests 기록은 그대로이고 전송 기록은 reset이 비운다', SERVER_TEST, async () => {
  await withServer(async ({ port, files }) => {
    const brBody = (await raw(port, LAYOUT_PATH, 'br')).body;
    const idBody = (await raw(port, LAYOUT_PATH)).body;
    assert.deepEqual(idBody, LAYOUT_BODY);

    // 스냅샷은 요청마다 새로 만드는 본문이라 br을 청해도 원본이다
    const snap = await raw(port, SNAPSHOT_PATH, 'gzip, deflate, br');
    assert.equal(snap.status, 200);
    assert.equal(snap.headers['content-type'], 'application/octet-stream');
    assert.equal(snap.headers['content-encoding'], undefined);
    assert.ok(snap.body.length > 0);
    // /v1/ 404는 전송 기록을 남기지 않는다(계획 §2.2 '압축하지 않는 것', F081NET-TR-03)
    assert.equal((await raw(port, '/v1/none', 'br')).status, 404);

    // 정적 자원 응답마다 전송 한 줄(계획 §2.6, F081NET-TR-01): 글 형식은 고른 인코딩, 그림은 원본
    const jsBody = (await raw(port, '/assets/index-x.js', 'br')).body;
    const htmlBody = (await raw(port, '/index.html')).body;
    const pngBody = (await raw(port, '/icon.png', 'gzip, deflate, br')).body;
    assert.deepEqual(brotliDecompressSync(jsBody), files['/assets/index-x.js']);
    assert.deepEqual(htmlBody, files['/index.html']);
    assert.deepEqual(pngBody, files['/icon.png']);

    const before = await log(port);
    assert.ok(Number.isFinite(before.now), '기존 칸 now');
    assert.equal(typeof before.stream, 'object', '기존 칸 stream');
    assert.equal(before.layoutRequests, 2, '인코딩과 상관없이 좌석맵 파일 요청마다 하나씩');
    assert.equal(before.snapshots.length, 1);
    assert.equal(before.snapshots[0].section, null);
    assert.ok(Array.isArray(before.transfers), 'transfers 칸');
    // 좌석맵 파일 두 줄 + 정적 자원 세 줄뿐이다. 스냅샷·404·/__seats/* 응답은 줄을 남기지 않는다(F081NET-TR-03)
    assert.equal(before.transfers.length, 5, `전송 줄은 다섯(받은 줄: ${JSON.stringify(before.transfers)})`);
    assert.deepEqual(
      before.transfers.map(({ kind, encoding, bytes, rawBytes }) => ({ kind, encoding, bytes, rawBytes })),
      [
        { kind: 'layout', encoding: 'br', bytes: brBody.length, rawBytes: LAYOUT_BODY.length },
        { kind: 'layout', encoding: 'identity', bytes: LAYOUT_BODY.length, rawBytes: LAYOUT_BODY.length },
        { kind: 'asset', encoding: 'br', bytes: jsBody.length, rawBytes: files['/assets/index-x.js'].length },
        { kind: 'asset', encoding: 'identity', bytes: files['/index.html'].length, rawBytes: files['/index.html'].length },
        { kind: 'asset', encoding: 'identity', bytes: files['/icon.png'].length, rawBytes: files['/icon.png'].length },
      ],
    );
    // 정적 자원 줄의 key는 정적 파일 지도의 열쇠다(계획 §2.5·§3.2)
    assert.deepEqual(
      before.transfers.filter((t) => t.kind === 'asset').map((t) => t.key),
      ['/assets/index-x.js', '/index.html', '/icon.png'],
    );
    for (const t of before.transfers) {
      assert.ok(Number.isFinite(t.at), '전송 줄의 at');
      assert.equal(typeof t.key, 'string', '전송 줄의 key');
    }

    const reset = await raw(port, '/__seats/reset');
    assert.equal(reset.status, 200);
    assert.deepEqual(JSON.parse(reset.body.toString('utf8')), { ok: true });
    const after = await log(port);
    assert.equal(after.layoutRequests, 0);
    assert.deepEqual(after.snapshots, []);
    assert.deepEqual(after.transfers, []);
    assert.equal(after.compressions, before.compressions, 'reset은 압축 횟수를 비우지 않는다');
    assert.deepEqual(after.encoded, before.encoded, 'reset은 encoded를 비우지 않는다');

    const bad = await raw(port, '/__seats/interval?ms=x');
    assert.equal(bad.status, 400);
    assert.deepEqual(JSON.parse(bad.body.toString('utf8')), { ok: false, error: 'bad-ms' });
    const none = await raw(port, '/v1/none', 'br');
    assert.equal(none.status, 404);
    assert.equal(none.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(none.body.toString('utf8')), { type: 'about:blank', title: 'Not Found', status: 404 });
    // 제어·404·기록 읽기 응답은 전송 줄을 남기지 않는다(F081NET-TR-03)
    assert.deepEqual((await log(port)).transfers, []);
  });
});

test('F081-16 ④ 서버 모듈은 불러오기만으로 준비·귀 열기를 하지 않고, 명령줄로 띄울 때만 한다', SERVER_TEST, async () => {
  // 두 Playwright 설정이 서버를 띄우는 명령은 그대로다(계획 §2.5)
  for (const file of ['playwright.seats.config.mjs', 'playwright.seatmap-lab.config.mjs']) {
    const { default: config } = await import(pathToFileURL(join(ROOT, file)).href);
    assert.match(config.webServer?.command ?? '', /^node seats\/server\.mjs --port \d+$/, `${file}의 webServer.command`);
  }
  // 정적 확인을 통과해야만 불러온다
  checkServerSource();
  const mod = await loadServer();
  assert.equal(typeof mod.startSeatsServer, 'function');
});

// ---------------------------------------------------------------------------------------------
// F081-17: 회차 전송 기록과 무효 판정(seats/lab-judge.mjs), 랩 보고(seats/lab.spec.mjs)

/** 측정 창 갈래가 2026-12-08에 잰 값(계획 §1 2의 표) */
const LAYOUT_RAW = 1_828_609;
const LAYOUT_BR = 15_849;
const LAYOUT_GZIP = 141_794;

test('F081-17 ① 회차의 전송 줄에서 좌석맵 파일 인코딩·보낸 바이트와 정적 자원 합을 낸다', () => {
  assert.equal(typeof judge.transferOf, 'function', 'seats/lab-judge.mjs에 transferOf가 없다');
  const entries = [
    { at: 1, kind: 'asset', key: '/index.html', encoding: 'identity', bytes: 500, rawBytes: 500 },
    { at: 2, kind: 'asset', key: '/assets/index-a.js', encoding: 'br', bytes: 38_560, rawBytes: 141_683 },
    { at: 3, kind: 'asset', key: '/assets/worker-b.js', encoding: 'br', bytes: 37_342, rawBytes: 142_647 },
    { at: 4, kind: 'layout', key: 'layout', encoding: 'br', bytes: LAYOUT_BR, rawBytes: LAYOUT_RAW },
  ];
  assert.deepEqual(judge.transferOf(entries), {
    layout: { encoding: 'br', bytes: LAYOUT_BR, rawBytes: LAYOUT_RAW },
    assets: { count: 3, bytes: 76_402, rawBytes: 284_830, encodings: { br: 2, gzip: 0, identity: 1 } },
  });

  // 좌석맵 파일이 두 번이면 마지막 줄을 쓰고, 깨진 줄·모르는 kind는 버린다
  const messy = [
    ...entries,
    { at: 5, kind: 'layout', key: 'layout', encoding: 'gzip', bytes: LAYOUT_GZIP, rawBytes: LAYOUT_RAW },
    null,
    'layout',
    { at: 6, kind: 'video', key: '/a.mp4', encoding: 'identity', bytes: 9_999, rawBytes: 9_999 },
    { at: 7, kind: 'layout', key: 'layout', encoding: 'identity' },
    { at: 8, kind: 'asset', key: '/assets/x.js', encoding: 'br', bytes: '12', rawBytes: 40 },
  ];
  assert.deepEqual(judge.transferOf(messy), {
    layout: { encoding: 'gzip', bytes: LAYOUT_GZIP, rawBytes: LAYOUT_RAW },
    assets: { count: 3, bytes: 76_402, rawBytes: 284_830, encodings: { br: 2, gzip: 0, identity: 1 } },
  });

  assert.deepEqual(judge.transferOf([]), {
    layout: null,
    assets: { count: 0, bytes: 0, rawBytes: 0, encodings: { br: 0, gzip: 0, identity: 0 } },
  });
});

/** 유효한 랩 회차 하나(seats/lab-judge.test.mjs와 같은 꼴) */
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
const assets = { count: 3, bytes: 76_402, rawBytes: 284_830, encodings: { br: 2, gzip: 0, identity: 1 } };
const transfer = (encoding, bytes) => ({ layout: { encoding, bytes, rawBytes: LAYOUT_RAW }, assets });

test('F081-17 ② 망 흉내를 켠 회차에서 좌석맵 파일이 압축 없이 왔거나 전송 기록이 없으면 무효다', () => {
  // 망 흉내를 켠 회차: br·gzip은 유효, identity·기록 없음은 무효
  assert.equal(judge.invalidReason(run({ network: true, transfer: transfer('br', LAYOUT_BR) })), null);
  assert.equal(judge.invalidReason(run({ network: true, transfer: transfer('gzip', LAYOUT_GZIP) })), null);
  assert.match(judge.invalidReason(run({ network: true, transfer: transfer('identity', LAYOUT_RAW) })) ?? '', /압축 없이/);
  assert.match(judge.invalidReason(run({ network: true })) ?? '', /전송 기록이 없다/);
  assert.match(judge.invalidReason(run({ network: true, transfer: { layout: null, assets } })) ?? '', /전송 기록이 없다/);

  // 새 규칙은 기존 규칙 뒤에 온다
  assert.match(judge.invalidReason(run({ seats: 49_999, network: true, transfer: transfer('identity', LAYOUT_RAW) })) ?? '', /좌석 수/);

  // 망 흉내를 끈 회차와 기존 회차 기록(network 없음)은 판정이 바뀌지 않는다
  assert.equal(judge.invalidReason(run({ network: false, transfer: transfer('identity', LAYOUT_RAW) })), null);
  assert.equal(judge.invalidReason(run({ network: false })), null);
  assert.equal(judge.invalidReason(run({ transfer: transfer('identity', LAYOUT_RAW) })), null);
  assert.equal(judge.invalidReason(run()), null);

  // summarizeMode가 그 무효를 까닭과 함께 센다
  const s = judge.summarizeMode(
    [run({ network: true, transfer: transfer('br', LAYOUT_BR) }), run({ network: true, transfer: transfer('identity', LAYOUT_RAW) }), run({ network: true })],
    { mode: 'worker', reps: 3 },
  );
  assert.equal(s.n, 1);
  assert.equal(s.invalid.length, 2);
  assert.deepEqual(s.invalid.map((x) => x.index), [1, 2]);
  assert.match(s.invalid[0].reason, /압축 없이/);
  assert.match(s.invalid[1].reason, /전송 기록이 없다/);
});

test('F081-17 ③ 보고 요약은 모드마다 좌석맵 파일 인코딩별 회차 수와 최대 바이트를 남기고, 랩이 그것을 결과 파일에 싣는다', () => {
  assert.equal(typeof judge.transferSummary, 'function', 'seats/lab-judge.mjs에 transferSummary가 없다');
  const runs = [
    run({ network: true, transfer: { layout: { encoding: 'br', bytes: LAYOUT_BR, rawBytes: LAYOUT_RAW }, assets: { ...assets, bytes: 76_402, rawBytes: 284_830 } } }),
    run({ network: true, transfer: { layout: { encoding: 'br', bytes: 15_900, rawBytes: 1_830_000 }, assets: { ...assets, bytes: 76_000, rawBytes: 290_000 } } }),
    run({ network: true, transfer: { layout: { encoding: 'gzip', bytes: LAYOUT_GZIP, rawBytes: LAYOUT_RAW }, assets: { ...assets, bytes: 90_000, rawBytes: 280_000 } } }),
    run({ network: true }),
    // 좌석맵 파일 줄이 없는 회차도 invalidReason처럼 '기록 없음'(none)으로 센다(F081NET-TR-06)
    run({ network: true, transfer: { layout: null, assets } }),
  ];
  assert.deepEqual(judge.transferSummary(runs), {
    layout: { encodings: { br: 2, gzip: 1, identity: 0, none: 2 }, maxBytes: LAYOUT_GZIP, maxRawBytes: 1_830_000 },
    assets: { maxBytes: 90_000, maxRawBytes: 290_000 },
  });

  // 정적 확인: 랩이 회차 기록에 network·transfer를 넣고, summary.json·report.md에 전송 요약을 싣는다
  const spec = readFileSync(LAB_SPEC_FILE, 'utf8');
  const specLines = spec.split(/\r?\n/);
  // 회차 기록을 만드는 곳(F081NET-TR-02): one() 본문(줄 머리 `async function one(`부터 줄 머리 `}`까지)과 runs.push(…) 문.
  // ${name}.json 머리 객체나 summary.json에만 network·transfer를 넣으면 회차마다 run.network가 없어 무효 규칙이 돌지 않는다
  const oneAt = specLines.findIndex((l) => /^async function one\(/.test(l));
  assert.ok(oneAt >= 0, 'lab.spec.mjs에 회차 함수 one()이 없다');
  const oneEnd = specLines.findIndex((l, k) => k > oneAt && /^\}/.test(l));
  assert.ok(oneEnd > oneAt, 'one() 본문의 끝을 못 찾았다');
  const oneBody = specLines.slice(oneAt, oneEnd + 1).join('\n');
  const pushes = spec.match(/\bruns\.push\([\s\S]*?\);/g) ?? [];
  const runRecord = [oneBody, ...pushes].join('\n');
  assert.match(runRecord, /[{,]\s*network\s*[,:}]|\.network\s*=/, '회차 기록(one()·runs.push)에 network 칸이 없다');
  assert.match(runRecord, /[{,]\s*transfer\s*[,:}]|\.transfer\s*=/, '회차 기록(one()·runs.push)에 transfer 칸이 없다');
  const reportAt = spec.indexOf("test('F081-12");
  assert.ok(reportAt >= 0, 'F081-12 보고서 시험이 없다');
  // 회차 전송 줄을 모으는 transferOf는 회차를 재는 구간(one()부터 F081-12 앞까지)에서 부른다
  const measureAt = spec.search(/^async function one\(/m);
  assert.match(spec.slice(measureAt, reportAt), /\btransferOf\s*\(/, '회차를 재는 구간에서 transferOf를 부르지 않는다');
  assert.match(spec, /\btransferSummary\s*\(/, 'lab.spec.mjs가 transferSummary를 부르지 않는다');
  const report = spec.slice(reportAt);
  assert.match(report, /'summary\.json'/);
  assert.match(report, /[{,]\s*transfer\s*[,:}]/, 'summary.json에 transfer가 없다');
  assert.match(report, /전송 압축/, "report.md에 '전송 압축' 줄이 없다");
  assert.doesNotMatch(spec, /걸리지 않을 수 있/, '머리 주석에 틀린 짐작이 남아 있다');
});
