// F-01-8 하루 사본의 Object Lock 통합 시험(T3, OPS-070). Docker가 필요하다.
// moto 5.2.5 S3로 버킷 잠금(COMPLIANCE)과 실제 tools/local/access-log-jobs.mjs --copy를 확인하고,
// 잠긴 객체의 DELETE가 403으로 거절되는지 본다. 실제 AWS S3는 T4다.
// 실행(저장소 뿌리): node --test deploy/platform/observability/access-log/test/object-lock.int.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const CLI = join(REPO, 'tools', 'local', 'access-log-jobs.mjs');
const MOTO = 'motoserver/moto:5.2.5';

function docker(args, opts = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`docker ${args[0]} 실패: ${r.stderr || r.stdout}`);
  return String(r.stdout).trim();
}
function listen(handler) {
  return new Promise((ok) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}
function bodyOf(req) {
  return new Promise((ok) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks)));
  });
}
function runCli(args) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: REPO });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (err += c));
    child.on('close', (code) => ok({ code, out, err }));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('OPS-070 T3 하루 사본은 Object Lock 준수 모드로 올라가고 잠긴 객체 삭제를 거절한다(moto)', async () => {
  docker(['version', '--format', '{{.Server.Version}}']);
  let moto = '';
  const bucketName = `peaket-access-log-copy-${Math.random().toString(36).slice(2, 10)}`;
  const parquet = Buffer.from('PAR1-object-lock-int');
  const ch = await listen(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams.get('query') ?? (await bodyOf(req)).toString();
    if (q.includes('FORMAT Parquet')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(parquet);
      return;
    }
    if (/SELECT count\(\)/.test(q)) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('1');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('0');
  });
  try {
    moto = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO]);
    const mapped = docker(['port', moto, '5000/tcp']).split('\n')[0];
    const port = mapped.slice(mapped.lastIndexOf(':') + 1);
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        const r = await fetch(`${base}/`);
        if (r.status < 500) break;
      } catch (e) {
        if (Date.now() > deadline) throw e;
      }
      await sleep(250);
    }
    const create = await fetch(`${base}/${bucketName}`, { method: 'PUT', headers: { 'x-amz-bucket-object-lock-enabled': 'true' } });
    assert.equal(create.status, 200, `버킷 생성: ${await create.text()}`);
    const lock = await (await fetch(`${base}/${bucketName}?object-lock`)).text();
    assert.match(lock, /<ObjectLockEnabled>Enabled<\/ObjectLockEnabled>/);

    const copy = await runCli([
      '--copy', '--date', '2026-11-24',
      '--clickhouse', ch.base,
      '--bucket', `${base}/${bucketName}`,
    ]);
    assert.equal(copy.code, 0, `${copy.out}\n${copy.err}`);

    const key = 'access_log/2026-11-24.parquet';
    // moto 5.2.5는 Object Lock 머리가 붙은 PUT의 본문을 빈 값으로 저장한다(2026-12-02 확인).
    // 그래서 객체 바이트 왕복 대신 CLI가 돌려준 앵커(SHA-256·보존)과 삭제 거절을 본다.
    const copied = JSON.parse(copy.out);
    assert.equal(copied.fileSha256, createHash('sha256').update(parquet).digest('hex'));
    assert.match(String(copied.retentionUntil), /^\d{4}-\d{2}-\d{2}T/);
    const deleted = await fetch(`${base}/${bucketName}/${key}`, { method: 'DELETE' });
    assert.equal(deleted.status, 403, `잠긴 객체 삭제는 거절되어야 한다: ${deleted.status}`);
  } finally {
    ch.server.close();
    if (moto) {
      try {
        docker(['rm', '-f', '-v', moto]);
      } catch {
        // 이미 지워졌으면 그대로 둔다.
      }
    }
  }
});
