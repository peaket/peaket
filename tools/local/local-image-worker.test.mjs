// 로컬 개발의 이미지 처리 대역(계획 FEAT-partner-wizard-input-2026-12-22 WI-11, SCR-021, FR-022, ADR-0257 결정 1).
// 진짜 core-svc의 gRPC 클라이언트·폴더 저장소·키 검사로 부르고, 파일은 시험마다 새 임시 폴더에 둔다. 포트는 모두 빈 포트다(개발 서버가 쓰는 포트를 건드리지 않는다).
// core-svc의 dist를 읽는다. 없으면 건너뛰지 않고 실패한다. 먼저 만든다: pnpm exec turbo run build --filter=@peaket/core-svc...
// 실행(저장소 뿌리): node --test tools/local/local-image-worker.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startLocalImageWorker } from './local-image-worker.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./local-image-worker.mjs', import.meta.url));
const MB10 = 10 * 1024 * 1024;

/** core-svc의 진짜 부품과 그림을 만드는 sharp */
async function core() {
  const catalog = new URL('../../services/core-svc/dist/modules/catalog/', import.meta.url);
  assert.ok(existsSync(fileURLToPath(catalog)), 'core-svc dist가 없다. 먼저 만든다: pnpm exec turbo run build --filter=@peaket/core-svc...');
  const [{ GrpcImageProcessing }, { LocalFolderImageStore }, { derivativeKeysMatch }] = await Promise.all(
    ['adapters/image-processing-client.js', 'adapters/image-store.js', 'domain/production-image.js'].map((f) => import(new URL(f, catalog).href)),
  );
  return { GrpcImageProcessing, LocalFolderImageStore, derivativeKeysMatch, sharp: createRequire(join(REPO, 'services/core-svc/package.json'))('sharp') };
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-image-worker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const put = (root, key, bytes) => {
  mkdirSync(dirname(join(root, key)), { recursive: true });
  writeFileSync(join(root, key), bytes);
};
const quiet = { info() {}, warn() {} };

/** 대역을 빈 포트에 띄운다. 시드 그림 폴더는 기본으로 빈 임시 폴더다 */
async function started(t, { dir = tempDir(t), ...o } = {}) {
  const worker = await startLocalImageWorker({ port: 0, httpPort: 0, dir, env: { PEAKET_ENV: 'local' }, fallbackPublic: tempDir(t), logger: quiet, ...o });
  let closed;
  const close = () => (closed ??= worker.close());
  t.after(close);
  return { ...worker, close, dir };
}

/** 그 주소로 이어지는가 */
const reaches = (host, port) =>
  new Promise((done) => {
    const socket = connect({ host, port, timeout: 3_000 });
    const end = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.once('connect', () => end(true)).once('error', () => end(false)).once('timeout', () => end(false));
  });

/** 경로를 고치지 않고 그대로 보낸다(fetch는 '..'을 미리 접는다) */
const ask = (port, path, method = 'GET') =>
  new Promise((done, failed) => {
    const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part)).once('error', failed).once('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.once('error', failed).end();
  });

/* ---------- 켜지는 조건 ---------- */

/** 명령으로 띄운다. 스스로 끝나면 { code }, 뜨면 { ports, stop } */
async function run(args, env) {
  const { PEAKET_ENV: _, ...rest } = process.env;
  const child = spawn(process.execPath, [SCRIPT, ...args], { env: { ...rest, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stderr.on('data', (part) => (err += part));
  const up = new Promise((done) => child.stdout.on('data', (part) => {
    out += part;
    const m = /gRPC 127\.0\.0\.1:(\d+).*http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
    if (m) done({ ports: m.slice(1).map(Number) });
  }));
  const exit = once(child, 'close').then(([code]) => ({ code }));
  const first = await Promise.race([up, exit]);
  return { ...first, err: () => err, stop: async () => { child.kill(); await exit; } };
}

/** 명령을 셋씩 함께 돌려 본다 */
async function each(list, check) {
  for (let i = 0; i < list.length; i += 3) await Promise.all(list.slice(i, i + 3).map(check));
}

test('WI-11 ⑨ PEAKET_ENV가 없거나 local·ci가 아니면 명령이 끝 코드 1로 끝나고 폴더와 포트를 쓰지 않는다', async (t) => {
  const dir = join(tempDir(t), 'images');
  await each([{}, { PEAKET_ENV: '' }, { PEAKET_ENV: 'prod' }, { PEAKET_ENV: 'staging' }, { PEAKET_ENV: 'demo' }], async (env) => {
    const r = await run(['0', dir, '0'], env);
    t.after(r.stop);
    assert.equal(r.ports, undefined, `${JSON.stringify(env)}: 떴다`);
    assert.equal(r.code, 1, JSON.stringify(env));
    assert.match(r.err(), /PEAKET_ENV/);
  });
  assert.equal(existsSync(dir), false);
});

test('WI-11 ⑩ 인자가 모자라거나 포트가 틀리면 끝 코드 2로 쓰는 법을 알린다', async (t) => {
  const dir = tempDir(t);
  await each([[], ['0'], ['0', dir], ['0', '', '0'], ['a', dir, '0'], ['0', dir, 'b'], ['65536', dir, '0'], ['0', dir, '65536'], ['-1', dir, '0'], ['0', dir, '1.5']], async (args) => {
    const r = await run(args, { PEAKET_ENV: 'local' });
    t.after(r.stop);
    assert.equal(r.ports, undefined, `${JSON.stringify(args)}: 떴다`);
    assert.equal(r.code, 2, JSON.stringify(args));
    assert.match(r.err(), /쓰는 법/);
  });
});

test('WI-11 ⑪ local과 ci에서는 명령이 두 포트를 함께 연다', async (t) => {
  await core();
  await each(['local', 'ci'], async (PEAKET_ENV) => {
    const r = await run(['0', tempDir(t), '0'], { PEAKET_ENV });
    t.after(r.stop);
    assert.ok(r.ports, `${PEAKET_ENV}: 끝 코드 ${r.code} ${r.err()}`);
    for (const port of r.ports) assert.equal(await reaches('127.0.0.1', port), true, `${PEAKET_ENV} ${port}`);
  });
});

test('WI-11 ⑫ 두 포트 모두 127.0.0.1에만 뜨고, 닫으면 둘 다 닫힌다', async (t) => {
  await core();
  // 확인 방법 자체를 먼저 본다: 모든 주소에 뜬 서버는 127.0.0.2로도 이어진다
  const open = createServer();
  open.listen(0, '0.0.0.0');
  await once(open, 'listening');
  t.after(() => open.close());
  assert.equal(await reaches('127.0.0.2', open.address().port), true, '이 PC에서는 127.0.0.2로 가릴 수 없다');

  const w = await started(t);
  for (const [name, port] of [['gRPC', w.port], ['HTTP', w.httpPort]]) {
    assert.equal(await reaches('127.0.0.1', port), true, name);
    assert.equal(await reaches('127.0.0.2', port), false, `${name}: 127.0.0.1 밖에서도 이어진다`);
  }
  await w.close();
  for (const [name, port] of [['gRPC', w.port], ['HTTP', w.httpPort]]) assert.equal(await reaches('127.0.0.1', port), false, `${name}: 닫은 뒤에도 이어진다`);
});

test('WI-11 ⑬ gRPC 포트를 쓸 수 없으면 거절하고, 먼저 연 이미지 출처도 닫는다', async (t) => {
  await core();
  const [taken, free] = [createServer(), createServer()];
  for (const s of [taken, free]) {
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
  }
  t.after(() => taken.close());
  const httpPort = free.address().port;
  free.close();
  await once(free, 'close');
  await assert.rejects(startLocalImageWorker({ port: taken.address().port, httpPort, dir: tempDir(t), env: { PEAKET_ENV: 'local' }, fallbackPublic: tempDir(t), logger: quiet }));
  assert.equal(await reaches('127.0.0.1', httpPort), false);
});

/* ---------- 처리 ---------- */

async function processing(t) {
  const parts = await core();
  const w = await started(t);
  const client = new parts.GrpcImageProcessing(`127.0.0.1:${w.port}`);
  t.after(() => client.close());
  const store = new parts.LocalFolderImageStore(w.dir);
  /** core-svc처럼 원본을 격리 위치에 두고 처리를 부른다. bytes가 null이면 원본을 두지 않는다 */
  const send = async (bytes, kind = 'PRODUCTION', prefix = 'production') => {
    const imageId = randomUUID();
    const sourceKey = `quarantine/${prefix}/${imageId}`;
    if (bytes) await store.putQuarantine(sourceKey, bytes);
    return { imageId, outcome: await client.process({ sourceKey, kind, timeoutMs: 30_000 }) };
  };
  const picture = (width, height, format = 'png') => parts.sharp({ create: { width, height, channels: 3, background: '#336699' } }).toFormat(format).toBuffer();
  return { ...parts, ...w, store, send, picture };
}

test('WI-11 ⑭ 원본 폭까지의 파생본을 core-svc가 기대하는 키와 형식으로 만들고, 게시하면 이미지 출처가 그대로 내준다', async (t) => {
  const p = await processing(t);
  for (const [width, height, format, widths] of [[1400, 1800, 'jpeg', [320, 640, 960, 1280]], [800, 1000, 'webp', [320, 640]]]) {
    const { imageId, outcome } = await p.send(await p.picture(width, height, format));
    assert.deepEqual([outcome.status, outcome.width, outcome.height], ['ACCEPTED', width, height]);
    const names = widths.flatMap((w) => [`${w}.avif`, `${w}.webp`]);
    assert.deepEqual([...outcome.derivativeKeys].sort(), names.map((name) => `staging/production/${imageId}/${name}`).sort());
    assert.equal(p.derivativeKeysMatch(imageId, outcome.derivativeKeys, outcome.width), true, 'core-svc가 이 키 목록을 받지 않는다');
    for (const name of names) {
      const bytes = await p.store.readStaging(`staging/production/${imageId}/${name}`);
      assert.ok(bytes, `${name}이(가) 준비 위치에 없다`);
      const meta = await p.sharp(bytes).metadata();
      const [target, ext] = name.split('.');
      assert.deepEqual([meta.width, ext === 'avif' ? meta.compression : meta.format], [Number(target), ext === 'avif' ? 'av1' : 'webp'], name);
      // 아직 게시하지 않은 파생본은 내주지 않는다
      const path = `/production/${imageId}/${name}`;
      assert.equal((await ask(p.httpPort, path)).status, 404, `게시 전 ${name}`);
      await p.store.putPublic(path.slice(1), bytes, `image/${ext}`);
      const res = await ask(p.httpPort, path);
      assert.deepEqual([res.status, res.headers['content-type'], res.body.equals(bytes)], [200, `image/${ext}`, true], name);
    }
  }
});

test('WI-11 ⑮ 10MB까지는 받고 1바이트라도 넘으면 TOO_LARGE로 거절한다', async (t) => {
  const p = await processing(t);
  const image = await p.picture(400, 500);
  /** PNG 끝(IEND) 뒤를 빈 바이트로 채워 크기만 맞춘다 */
  const padded = (size) => Buffer.concat([image, Buffer.alloc(size - image.length)]);
  assert.equal((await p.send(padded(MB10))).outcome.status, 'ACCEPTED');
  assert.deepEqual((await p.send(padded(MB10 + 1))).outcome, { status: 'REJECTED', reason: 'TOO_LARGE' });
});

test('WI-11 ⑯ 받는 형식의 이미지가 아니면 UNSUPPORTED_TYPE으로 거절하고 파생본을 두지 않는다', async (t) => {
  const p = await processing(t);
  for (const bytes of [Buffer.from('그림이 아닌 글'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"/>'), await p.picture(900, 900, 'gif')]) {
    const { imageId, outcome } = await p.send(bytes);
    assert.deepEqual(outcome, { status: 'REJECTED', reason: 'UNSUPPORTED_TYPE' });
    assert.equal(existsSync(join(p.dir, 'staging', 'production', imageId)), false);
  }
});

test('WI-11 ⑰ 원본이 없으면 통과시키지 않고 실패로 답하며, 다음 이미지는 그대로 처리한다', async (t) => {
  const p = await processing(t);
  await assert.rejects(p.send(null), { message: /INTERNAL/ });
  assert.equal((await p.send(await p.picture(400, 500))).outcome.status, 'ACCEPTED');
});

/* ---------- 이미지 출처 ---------- */

const WEBP = '320.webp';

test('WI-11 ⑱ 게시된 파생본을 먼저, 없으면 시드 그림을 내주고, 둘 다 없으면 404다', async (t) => {
  await core();
  const seed = tempDir(t);
  const w = await started(t, { fallbackPublic: seed });
  const [both, seeded, neither] = [randomUUID(), randomUUID(), randomUUID()];
  put(w.dir, `public/banner/${both}/${WEBP}`, 'published');
  put(seed, `banner/${both}/${WEBP}`, 'seed-both');
  put(seed, `banner/${seeded}/${WEBP}`, 'seed-only');
  const get = async (id) => {
    const r = await ask(w.httpPort, `/banner/${id}/${WEBP}?v=1`);
    return [r.status, r.body.toString()];
  };
  assert.deepEqual([await get(both), await get(seeded), await get(neither)], [[200, 'published'], [200, 'seed-only'], [404, '']]);
});

test('WI-11 ⑲ 따로 정하지 않으면 시드 그림은 apps/web/public의 것이다', async (t) => {
  await core();
  const w = await started(t, { fallbackPublic: undefined });
  const path = 'banner/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1/320.avif';
  const res = await ask(w.httpPort, `/${path}`);
  assert.deepEqual([res.status, res.headers['content-type']], [200, 'image/avif']);
  assert.ok(res.body.equals(readFileSync(join(REPO, 'apps/web/public', path))));
});

test('WI-11 ⑳ GET과 HEAD만 받고, HEAD는 같은 머리에 본문이 없으며, 형식과 nosniff를 단다', async (t) => {
  await core();
  const w = await started(t);
  const id = randomUUID();
  for (const ext of ['avif', 'webp']) {
    put(w.dir, `public/production/${id}/640.${ext}`, 'bytes');
    const path = `/production/${id}/640.${ext}`;
    const [get, head] = [await ask(w.httpPort, path), await ask(w.httpPort, path, 'HEAD')];
    for (const r of [get, head]) assert.deepEqual([r.status, r.headers['content-type'], r.headers['content-length'], r.headers['x-content-type-options']], [200, `image/${ext}`, '5', 'nosniff'], ext);
    assert.deepEqual([get.body.toString(), head.body.length], ['bytes', 0]);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const r = await ask(w.httpPort, path, method);
      assert.deepEqual([r.status, r.headers.allow, r.headers['x-content-type-options'], r.body.length], [405, 'GET, HEAD', 'nosniff', 0], method);
    }
  }
  assert.equal(readFileSync(join(w.dir, `public/production/${id}/640.webp`), 'utf8'), 'bytes', '다른 메서드가 파일을 바꿨다');
});

test('WI-11 ㉑ 원본·준비 위치·폴더 밖·정한 꼴이 아닌 파일은 실제로 있어도 404이고 내용이 새지 않는다', async (t) => {
  await core();
  const outer = tempDir(t);
  const dir = join(outer, 'images');
  const seed = join(outer, 'seed');
  const w = await started(t, { dir, fallbackPublic: seed });
  const id = randomUUID();
  const SECRET = 'must-not-leak';
  const hidden = [`quarantine/production/${id}`, `quarantine/production/${randomUUID()}/${WEBP}`, `staging/production/${id}/${WEBP}`, `production/${id}/${WEBP}`];
  const odd = [`production/${id}/original.webp`, `production/${id}/321.webp`, `production/${id}/320.png`, `production/${id}/320.svg`, `production/${id}/320.html`, `production/${id}/${WEBP}.txt`, `other/${id}/${WEBP}`, 'favicon.ico', 'production/not-a-uuid/320.webp'];
  for (const key of hidden) put(dir, key, SECRET);
  for (const root of [join(dir, 'public'), seed]) for (const key of odd) put(root, key, SECRET);
  put(outer, `production/${id}/${WEBP}`, SECRET);
  put(dir, `public/production/${id}/${WEBP}`, 'published');

  const inside = `production/${id}`;
  const climbs = ['../', '..%2f', '..%2F', '%2e%2e/', '%2e%2e%2f', '..\\', '..%5c', '..%5C', '%2e%2e%5c'];
  const paths = [
    ...hidden.slice(0, 3).map((key) => `/${key}`),
    ...odd.map((key) => `/${key}`),
    // 폴더의 뿌리(원본·준비 위치)와 폴더 밖으로 거슬러 가기
    ...climbs.flatMap((up) => [...hidden.map((key) => `/${up}${key}`), `/${up}${up}${inside}/${WEBP}`, `/${inside}/${up.repeat(3)}staging/${inside}/${WEBP}`]),
    // 게시된 파일이라도 정한 꼴이 아닌 주소로는 내주지 않는다
    ...[`/public/${inside}/${WEBP}`, `//${inside}/${WEBP}`, `/${inside}//${WEBP}`, `/${inside}/${WEBP}/`, `/${inside}%2f${WEBP}`, `/${inside}%5c${WEBP}`, `/${inside}/${WEBP}%00`, `/${inside}/`, '/'],
  ];
  for (const path of paths) {
    const r = await ask(w.httpPort, path);
    assert.deepEqual([r.status, r.body.toString(), r.headers['x-content-type-options']], [404, '', 'nosniff'], path);
  }
  // 막힌 까닭이 파일이 없어서가 아님을 같은 폴더의 게시된 파일로 확인한다
  assert.equal((await ask(w.httpPort, `/${inside}/${WEBP}`)).body.toString(), 'published');
});

/* ---------- 개발 서버 배선 ---------- */

test('WI-11 ㉒ 개발 서버는 core-svc·웹 CSP·대역에 같은 폴더와 포트를 넘긴다', () => {
  // dev-stack.mjs는 가져오기만 해도 명령이 돌아(Docker를 부른다), 그 값의 식만 떼어 계산한다
  const code = readFileSync(join(REPO, 'tools/local/dev-stack.mjs'), 'utf8');
  const pick = (re, what, from = code) => {
    const found = [...from.matchAll(re)];
    assert.equal(found.length, 1, `${what}이(가) 하나가 아니다(${found.length}개)`);
    return found[0][1];
  };
  const calc = (expr, scope) => new Function(...Object.keys(scope), `return (${expr});`)(...Object.values(scope));
  const block = (name) => pick(new RegExp(`\\n    const ${name} = \\{\\n([\\s\\S]*?)\\n    \\};`, 'g'), `${name} 환경 값`);
  const P = calc(pick(/const P = Object\.freeze\((\{[\s\S]*?\n\})\);/g, '포트 표'), {});
  const scope = { P, ROOT: 'ROOT', DEV: 'DEV', join: (...parts) => parts.join('/'), IMAGE_ORIGIN: calc(pick(/const IMAGE_ORIGIN = (.*);/g, 'IMAGE_ORIGIN'), { P }) };

  const core = block('core');
  const env = Object.fromEntries(['PEAKET_IMAGE_GRPC_URL', 'PEAKET_IMAGE_STORE_DIR', 'PEAKET_IMAGE_BASE_URL'].map((k) => [k, calc(pick(new RegExp(`\\n +${k}: (.*),`, 'g'), k, core), scope)]));
  const csp = JSON.parse(calc(pick(/PEAKET_CSP_ORIGINS: (JSON\.stringify\(\{[\s\S]*?\}\)),/g, '웹 CSP 출처', block('web')), scope));

  const calls = [];
  calc(pick(/(start\(`\$\{name\}-image-worker`.*\)),/g, '대역 띄우기'), { ...scope, name: 'core-svc', process: { execPath: 'node' }, env, start: (...a) => calls.push(a) });
  const [[, cmd, [script, grpcPort, dir, httpPort, ...more], options]] = calls;

  assert.deepEqual([cmd, script, more], ['node', 'ROOT/tools/local/local-image-worker.mjs', []]);
  assert.equal(options.env.PEAKET_ENV, 'local');
  assert.equal(env.PEAKET_IMAGE_GRPC_URL, `127.0.0.1:${grpcPort}`);
  assert.equal(dir, env.PEAKET_IMAGE_STORE_DIR);
  assert.equal(env.PEAKET_IMAGE_BASE_URL, `http://127.0.0.1:${httpPort}`);
  assert.equal(csp.img, env.PEAKET_IMAGE_BASE_URL);
  assert.equal(new Set(Object.values(P)).size, Object.values(P).length, '포트 표에 겹친 포트가 있다');
});
