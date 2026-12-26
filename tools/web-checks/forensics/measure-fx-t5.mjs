// FX-T5 측정 도구(LCH-230). 정본: docs/features/forensic-replay.md §7.1.
// 시험·시연 운영용 빌드(vite build)를 미리 보기 서버로 띄우고, 3만 석 프리셋 파일(스포츠·사람 흉내, 사건 약 32만 건)을 [파일 불러오기]로 연 뒤
// 필터 반영·재생 프레임·재생 위치 옮기기·긴 작업을 잰다. 판정은 화면과 같은 perf.ts(perfStatus)가 한다.
// 재지 않는 것: GPU 기준값(소유자 결정 D16-13, '미실행'), INP(CPU 4배 느림), 10분 재생 힙, 한도 시나리오 힙, 100만 사건 생성, 첫 JS 크기.
// 전제: 저장소 뿌리와 tools/web-checks에 의존성이 설치돼 있고, 다른 부하가 없는 PC. 창이 가려지지 않아야 한다(--headed).
// 명령(tools/web-checks에서): corepack pnpm forensics-fx-t5 [--preset sports|mimic] [--engine chromium|webkit|firefox] [--headed] [--seconds 20] [--rounds 40]
// 출력은 JSON 한 줄이다. 끝 코드: 0 목표 안, 1 목표를 넘김, 2 재지 못함(표본 없음·페이지 오류·인자 오류)
import { chromium, firefox, webkit } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const APP_URL = new URL('../../../apps/forensics/', import.meta.url);
const APP = fileURLToPath(APP_URL);
const ENGINES = { chromium, webkit, firefox };
const SEED = 'fx-t5';
const src = (path) => import(new URL(`src/${path}`, APP_URL).href);

const options = {
  preset: { type: 'string', default: 'sports' },
  engine: { type: 'string', default: 'chromium' },
  headed: { type: 'boolean', default: false },
  seconds: { type: 'string', default: '20' },
  rounds: { type: 'string', default: '40' },
};
let values;
try {
  ({ values } = parseArgs({ options }));
} catch (error) {
  process.stderr.write(`오류: ${error.message}\n`);
  process.exit(2);
}
const seconds = Number(values.seconds);
const rounds = Number(values.rounds);
if (!['sports', 'mimic'].includes(values.preset) || !Object.hasOwn(ENGINES, values.engine) || !(seconds > 0) || !Number.isInteger(rounds) || rounds < 1) {
  process.stderr.write('오류: --preset sports|mimic, --engine chromium|webkit|firefox, --seconds·--rounds는 0보다 큰 수다\n');
  process.exit(2);
}

const { defaultParams, generateScenario } = await src('features/scenario/model/scenario.ts');
const { encodeScenarioFile } = await src('features/scenario/model/replay-file.ts');
const { p95, perfStatus } = await src('widgets/replay-viewer/model/perf.ts');
const vite = await import(pathToFileURL(createRequire(join(APP, 'package.json')).resolve('vite')).href);

const work = mkdtempSync(join(tmpdir(), 'fx-t5-'));
let preview;
let browser;
try {
  const params = defaultParams(values.preset, SEED);
  const scenario = generateScenario(params);
  const file = join(work, `${values.preset}.arrow`);
  writeFileSync(file, encodeScenarioFile(scenario));

  const configFile = join(APP, 'vite.config.ts');
  const outDir = join(work, 'dist');
  await vite.build({ root: APP, configFile, logLevel: 'error', build: { outDir, emptyOutDir: true } });
  preview = await vite.preview({ root: APP, configFile, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 4308, strictPort: true } });

  browser = await ENGINES[values.engine].launch({ headless: !values.headed });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__fxLongTasks = 0;
    // 긴 작업 기록은 Chromium만 준다. 없으면 null로 남긴다(0이 합격으로 새지 않게)
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver((list) => (window.__fxLongTasks += list.getEntries().length)).observe({ entryTypes: ['longtask'] });
    } else window.__fxLongTasks = null;
  });
  await page.goto(`${preview.resolvedUrls.local[0]}?state=${encodeURIComponent('스포츠 플레이오프 오픈')}`);
  const slider = page.getByRole('slider', { name: '재생 위치' });
  const started = performance.now();
  await page.locator('input[type="file"]').setInputFiles(file);
  await slider.waitFor({ timeout: 60_000 });
  const openMs = performance.now() - started;
  // 후보 Worker 응답과 첫 그리기가 끝난 뒤부터 잰다
  await page.waitForTimeout(2_000);

  const play = await page.evaluate(async (durationMs) => {
    if (window.__fxLongTasks !== null) window.__fxLongTasks = 0;
    const frames = [];
    const from = performance.now();
    let last = await new Promise(requestAnimationFrame);
    while (performance.now() - from < durationMs) {
      const now = await new Promise(requestAnimationFrame);
      frames.push(now - last);
      last = now;
    }
    return { frames, longTasks: window.__fxLongTasks };
  }, seconds * 1_000);

  // 필터와 재생 위치는 재생을 멈추고 잰다. 조작 시각부터 다음 그리기가 끝난 뒤(프레임 콜백 다음 작업)까지다
  await slider.focus();
  await page.keyboard.press('Space');
  await page.getByRole('region', { name: '타임라인' }).getByRole('button', { name: '재생', exact: true }).waitFor();
  const acted = await page.evaluate(async (count) => {
    const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const time = async (act, until) => {
      const from = performance.now();
      act();
      await until();
      return performance.now() - from;
    };
    // 후보 패널은 Worker 응답이 온 뒤에 새 조건의 그림으로 바뀐다. 기다리는 동안 aria-busy가 true라, 모든 그림이 바뀐 뒤 그려진 때까지 잰다
    const settled = async () => {
      do await painted();
      while (document.querySelector('main [aria-busy="true"]') !== null);
    };
    const boxes = [...document.querySelectorAll('main input[type="checkbox"]')];
    const track = document.querySelector('[role="slider"]');
    const filter = [];
    const scrub = [];
    for (let i = 0; i < count && boxes.length > 0; i += 1) {
      filter.push(await time(() => boxes[i % boxes.length].click(), settled));
      await painted();
    }
    for (let i = 0; i < count; i += 1) {
      const key = i % 2 === 0 ? 'End' : 'Home';
      scrub.push(await time(() => track.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })), painted));
      await painted();
    }
    return { filter, scrub };
  }, rounds);
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    return gl === null ? null : String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  });

  const status = perfStatus({ filterMs: acted.filter, frameMs: play.frames, longTasks: play.longTasks ?? 0 });
  const round = (value) => (value === null ? null : Math.round(value * 10) / 10);
  const measured = errors.length === 0 && acted.filter.length === rounds && play.frames.length > 0;
  process.stdout.write(
    `${JSON.stringify({
      id: 'FX-T5', measured, filterOk: status.filterOk, frameOk: status.frameOk,
      filterP95Ms: round(status.filterP95), frameP95Ms: round(status.frameP95), scrubP95Ms: round(p95(acted.scrub)), longTasks: play.longTasks, openMs: round(openMs),
      samples: { filter: acted.filter.length, frames: play.frames.length, scrub: acted.scrub.length },
      preset: values.preset, seats: params.seats, events: scenario.columns.t_ms.length,
      engine: `${values.engine} ${browser.version()}`, headed: values.headed, renderer, gpu: '미실행(D16-13)',
      cpu: cpus()[0].model, memoryGb: Math.round(totalmem() / 2 ** 30), errors,
    })}\n`,
  );
  process.exitCode = !measured ? 2 : status.filterOk && status.frameOk ? 0 : 1;
} catch (error) {
  process.stderr.write(`오류: ${error?.stack ?? error}\n`);
  process.exitCode = 2;
} finally {
  await browser?.close();
  await preview?.close();
  rmSync(work, { recursive: true, force: true });
}
