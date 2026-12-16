// 힙 스냅숏 셋(처음 → 다른 화면 → 처음으로 돌아옴)을 memlab으로 견줘, 돌아온 뒤에도 남은 누수 묶음을 센다(FE-T27, docs/devops.md §4.4 '메모리 누수 찾기 도구').
// 브라우저는 띄우지 않는다. 스냅숏은 tools/web-checks/console-soak이 찍는다.
// 쓰는 법: node find-leaks.mjs --baseline <파일> --target <파일> --final <파일> --out <JSON>
// 끝 코드: 0 견줌(누수가 있어도 0. 판정은 부르는 쪽이 한다), 1 인자가 틀렸거나 스냅숏을 읽지 못함(JSON을 쓰지 않는다)
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const NAMES = ['baseline', 'target', 'final', 'out'];
const SNAPSHOTS = ['baseline', 'target', 'final'];

/** 인자를 읽고 스냅숏 파일이 있는지 본다. 틀리면 던진다 */
function readArgs() {
  const { values } = parseArgs({ strict: true, options: Object.fromEntries(NAMES.map((n) => [n, { type: 'string' }])) });
  const missing = NAMES.filter((n) => !values[n]);
  if (missing.length > 0) throw new Error(`인자가 빠졌다: ${missing.map((n) => `--${n}`).join(', ')}`);
  for (const name of SNAPSHOTS) {
    const stat = statSync(values[name], { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size === 0) throw new Error(`--${name} 스냅숏이 없거나 비었다: ${values[name]}`);
  }
  return values;
}

async function main() {
  const { baseline, target, final, out } = readArgs();
  const workDir = mkdtempSync(join(tmpdir(), 'peaket-memlab-'));
  // memlab 2.0.5는 깨진 파일을 만나면 던지지 않고 프로세스를 바로 끝낸다. catch와 finally가 돌지 않으므로
  // 까닭 남기기와 임시 폴더 지우기는 끝날 때 도는 처리기에 둔다
  let finished = false;
  process.on('exit', () => {
    rmSync(workDir, { recursive: true, force: true });
    if (finished) return;
    process.exitCode = 1;
    console.error(`memlab이 스냅숏을 견주지 못하고 끝났다(깨진 파일일 수 있다): ${[baseline, target, final].join(', ')}`);
  });
  const { findLeaksBySnapshotFilePaths } = (await import('@memlab/api')).default;
  const found = await findLeaksBySnapshotFilePaths(baseline, target, final, { workDir });
  writeFileSync(out, `${JSON.stringify({ leaks: found.length, traces: found.map((trace) => JSON.stringify(trace, null, 1)) }, null, 2)}\n`);
  finished = true;
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exitCode = 1;
});
