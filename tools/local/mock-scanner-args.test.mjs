// LCH-150 T1 모의 악성 코드 검사기의 watch 간격 인자 시험(계획 docs/review/plans/LCH-150-demo-2026-12-16.md 공개 인터페이스).
// Docker·moto 없이 인자 해석만 본다. 실제 moto 스캔은 mock-scanner.test.mjs가 본다.
// 실행(저장소 뿌리): node --test tools/local/mock-scanner-args.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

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
