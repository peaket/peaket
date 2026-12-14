// F-08-9-tools-2026-12-14(HOT-480, P-T1): 진짜 Toxiproxy에 주입기가 지연·시간 초과·끊김을 걸고 푸는지 본다.
// 2차 측정은 켜고 끄는 감시기가 로그를 못 읽어 셋이 한 번도 걸리지 않았는데 결제 시험은 그대로 돌았다.
// 정본: docs/verification.md §2.5 '구성'(판 v2.13.0, 루프백, 토큰), docs/features/payment.md P-T1. 계획: docs/review/plans/F-08-9-tools-2026-12-14.md §5.2 F089T-6.
// 이미지를 루프백 포트로 띄우고 이 시험이 띄운 HTTP 서버 앞에 둔다. Docker가 없으면 건너뛰고(v1.test.mjs와 같은 법) CI loadtest-check에서는 늘 돈다.
// 실행(저장소 뿌리): node --test loadtest/test/f089-toxiproxy.test.mjs
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { need, TOXIC_PLAN } from './fixtures/f089/world.mjs';

const IMAGE = 'ghcr.io/shopify/toxiproxy:2.13.0';
const DOCKER_ENV = { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' };
const docker = (args, timeout = 60_000, env = {}) => execFileSync('docker', args, { encoding: 'utf8', env: { ...DOCKER_ENV, ...env }, timeout, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
let SKIP = false;
try {
  docker(['version', '--format', '{{.Server.Version}}']);
} catch (e) {
  SKIP = `Docker가 없어 Toxiproxy 확인을 건너뛴다(${e.code ?? e.status})`;
}
const PROXY = 'pg-simulator';

describe('F089T-6 실제 Toxiproxy', { skip: SKIP }, () => {
  // 토큰은 실행마다 새로 만들고 명령 줄이 아니라 환경 값으로 넘긴다
  const token = randomBytes(24).toString('hex');
  const s = { requests: 0 };

  before(async () => {
    s.server = createServer((_req, res) => {
      s.requests += 1;
      res.end('ok');
    });
    await new Promise((r) => s.server.listen(0, '0.0.0.0', r));
    s.id = docker(['run', '-d', '--rm', '--add-host=host.docker.internal:host-gateway', '-p', '127.0.0.1:0:8474', '-p', '127.0.0.1:0:18080', '-e', 'TOXIPROXY_AUTH_TOKEN', IMAGE, '-host', '0.0.0.0', '-port', '8474'], 300_000, { TOXIPROXY_AUTH_TOKEN: token });
    const port = (p) => docker(['port', s.id, String(p)]).split('\n')[0].split(':').at(-1);
    s.control = `http://127.0.0.1:${port(8474)}`;
    s.data = `http://127.0.0.1:${port(18080)}/`;
    const api = (path, o = {}) => fetch(`${s.control}${path}`, { ...o, headers: { authorization: `Bearer ${token}`, ...(o.headers ?? {}) } });
    s.api = api;
    const end = Date.now() + 30_000;
    for (;;) {
      const ok = await api('/version').then((r) => r.ok, () => false);
      if (ok) break;
      if (Date.now() > end) throw new Error('Toxiproxy 제어 API가 30초 안에 답하지 않았다');
      await new Promise((r) => setTimeout(r, 200));
    }
    const made = await api('/proxies', { method: 'POST', body: JSON.stringify({ name: PROXY, listen: '0.0.0.0:18080', upstream: `host.docker.internal:${s.server.address().port}`, enabled: true }) });
    assert.equal(made.status, 201, await made.text());
    assert.equal(await (await fetch(s.data)).text(), 'ok', '장애가 없으면 그대로 지나간다');
  });
  after(() => {
    s.server?.closeAllConnections();
    s.server?.close();
    if (s.id) docker(['rm', '-f', '-v', s.id]);
  });

  const toxics = async () => (await (await s.api(`/proxies/${PROXY}/toxics`)).json()).length;
  const deps = async (o = {}) => {
    const { toxicDeps } = await need('runner/fault-injector.mjs', 'toxicDeps');
    return { now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), ...toxicDeps({ control: s.control, token, proxy: PROXY, probeUrl: s.data, ...o }) };
  };
  /** 걸어 둔 시간만 줄인다(P-T1의 10초 대신 1초) */
  const faults = TOXIC_PLAN.map((f) => ({ ...f, durationSeconds: 1 }));

  test('F089T-6 ① P-T1 실제 Toxiproxy가 지연·시간 초과·끊김을 걸고 푼다', async () => {
    const { injectFault, judgeInjection } = await need('runner/fault-injector.mjs', 'injectFault', 'judgeInjection');
    const records = [];
    for (const fault of faults) {
      const r = await injectFault(fault, await deps());
      assert.equal(r.applied, true, `${fault.kind}: ${r.evidence}`);
      assert.equal(await toxics(), 0, `${fault.kind}: 장애를 풀지 않았다`);
      assert.equal(await (await fetch(s.data)).text(), 'ok', `${fault.kind}: 푼 뒤에도 정상 응답이 아니다`);
      records.push(r);
    }
    assert.deepEqual(judgeInjection(records, faults), { ok: true, problems: [] });
    assert.ok(records[0].proof.during.ok && records[0].proof.during.ms >= 700, JSON.stringify(records[0].proof.during));
    assert.deepEqual(records.slice(1).map((r) => r.proof.during.ok), [false, false]);
  });

  test('F089T-6 ② 중계기를 지나지 않는 길이나 틀린 토큰이면 걸렸다고 하지 않는다', async () => {
    const { injectFault } = await need('runner/fault-injector.mjs', 'injectFault');
    const direct = `http://127.0.0.1:${s.server.address().port}/`;
    for (const fault of faults) {
      const seen = s.requests;
      assert.equal((await injectFault(fault, await deps({ probeUrl: direct }))).applied, false, `${fault.kind}: 확인 요청이 중계기를 지나지 않았다`);
      assert.ok(s.requests > seen, '확인 요청을 보내지 않았다');
      assert.equal((await injectFault(fault, await deps({ token: 'wrong-token-0000' }))).applied, false, `${fault.kind}: 틀린 토큰`);
      assert.equal(await toxics(), 0, `${fault.kind}: 장애가 남았다`);
    }
  });
});
