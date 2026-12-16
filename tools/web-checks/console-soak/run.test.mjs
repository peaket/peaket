// FE-T27 ⑪ 명령줄 시험. 인자가 틀리면 무대를 띄우지 않고 끝 코드 2로 끝난다(길이를 바꾸는 인자도 모르는 인자다).
// real-time: 끝 코드는 실제 프로세스로만 볼 수 있다. 브라우저와 서버는 띄우지 않는다. FE-T27
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = fileURLToPath(new URL('./run.mjs', import.meta.url));

test('FE-T27 ⑪ 모르는 인자·값·빠진 인자는 끝 코드 2이고 까닭을 알리며 결과 폴더를 만들지 않는다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fe-t27-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = join(root, 'out');
  for (const [args, reason] of [
    [[], /--target/],
    [['--target', 'console'], /--mode/],
    [['--mode', 'smoke'], /--target/],
    [['--target', 'fan', '--mode', 'smoke'], /--target|fan/],
    [['--target', 'console', '--mode', 'quick'], /--mode|quick/],
    [['--target', 'console', '--mode'], /--mode/],
    [['--target', 'console', '--mode', 'full', '--duration', '60000'], /--duration/],
    [['--target', 'console', '--mode', 'smoke', 'extra'], /extra/],
  ]) {
    const r = spawnSync(process.execPath, [RUN, '--out', out, ...args], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 2, `${args.join(' ')}\n${r.stderr}`);
    assert.match(r.stderr, reason, args.join(' '));
    assert.equal(existsSync(out), false, args.join(' '));
  }
});
