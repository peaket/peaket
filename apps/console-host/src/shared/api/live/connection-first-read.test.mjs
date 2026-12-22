// 처음 열 때 콘솔을 열기 전부터 있던 승인 대기를 명령 REST로 읽고, 첫 읽기가 실패하면 모르는 채로 두었다가 흐름이 열릴 때 다시 읽는다.
// 늘 여는 흐름은 지금 번호부터 보내므로 이 읽기가 없으면 '내 승인 대기 0'이 거짓이 된다(ADR-0100 결정 1·2, d5 §3.3).
import { register } from 'node:module';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeOpsApi, drain, json } from './live.test.fakes.mjs';

register('./live.test.resolve.mjs', import.meta.url);
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

test('SCR-029 처음 열 때 있던 승인 대기를 세고, 읽지 못한 경보·승인은 0이 아니라 모름으로 두었다가 다시 붙을 때 읽는다', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  mock.method(Math, 'random', () => 0);
  const api = fakeOpsApi();
  let up = false;
  const down = () => json(503, { type: 'about:blank', title: 'x', status: 503 });
  api.on('GET', '/v1/ops/alerts', () => (up ? json(200, { items: [], seq: 1 }) : down()));
  api.on('GET', '/v1/ops/commands', () => (up ? json(200, { items: [{ commandId: 'c1', type: 'SALE_RESUME', state: 'PENDING_APPROVAL', canApprove: true }, { commandId: 'c2', type: 'SALE_RESUME', state: 'PENDING_APPROVAL', canApprove: false }], nextCursor: null }) : down()));
  api.on('POST', '/v1/ops/auth/access-tokens', () => json(200, {}));
  api.install();
  const c = await import('./connection.ts');
  const { hostStore } = await import('../../model/live-host.ts');
  try {
    c.startLive({ origin: 'https://ops-api.test', screen: 'dashboard', onUnauthorized: () => assert.fail('로그인으로 가면 안 된다') });
    // 생성 클라이언트가 503을 다시 시도할 수 있어 시계를 넉넉히 돌린다
    for (let i = 0; i < 20; i += 1) {
      await drain();
      mock.timers.tick(1_000);
    }
    const s0 = hostStore.getState();
    assert.deepEqual([s0.alertsKnown, s0.commands.known], [false, false], '실패한 읽기를 0건으로 여긴다');
    up = true;
    api.live().at(-1).stream.end();
    for (let i = 0; i < 40; i += 1) {
      await drain();
      mock.timers.tick(1_000);
    }
    const s1 = hostStore.getState();
    assert.deepEqual([s1.alertsKnown, s1.commands.known], [true, true], '다시 붙은 뒤에도 읽지 않았다');
    assert.deepEqual(s1.commands.pending.map((p) => p.commandId), ['c1'], '내가 승인할 수 있는 것만 센다');
  } finally {
    c.stopLive();
    mock.timers.reset();
    mock.restoreAll();
  }
});
