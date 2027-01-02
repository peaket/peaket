#!/usr/bin/env node
// 사용자 흐름 영상을 찍는다(로컬 전체 서버 전용, 만든 회차와 계정은 지우지 않는다).
// 쓰는 법: node tools/local/walkthrough/run.mjs [흐름 ID…] [--app web|partner|console|scanner|queue-room] [--server-root <폴더>] [--out <폴더>] [--headed] [--list]
import { mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { openStage } from '../flows/lib/stage.mjs';
import { attachAccounts } from './lib/new-admin.mjs';
import { Recorder } from './lib/recorder.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { app: { type: 'string' }, 'server-root': { type: 'string', default: ROOT }, out: { type: 'string', default: join(ROOT, '.cache', 'walkthrough') }, headed: { type: 'boolean' }, list: { type: 'boolean' } },
});

/** 차례를 기다리며 다시 보는 간격. 한 흐름을 마치면 이보다 오래 쉬어, 기다리던 쪽이 먼저 잡게 한다 */
const POLL_MS = 1_000;
const YIELD_MS = 3_000;

/** 관리 계정은 세션이 둘까지고 인증 코드는 30초에 하나라, 흐름은 한 번에 하나만 찍는다 */
async function withTurn(run) {
  const lock = join(resolve(values.out), 'recording.lock');
  mkdirSync(dirname(lock), { recursive: true });
  for (;;) {
    try { mkdirSync(lock); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    await sleep(POLL_MS);
  }
  const release = () => { try { rmdirSync(lock); } catch { /* 이미 풀렸다 */ } };
  const stop = () => { release(); process.exit(130); };
  process.once('SIGINT', stop).once('SIGTERM', stop);
  try { return await run(); } finally { release(); process.off('SIGINT', stop).off('SIGTERM', stop); await sleep(YIELD_MS); }
}

/** 손동작 하나마다 쉬는 시간. 바로바로 누르면 창이 열렸다 닫히는 것이 영상에 보이지 않아 검수할 수 없다 */
const HUMAN_PACE_MS = 300;

const scenarios = [];
for (const file of readdirSync(join(HERE, 'scenarios')).filter((f) => f.endsWith('.mjs')).sort()) {
  scenarios.push(...(await import(pathToFileURL(join(HERE, 'scenarios', file)).href)).default);
}
const chosen = scenarios.filter((s) => (positionals.length === 0 || positionals.includes(s.id)) && (values.app === undefined || s.app === values.app));
/** 로컬 서버에 새 부품이 들어가야 찍을 수 있는 흐름. 이름을 적어 부를 때만 찍는다 */
const isWaiting = (s) => s.waitsFor !== undefined && !positionals.includes(s.id);
const unknown = positionals.filter((id) => !scenarios.some((s) => s.id === id));
if (unknown.length > 0) throw new Error(`없는 흐름입니다: ${unknown.join(', ')}`);

if (values.list) {
  for (const s of chosen) console.log(`${s.id}  [${s.app}] ${s.title}${s.waitsFor ? ` — 서버 반영 뒤 촬영: ${s.waitsFor}` : ''}`);
} else {
  // Playwright는 화면 검사 작업 공간(tools/web-checks)에 있다
  const playwrightRoot = process.env.PEAKET_PLAYWRIGHT_ROOT ?? join(ROOT, 'tools', 'web-checks');
  const { chromium } = createRequire(join(playwrightRoot, 'package.json'))('@playwright/test');
  const stage = openStage(resolve(values['server-root']));
  attachAccounts(stage);
  const browser = await chromium.launch({ headless: !values.headed, slowMo: HUMAN_PACE_MS });
  const failed = [];
  try {
    for (const s of chosen.filter((c) => !isWaiting(c))) await withTurn(async () => {
      const recorder = new Recorder({ browser, scenario: { id: s.id, title: s.title, app: s.app }, outDir: resolve(values.out) });
      const cleanups = [];
      let error;
      try {
        await s.run({ recorder, stage, cleanup: (run) => cleanups.push(run) });
      } catch (e) {
        error = e;
        console.error(`멈춤 ${s.id}: ${e.message.split('\n')[0]}`);
      }
      for (const run of cleanups.reverse()) await run().catch((e) => console.warn(`뒷정리 실패: ${e.message}`));
      const result = await recorder.finish();
      if (error !== undefined || !result.ok) failed.push(s.id);
      console.log(`${result.ok && !error ? '완성' : '미완'} ${s.id} ${result.video ?? '(영상 없음)'} · 5xx ${result.serverErrors.length} · 화면 오류 ${result.pageErrors.length}`);
    });
  } finally {
    await browser.close();
  }
  const filmed = chosen.filter((c) => !isWaiting(c)).length;
  const waiting = chosen.length - filmed;
  if (waiting > 0) console.log(`서버 반영을 기다려 찍지 않은 흐름 ${waiting}개(--list로 봅니다)`);
  console.log(`\n흐름 ${filmed}개 가운데 ${filmed - failed.length}개 완성${failed.length > 0 ? `, 실패: ${failed.join(', ')}` : ''}`);
  process.exitCode = failed.length > 0 ? 1 : 0;
}
