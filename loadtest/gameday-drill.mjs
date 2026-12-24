#!/usr/bin/env node
// Game Day 훈련 실행(계획 docs/review/plans/GAMEDAY-prep-2026-12-24.md, 사용법 loadtest/README.md 'Game Day 훈련 돌리기').
//   node loadtest/gameday-drill.mjs list
//   node loadtest/gameday-drill.mjs check      --drill G-23-redis --lock <잠금 이름>    읽기만 한다
//   node loadtest/gameday-drill.mjs run        --drill G-23-redis --lock <잠금 이름> [--out <폴더>]
//   node loadtest/gameday-drill.mjs restore    --stage v1|demo --lock <잠금 이름>        죽은 훈련을 되돌린다
//   node loadtest/gameday-drill.mjs stage-up   --stage v1|demo --lock <잠금 이름>        경보 규칙과 알림 길을 세운다. v1은 합본도 역할별로 나눈다
//   node loadtest/gameday-drill.mjs stage-down --stage v1|demo --lock <잠금 이름>        처음 꼴로 되돌린다
// 끝 코드: 통과 0, 미달 1, 판정 못 함·무효 2, 되돌리지 못함 3, 쓰는 법·대상 확인 오류 64
// 접속 설정과 kubectl은 PEAKET_TOOLS_DIR(기본 .cache/peaket-tools)에 이미 있는 것만 쓴다. 내려받지 않는다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_ROOT, ensureTool } from '../tools/local/tools.mjs';
import { DRILLS, drillOf } from './runner/gameday-drills.mjs';
import { alertingUp } from './runner/gameday-alerting.mjs';
import { ENGINE_DEFAULTS, openJournal, runDrill } from './runner/gameday-engine.mjs';
import { createKube, STAGES } from './runner/gameday-kube.mjs';
import { stageUp } from './runner/gameday-stage.mjs';

const EXIT = { 통과: 0, 미달: 1, '판정 못 함': 2, 무효: 2 };
const [command, ...rest] = process.argv.slice(2);
const flags = {};
for (let i = 0; i < rest.length; i += 2) {
  const key = rest[i]?.replace(/^--/, '');
  if (!['drill', 'stage', 'lock', 'out'].includes(key) || rest[i + 1] === undefined || rest[i + 1].startsWith('--')) die(`모르는 인자이거나 값이 없다: ${rest[i]}`);
  flags[key] = rest[i + 1];
}
function die(message) {
  console.error(`gameday-drill: ${message}`);
  process.exit(64);
}

async function connect(stage) {
  if (!STAGES[stage]) die('--stage는 v1이나 demo다');
  if (!flags.lock) die('--lock에 쥐고 있는 Docker 잠금 이름을 적는다');
  const kubectlPath = await ensureTool('kubectl', { download: () => { throw new Error('받아 둔 kubectl이 없다. 이 도구는 내려받지 않는다'); } });
  return createKube({ stage, kubectlPath, kubeconfig: join(DEFAULT_ROOT, `kubeconfig-${STAGES[stage].cluster}`), lockTag: flags.lock });
}
// 일지는 도구 폴더에 둔다. 작업 폴더를 지워도 되돌리는 법이 남는다
const journalOf = (kind, stage) => openJournal(join(DEFAULT_ROOT, `gameday-${kind}-${STAGES[stage].cluster}.json`));

async function undoJournal(kube, journal) {
  await kube.guard();
  const r = await journal.undoAll((step) => kube.undo(step));
  if (r.ok) console.log('되돌렸다');
  else console.error(`되돌리지 못한 것이 있다(${journal.file}): ${r.problems.join('; ')}`);
  return r.ok ? 0 : 3;
}

async function main() {
  if (command === 'list') {
    for (const d of DRILLS) console.log(`${d.id.padEnd(14)} ${d.stage.padEnd(5)} 약 ${String(d.minutes).padStart(2)}분  ${d.title}${d.loadCommand ? `\n${' '.repeat(15)}부하: ${d.loadCommand}` : ''}`);
    return 0;
  }
  if (command === 'restore') return undoJournal(await connect(flags.stage), journalOf('drill', flags.stage));
  if (command === 'stage-down') return undoJournal(await connect(flags.stage), journalOf('stage', flags.stage));
  if (command === 'stage-up') {
    const kube = await connect(flags.stage);
    const journal = journalOf('stage', flags.stage);
    // 이미지를 노드에 싣는 일은 클러스터 도구가 한다. 어느 클러스터인지 불러오기 전에 정해 준다
    process.env.PEAKET_CLUSTER = STAGES[flags.stage].cluster;
    const { preloadLocalImages } = await import('../tools/local/cluster.mjs');
    await kube.guard();
    journal.begin({ stage: flags.stage, startedAt: new Date().toISOString() });
    try {
      const add = (step) => journal.add(step);
      if (flags.stage === 'v1') await stageUp(kube, add, preloadLocalImages, (s) => console.log(`- ${s}`));
      else await alertingUp(kube, add, { nodeImage: 'peaket/bundle:demo', preload: preloadLocalImages });
      console.log('무대를 세웠다. 훈련이 끝나면 stage-down으로 되돌린다');
      return 0;
    } catch (e) {
      console.error(`무대를 세우지 못했다: ${e.message}`);
      await undoJournal(kube, journal);
      return 3;
    }
  }
  if (command !== 'check' && command !== 'run') die('쓰는 법: list | check | run | restore | stage-up | stage-down');
  const spec = drillOf(flags.drill);
  if (!spec) die(`모르는 훈련: ${flags.drill}. list로 본다`);
  const kube = await connect(spec.stage);
  if (command === 'check') {
    await kube.guard();
    const missing = await kube.preflight(spec, ENGINE_DEFAULTS);
    console.log(missing.length ? `빠진 것:\n${missing.map((m) => `- ${m}`).join('\n')}` : '돌릴 준비가 됐다');
    if (spec.loadCommand) console.log(`부하는 다른 창에서 먼저 켠다: ${spec.loadCommand}`);
    return missing.length ? 2 : 0;
  }
  const abort = new AbortController();
  // 첫 신호는 되돌리기로 넘어간다. 되돌리는 동안 온 신호로 끝내지 않는다
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { console.error('중단 요청: 되돌리고 끝낸다'); abort.abort(); });
  const result = await runDrill(spec, kube, { journal: journalOf('drill', spec.stage), signal: abort.signal, log: (s) => console.log(`- ${s}`) });
  const outDir = resolve(flags.out ?? join('.cache', 'peaket-gameday', `${spec.id}-${result.startedAt.replace(/[:.]/g, '-')}`));
  mkdirSync(outDir, { recursive: true });
  const { samples, ...summary } = result;
  writeFileSync(join(outDir, 'drill-run.json'), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(outDir, 'samples.ndjson'), samples.map((s) => `${JSON.stringify(s)}\n`).join(''));
  console.log(`판정: ${result.verdict}\n${result.reasons.map((r) => `- ${r}`).join('\n')}\n${outDir}`);
  return result.recovery && !result.recovery.undone ? 3 : EXIT[result.verdict];
}

try {
  process.exitCode = await main();
} catch (e) {
  die(e.message);
}
