// LCH-150 T1 모의 악성 코드 검사기의 watch 간격 인자 시험(계획 docs/review/plans/LCH-150-demo-2026-12-16.md 공개 인터페이스).
// Docker·moto 없이 인자 해석만 본다. 실제 moto 스캔은 mock-scanner.test.mjs가 본다.
// 실행(저장소 뿌리): node --test tools/local/mock-scanner-args.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const load = () => import('./mock-malware-scanner.mjs');

test('LCH150 ⑨ 모의 스캐너 인자는 기본 once·watch 간격 1000ms이고 --interval-ms로 양의 정수를 받는다', async () => {
  const mod = await load();
  assert.equal(typeof mod.parseScannerArgs, 'function', 'mock-malware-scanner.mjs에 parseScannerArgs가 없다');
  const parse = mod.parseScannerArgs;
  const base = ['--endpoint', 'http://aws.peaket-local.svc.cluster.local:5000', '--bucket', 'peaket-image'];
  assert.deepEqual(parse(base), { once: true, watch: false, endpoint: 'http://aws.peaket-local.svc.cluster.local:5000', bucket: 'peaket-image', intervalMs: 1000 }, '인자 없으면 once이고 기본 간격은 1000ms');
  assert.deepEqual(parse(['--watch', ...base]), { once: false, watch: true, endpoint: 'http://aws.peaket-local.svc.cluster.local:5000', bucket: 'peaket-image', intervalMs: 1000 }, '--watch 기본 간격 1000ms');
  assert.deepEqual(parse(['--watch', '--interval-ms', '100', ...base]), { once: false, watch: true, endpoint: 'http://aws.peaket-local.svc.cluster.local:5000', bucket: 'peaket-image', intervalMs: 100 }, '--interval-ms 100');
  assert.deepEqual(parse(['--once', '--interval-ms', '1', ...base]).intervalMs, 1, '간격 1ms 경계');
  assert.equal(parse(['--watch', '--interval-ms', '600000', ...base]).intervalMs, 600000, '큰 간격도 받는다');
});

test('LCH150 ⑨ 모의 스캐너 인자는 0·음수·소수 간격과 모르는 인자·필수값 누락을 거절한다', async () => {
  const mod = await load();
  assert.equal(typeof mod.parseScannerArgs, 'function', 'mock-malware-scanner.mjs에 parseScannerArgs가 없다');
  const parse = mod.parseScannerArgs;
  const base = ['--endpoint', 'http://127.0.0.1:5000', '--bucket', 'peaket'];
  for (const bad of ['0', '-1', '1.5', 'abc', '', '1e3', ' 10']) {
    assert.throws(() => parse(['--watch', '--interval-ms', bad, ...base]), /간격|interval/i, `--interval-ms ${JSON.stringify(bad)}를 받았다`);
  }
  assert.throws(() => parse(['--watch', '--interval-ms', ...base]), /간격|interval|필요/i, '--interval-ms 값이 없다');
  assert.throws(() => parse(['--watch', '--interval-ms', '100', ...base, '--bogus']), /모르는 인자/, '모르는 인자');
  assert.throws(() => parse(['--bucket', 'peaket']), /--endpoint/, '--endpoint 누락');
  assert.throws(() => parse(['--endpoint', 'http://127.0.0.1:5000']), /--bucket/, '--bucket 누락');
});

test('LCH150 ⑩ 모의 스캐너 진입점 판정은 ConfigMap 심링크 경로와 실제 경로가 달라도 직접 실행을 알아본다', async () => {
  const mod = await load();
  assert.equal(typeof mod.isEntryPoint, 'function', 'mock-malware-scanner.mjs에 isEntryPoint가 없다');
  const base = process.platform === 'win32' ? 'C:\\scripts' : '/scripts';
  const link = path.join(base, 'mock-malware-scanner.mjs');
  const realPath = path.join(base, '..2026_12_16_05_24_29.3833913286', 'mock-malware-scanner.mjs');
  const real = (p) => (path.normalize(p) === path.normalize(link) ? realPath : path.normalize(p));
  const actual = pathToFileURL(realPath).href;
  assert.equal(mod.isEntryPoint(link, actual, real), true, 'ConfigMap 심링크 경로도 직접 실행이다');
  assert.equal(mod.isEntryPoint(undefined, actual, real), false, 'argv[1]이 없으면 직접 실행이 아니다');
  assert.equal(mod.isEntryPoint(path.join(base, 'other.mjs'), actual, real), false, '다른 파일이면 직접 실행이 아니다');
  assert.equal(mod.isEntryPoint(link, actual, () => { throw new Error('ENOENT'); }), false, '경로를 풀 수 없으면 거짓이다');
});

test('LCH150-T2 ⑨ [F-07-10] 목록을 읽은 뒤 지워진 원본(404)은 건너뛰고 나머지를 검사하며, 다른 읽기 실패는 오류다', async (t) => {
  const { scanOnce } = await load();
  let goneStatus = 404;
  const tagged = [];
  const s3 = createServer((req, res) => {
    const url = new URL(req.url, 'http://s3');
    if (url.searchParams.has('list-type')) return res.end('<Key>quarantine/review/gone</Key><Key>quarantine/review/here</Key>');
    if (url.searchParams.has('tagging')) return res.writeHead(url.pathname.endsWith('/gone') ? 404 : 200).end('<TagSet></TagSet>');
    if (req.method === 'PUT') tagged.push([url.pathname, req.headers['x-amz-tagging']]);
    res.writeHead(url.pathname.endsWith('/gone') ? goneStatus : 200).end('x');
  });
  await new Promise((r) => s3.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { s3.closeAllConnections(); s3.close(r); }));
  const o = { endpoint: `http://127.0.0.1:${s3.address().port}`, bucket: 'peaket' };
  assert.deepEqual(await scanOnce(o), { tagged: 1 });
  assert.deepEqual(tagged, [['/peaket/quarantine/review/here', 'GuardDutyMalwareScanStatus=NO_THREATS_FOUND']]);
  goneStatus = 500;
  await assert.rejects(scanOnce(o), /객체 읽기 실패 500/);
});
