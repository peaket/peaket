// FE-T27 ⑧-11 관제 대역의 하트비트 시험. 15초를 기다리지 않으려고 타이머만 가짜로 바꾸고, 연결은 실제 HTTP다.
// 다른 시험의 연결이 닫히는 순간과 섞이면 진짜 타이머를 가짜로 지우게 되어, 프로세스가 따로인 이 파일에 하나만 둔다.
// real-time: 실제 포트로 본다. FE-T27
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { startOpsStream } from './ops-stream.mjs';
import { openSse } from './soak.test.fixtures.mjs';

test('FE-T27 ⑧-11 늘 여는 흐름은 자동 제어 상태 하나를 보내고, 조용할 때 15초마다 하트비트를 보낸다', { timeout: 30_000 }, async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let ops;
  let live;
  try {
    ops = await startOpsStream();
    live = await openSse(`${ops.origin}/v1/ops/live`);
    // 가짜 시계라 until의 타이머가 돌지 않는다. 사건 고리를 한 바퀴씩 돌려 기다린다
    const turns = async (check) => {
      for (let i = 0; i < 20_000 && !check(); i += 1) await new Promise((resolve) => setImmediate(resolve));
      return check();
    };
    assert.ok(await turns(() => live.of('control').length === 1), '자동 제어 상태');
    const before = live.comments.length;
    mock.timers.tick(14_999);
    await turns(() => live.comments.length > before);
    assert.equal(live.comments.length, before);
    mock.timers.tick(1);
    assert.ok(await turns(() => live.comments.length === before + 1), '15초 뒤 하트비트');
    mock.timers.tick(15_000);
    assert.ok(await turns(() => live.comments.length === before + 2), '30초 뒤 하트비트');
    assert.equal(live.of('control').length, 1);
  } finally {
    live?.close();
    await ops?.close();
    mock.timers.reset();
  }
});
