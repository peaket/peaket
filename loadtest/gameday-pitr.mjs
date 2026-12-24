#!/usr/bin/env node
// 시점 복원 연습(OPS-490 R-PITR). 쓰는 법: node loadtest/gameday-pitr.mjs [--run-id <ID>] [--out <폴더>] | --cleanup <ID>
// Docker 잠금을 먼저 잡는다. 통과 0, 미달 1, 판정 못 함 2로 끝난다. 결과는 <out>/pitr-run.json이다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanupPitr, dockerRunner, runPitr } from './runner/gameday-pitr.mjs';

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const i = args.indexOf(flag);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) throw new Error(`${flag}에는 값이 필요하다`);
  return v;
};
const cleanup = valueOf('--cleanup');
if (cleanup) {
  const r = cleanupPitr(dockerRunner(), cleanup);
  console.log(JSON.stringify(r));
  process.exit(r.cleaned ? 0 : 3);
}
const runId = valueOf('--run-id') ?? `r${Date.now().toString(36)}`;
const outDir = resolve(valueOf('--out') ?? join('.cache', 'peaket-gameday', `pitr-${runId}`));
// Ctrl+C로 끊어도 만든 것을 지운다
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => {
    console.error(JSON.stringify(cleanupPitr(dockerRunner(), runId)));
    process.exit(130);
  });
}
const result = await runPitr({ runId, log: (s) => console.log(`- ${s}`) });
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'pitr-run.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(`판정: ${result.verdict}${result.reasons.length ? ` (${result.reasons.join('; ')})` : ''}, 복원 ${result.restoreSec ?? '-'}초, ${join(outDir, 'pitr-run.json')}`);
process.exit(result.verdict === '통과' ? 0 : result.verdict === '미달' ? 1 : 2);
