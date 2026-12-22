import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { watchSource } from './source-watch.mjs';

/** 감시를 켠 채 act를 하고 알림 수를 센다. want를 주면 그 수가 될 때까지, 아니면 settleMs 동안 본다 */
async function changesAfter(act, { want, settleMs = 1_500 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-watch-'));
  mkdirSync(join(dir, 'sub'));
  const file = join(dir, 'sub', 'a.ts');
  writeFileSync(file, 'const a = 1;\n');
  // 마지막으로 읽은 시각은 한 시간쯤 지나야 다시 적힌다. 옛 파일로 만들어 그 상황을 재현한다
  const old = new Date(Date.now() - 5 * 3_600_000);
  utimesSync(file, old, old);
  await sleep(200);
  let n = 0;
  const w = watchSource(dir, () => (n += 1), { quietMs: 50 });
  try {
    await sleep(200);
    act(file, dir);
    const end = Date.now() + (want ? 5_000 : settleMs);
    while (Date.now() < end && n !== want) await sleep(20);
    if (want) await sleep(300);
    return n;
  } finally {
    w.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('소스를 읽기만 하면 알리지 않는다', async () => {
  assert.equal(await changesAfter((f) => readFileSync(f)), 0);
});
test('고치면 한 번 알린다', async () => {
  assert.equal(await changesAfter((f) => writeFileSync(f, 'const a = 2;\n'), { want: 1 }), 1);
});
test('더하기·지우기·이름 바꾸기도 알린다', async () => {
  assert.equal(await changesAfter((_, d) => writeFileSync(join(d, 'b.ts'), ''), { want: 1 }), 1);
  assert.equal(await changesAfter((f) => rmSync(f), { want: 1 }), 1);
  assert.equal(await changesAfter((f, d) => renameSync(f, join(d, 'c.ts')), { want: 1 }), 1);
});
