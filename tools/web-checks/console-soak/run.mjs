// FE-T27 콘솔 장시간 실행(docs/frontend.md §5.17 'FE-T27 재는 법', ADR-0091 결정 5).
// 운영 빌드와 가짜 서버를 띄우고 계획(plan.mjs)대로 재고 조작해 기록을 남긴 뒤 판정(judge.mjs)한다.
// 쓰는 법: node console-soak/run.mjs --target console|partner --mode full|smoke [--out <폴더>]
// 끝 코드: 0 통과이거나 무효 사유 없는 연기 확인, 1 실패, 2 판정 못 함·인자 오류·무대 오류
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exitCodeOf, judge, summaryMarkdown } from './judge.mjs';
import { CHANGE_LIMIT_MS, dataText, goInApp, hidePage, installProbe, measureHeap, measureSlowdown, showPage, takeHeapSnapshot, takeLongTasks, timedClick } from './page.mjs';
import { buildPlan, expectedPolls, steadyWindows, STEP_MS } from './plan.mjs';

// 화면 앱과 브라우저에 기대는 모듈은 인자를 확인한 뒤에 가져온다. 뿌리 작업 공간을 설치하지 않은 곳에서도 인자 오류는 2로 끝난다
const WEB_CHECKS = fileURLToPath(new URL('../', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const MEMLAB = join(REPO, 'tools/memlab');

/** 조작 뒤 평상 구간에서 빼는 시간 */
const AFTER_ACTION_MS = 2_000;
/** 할 일이 이만큼 늦게 시작하면 PC가 잠들었거나 너무 바쁜 것이다 */
const LATE_MS = 30_000;
const PAGE_ERRORS_MAX = 50;
const CONTEXT = { locale: 'ko-KR', colorScheme: 'dark', reducedMotion: 'reduce' };
const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 800 };
const TABLET_CPU_SLOWDOWN = 4;

const EVENT_A = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const EVENT_B = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02';
const livePath = (eventId) => `/dashboard?tab=live&event=${eventId}`;
const SALES = '[data-widget="rt-sales.summary"]';
/** 판매 중 탭이 구독하는 위젯 키 수(apps/console-host의 LIVE_WIDGETS. 입장 자리와 입장 비율은 같은 키다) */
const LIVE_TAB_KEYS = 12;
const POLL_MS = 60_000;

function readArgs() {
  const { values } = parseArgs({ strict: true, options: { target: { type: 'string' }, mode: { type: 'string' }, out: { type: 'string' } } });
  for (const name of ['target', 'mode']) if (!values[name]) throw new Error(`--${name}이 없다`);
  return { ...values, plan: buildPlan(values) };
}

/** 커밋. 화면이나 하네스에 올리지 않은 변경이 있으면 표시한다 */
function commitOf() {
  const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim();
  const changed = git('status', '--porcelain', '--', 'apps', 'packages', 'tools/web-checks/console-soak');
  return `${git('rev-parse', 'HEAD')}${changed ? ' + 커밋하지 않은 변경' : ''}`;
}

function runBuild(command, env = {}) {
  console.log(`빌드: ${command}`);
  const r = spawnSync(command, { cwd: REPO, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'], shell: true });
  if (r.status !== 0) throw new Error(`빌드가 실패했다(${r.status ?? r.signal}): ${command}`);
}

// ---------- 무대 ----------

/** 관제: 운영 빌드의 미리보기 서버와 흐름 대역 */
async function consoleStage(plan) {
  if (!existsSync(join(MEMLAB, 'node_modules/@memlab/api'))) throw new Error('memlab이 없다. tools/memlab에서 pnpm install --frozen-lockfile을 먼저 한다');
  const { BUILD_DIRS, PREVIEW_PORTS, assertPortsFree, buildConsole, startStage } = await import('../console-baseline/stage.mjs');
  const { startOpsStream } = await import('./ops-stream.mjs');
  await assertPortsFree([PREVIEW_PORTS.mf]);
  // 정식 실행은 지금 코드를 재야 하므로 앞서 만든 빌드를 쓰지 않는다
  const fresh = plan.mode === 'full' || !existsSync(join(BUILD_DIRS.mf, 'index.html'));
  if (fresh) runBuild('corepack pnpm --filter "@peaket/console-host^..." run --if-present build');
  buildConsole('mf', { force: fresh });

  const { startMs, endMs, perSecond } = plan.burst;
  const ops = await startOpsStream({ burst: { perSecond, seconds: (endMs - startMs) / 1_000 } });
  try {
    const stage = await startStage('mf', { ops });
    return {
      origin: stage.origin,
      ops,
      async close() {
        await stage.close();
        await ops.close();
      },
    };
  } catch (e) {
    await ops.close();
    throw e;
  }
}

/** 파트너: 운영 빌드의 Next.js 서버. API는 브라우저 쪽에서 가로챈다 */
async function partnerStage(plan) {
  const { APPS, portOf, serverCommand } = await import('../seed-css/apps.mjs');
  const { killTree, spawnOptions } = await import('../seed-css/serve-all.mjs');
  const { assertPortsFree } = await import('../console-baseline/stage.mjs');
  const app = APPS.find((a) => a.name === 'partner');
  const port = portOf(app, 'prod');
  await assertPortsFree([port]);
  if (plan.mode === 'full' || !existsSync(join(REPO, app.dir, '.next/BUILD_ID'))) runBuild(`node "${join(WEB_CHECKS, 'seed-css/build.mjs')}" partner`, { PEAKET_BUILDS: 'prod' });

  const { command, env } = serverCommand(app, 'prod');
  const server = spawn(command, { cwd: WEB_CHECKS, env: { ...process.env, ...env }, ...spawnOptions(process.platform) });
  const origin = `http://127.0.0.1:${port}`;
  const close = async () => killTree(server.pid);
  try {
    for (let i = 0; ; i += 1) {
      if (server.exitCode !== null) throw new Error(`파트너 서버가 끝났다(${server.exitCode})`);
      if (await fetch(`${origin}/events`).then((r) => r.ok, () => false)) break;
      if (i >= 120) throw new Error('파트너 서버가 1분 안에 뜨지 않았다');
      await sleep(500);
    }
  } catch (e) {
    await close();
    throw e;
  }
  return { origin, close };
}

// ---------- 실행 한 번 ----------

/**
 * 기록 하나를 채우는 데 함께 쓰는 것. 시각은 모두 start()를 부른 때부터의 밀리초다
 * @param {{ record: object, signal: AbortSignal, outDir: string }} o
 */
function createRun({ record, signal, outDir }) {
  let origin = performance.now();
  const now = () => Math.round(performance.now() - origin);
  const invalidate = (reason) => {
    if (record.invalid.includes(reason)) return;
    console.error(`무효: ${reason}`);
    record.invalid.push(reason);
  };
  return {
    record,
    signal,
    outDir,
    now,
    invalidate,
    start() {
      origin = performance.now();
      record.startedAt = new Date().toISOString();
    },
    /** 그 시각까지 기다린다. 끊기면 던진다 */
    async until(atMs) {
      while (now() < atMs) await sleep(atMs - now(), undefined, { signal });
      signal.throwIfAborted();
    },
    /** 조작 하나를 하고, 시작부터 화면이 바뀐 뒤 2초까지를 평상 구간에서 뺀다. 화면이 바뀌면 work가 받은 함수를 부른다 */
    async action(work) {
      const startMs = now();
      let changedMs;
      try {
        return await work(() => (changedMs = now()));
      } finally {
        record.excludedWindows.push({ startMs, endMs: (changedMs ?? now()) + AFTER_ACTION_MS });
      }
    },
    save: () => writeFileSync(join(outDir, 'record.json'), `${JSON.stringify(record, null, 2)}\n`),
  };
}

/** 화면 하나를 연다. 페이지 오류와, 힙을 처음으로 되돌리는 다시 열림을 지켜본다 */
async function openPage(browser, run, { viewport, cpuSlowdown = 1, prepare }) {
  const context = await browser.newContext({ ...CONTEXT, viewport });
  const page = await context.newPage();
  let watching = false;
  page.on('pageerror', (e) => {
    if (run.record.pageErrors.length < PAGE_ERRORS_MAX) run.record.pageErrors.push(String(e?.message ?? e));
  });
  page.on('crash', () => run.invalidate('화면이 죽었다'));
  page.on('domcontentloaded', () => watching && run.invalidate('도는 동안 화면이 다시 열렸다'));
  page.on('framenavigated', (frame) => {
    if (watching && frame === page.mainFrame() && new URL(frame.url()).pathname.startsWith('/login')) run.invalidate('로그인 화면으로 옮겨 갔다');
  });
  await installProbe(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  if (cpuSlowdown > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuSlowdown });
  await prepare(page);
  watching = true;
  const close = async () => {
    // 닫는 중에 온 요청에는 답할 곳이 없다. 그 오류로 실행을 멈추지 않는다
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  };
  return { page, cdp, close };
}

/** 화면에서 한 번에 읽는 것: 자료 글, 그래프, 주소, 값이 없는 자리 */
const readScreen = (page, target) =>
  page.evaluate(
    ({ isConsole, sales }) => {
      const visibleText = (selector) => [...document.querySelectorAll(selector)].filter((el) => el.offsetParent !== null).map((el) => el.innerText).join('\n');
      const lines = [...document.querySelectorAll('svg.chart polyline.line')];
      const maxOf = (counts) => (counts.length > 0 ? Math.max(...counts) : null);
      const problems = isConsole
        ? document.querySelectorAll('[data-slot-state="loading"], [data-slot-state="fallback"]:not([data-source="unavailable"])').length + (document.querySelectorAll('[data-remote]').length < 2 ? 1 : 0)
        : document.querySelectorAll('main .banner-warning, main [role="alert"]').length;
      return {
        path: location.pathname + location.search,
        text: visibleText(isConsole ? sales : 'section[aria-labelledby="live-h"] .stat'),
        // 관제의 시계열 그래프는 canvas로 그리고 점 수를 data-points로 알린다. 파트너의 분당 판매는 svg 선이다
        canvases: isConsole ? document.querySelectorAll('canvas').length : lines.length,
        maxPoints: maxOf(isConsole ? [...document.querySelectorAll('canvas[data-points]')].map((c) => Number(c.dataset.points)) : lines.map((l) => l.points.numberOfItems)),
        problems,
      };
    },
    { isConsole: target === 'console', sales: SALES },
  );

/** 표본 하나: 힙·DOM·화면 값. 그동안을 평상 구간에서 빼고 기록을 파일에 다시 쓴다 */
async function takeSample(run, { page, cdp }, path) {
  const { record, now } = run;
  const atMs = now();
  const heap = await measureHeap(cdp);
  const screen = await readScreen(page, record.target);
  record.longTasks.push(...(await takeLongTasks(page, now)));
  record.samples.push({ atMs, ...heap, text: dataText(screen.text) });
  record.excludedWindows.push({ startMs: atMs, endMs: now() });
  record.charts = { canvases: Math.max(record.charts.canvases ?? 0, screen.canvases), maxPoints: screen.maxPoints === null ? record.charts.maxPoints : Math.max(record.charts.maxPoints ?? 0, screen.maxPoints) };
  const second = Math.round(atMs / 1_000);
  if (screen.path !== path) run.invalidate(`${second}초 표본 때 다른 화면이었다: ${screen.path}`);
  if (screen.problems > 0) run.invalidate(`${second}초 표본 때 값을 받지 못한 자리가 있었다`);
  record.elapsedMs = now();
  run.save();
  console.log(`${String(second).padStart(6)}초  힙 ${((heap.heapBytes ?? 0) / 1e6).toFixed(2)}MB  노드 ${heap.nodes}  ${record.samples.at(-1).text.slice(0, 60)}`);
}

/** 계획의 할 일을 시각 차례로 한다. 같은 시각이면 준 차례다 */
async function followPlan(run, jobs) {
  for (const job of jobs.sort((a, b) => a.atMs - b.atMs)) {
    await run.until(job.atMs);
    const late = run.now() - job.atMs;
    if (late > LATE_MS) run.invalidate(`${job.atMs / 1_000}초에 할 일이 ${Math.round(late / 1_000)}초 늦었다. PC가 잠들었거나 바빴을 수 있다`);
    await job.work(job.atMs);
  }
  await run.until(run.record.plan.durationMs);
  run.record.elapsedMs = run.now();
}

// ---------- 관제 ----------

async function openConsole(browser, run, stage, options) {
  return openPage(browser, run, {
    ...options,
    async prepare(page) {
      await page.goto(stage.origin + livePath(EVENT_A), { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForFunction(() => performance.getEntriesByName('peaket:dashboard-ready').length > 0, undefined, { timeout: 60_000 });
    },
  });
}

/** 관제 화면의 조작. kind는 INP를 나눠 세는 이름이다 */
function consoleActions(run, stage, page, { tabletLayout = false } = {}) {
  const menu = page.getByRole(tabletLayout ? 'dialog' : 'navigation', { name: '관제 메뉴' });
  const openMenu = { target: page.getByRole('button', { name: '메뉴 열기' }), changed: menu };
  const menuLink = (href) => menu.locator(`a[href="${href}"]`);
  const presses = {
    t0: ['tab', [{ target: page.locator('#tab-t0'), changed: page.locator('#panel-t0') }]],
    live: ['tab', [{ target: page.locator('#tab-live'), changed: page.locator('#panel-live') }]],
    // 태블릿은 메뉴가 서랍 안에 있어 서랍을 여는 누름도 명령 화면 여닫기에 든다
    commands: ['command', [...(tabletLayout ? [openMenu] : []), { target: menuLink('/commands'), changed: page.locator('main h1').getByText('운영 명령', { exact: true }) }]],
    dashboard: ['command', [...(tabletLayout ? [openMenu] : []), { target: menuLink('/dashboard'), changed: page.locator('#tab-live') }]],
  };
  return {
    /** 누르고 시간을 into에 적는다. 화면이 안 바뀌면 무효다 */
    async press(name, into) {
      const [kind, clicks] = presses[name];
      for (const click of clicks) {
        const ms = await run.action((changed) => timedClick(page, click, changed));
        run.signal.throwIfAborted();
        if (ms === null) run.invalidate(`눌렀는데 화면이 바뀌지 않았다: ${name}`);
        else into?.[kind].push(ms);
      }
    },
    /** 판매 중 탭의 그 회차로 주소를 바꾸고, 새 회차의 흐름이 열려 값이 그려지기를 기다린다 */
    async go(eventId) {
      const opened = () => stage.ops.stats.byPath[`/v1/ops/events/${eventId}/live`] ?? 0;
      const before = opened();
      await run.action(async () => {
        await goInApp(page, livePath(eventId));
        const deadline = run.now() + CHANGE_LIMIT_MS;
        while (run.now() < deadline) {
          if (opened() > before && (await page.locator(SALES).isVisible())) return;
          await sleep(100, undefined, { signal: run.signal });
        }
        run.invalidate('회차를 바꿨는데 새 흐름이 열리지 않았다');
      });
    },
  };
}

/** 조작 한 바퀴. 누른 시간을 into에 적는다 */
async function consoleCycle(run, page, { press, go }, atMs, into) {
  const steps = [() => press('t0', into), () => press('live', into), () => go(EVENT_B), () => go(EVENT_A), () => press('commands', into), () => press('dashboard', into)];
  for (const [i, step] of steps.entries()) {
    await run.until(atMs + i * STEP_MS);
    await step();
  }
  // 메뉴로 돌아와도 보던 회차를 이어 본다(ADR-0650). 같은 회차라 새 흐름은 열리지 않고, 표본이 견주는 주소로 탭만 맞춘다
  await run.action(() => goInApp(page, livePath(EVENT_A)));
}

/** 같은 화면에서 판매 중 → T=0 → 판매 중으로 다녀오며 스냅숏 셋을 찍는다. 떠난 위젯의 유예가 끝나기를 기다린다 */
async function snapshotTabTrip(run, page, actions, dir) {
  const files = Object.fromEntries(['baseline', 'target', 'final'].map((name) => [name, join(dir, `${name}.heapsnapshot`)]));
  const settle = () => run.until(run.now() + STEP_MS);
  await settle();
  await takeHeapSnapshot(page, files.baseline);
  await actions.press('t0');
  await settle();
  await takeHeapSnapshot(page, files.target);
  await actions.press('live');
  await settle();
  await takeHeapSnapshot(page, files.final);
  return files;
}

/** tools/memlab으로 스냅숏 셋을 견준다. 누수의 길은 결과 폴더의 memlab.json에 남는다 */
async function findLeaks(run, files) {
  const out = join(run.outDir, 'memlab.json');
  const args = Object.entries({ ...files, out }).flatMap(([name, file]) => [`--${name}`, file]);
  const child = spawn(process.execPath, ['--max-old-space-size=8192', join(MEMLAB, 'find-leaks.mjs'), ...args], { stdio: ['ignore', 'ignore', 'pipe'], signal: run.signal });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (text) => {
    errors = (errors + text).slice(-500);
  });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return code === 0 ? { leaks: JSON.parse(readFileSync(out, 'utf8')).leaks } : { error: errors.trim() || `끝 코드 ${code}` };
}

async function runConsole(run, browser, stage) {
  const { record } = run;
  const { plan } = record;
  const { stats } = stage.ops;
  record.interactions = { desktop: { tab: [], command: [] }, tablet: { tab: [], command: [] } };
  const steady = steadyWindows(plan);
  record.stream = { expected: Math.round(steady.reduce((sum, w) => sum + w.endMs - w.startMs, 0) / 1_000) * LIVE_TAB_KEYS, delivered: 0 };
  record.alerts = { expected: plan.burst.perSecond * ((plan.burst.endMs - plan.burst.startMs) / 1_000), delivered: 0 };

  const desktop = await openConsole(browser, run, stage, { viewport: DESKTOP });
  const actions = consoleActions(run, stage, desktop.page);

  async function hide(atMs, durationMs) {
    await hidePage(desktop.page);
    await run.until(atMs + durationMs);
    if (stats.openWidgetStreams !== 0) run.invalidate('숨긴 지 30초가 지나도 위젯 흐름이 닫히지 않았다');
    const ms = await showPage(desktop.page, `${SALES} .stat-value`);
    if (ms === null) run.invalidate('숨겼다 돌아온 뒤 값이 바뀌지 않았다');
    else record.resumeMs.push(ms);
  }

  // 스트림 양은 판매 중 탭에 머무는 동안만 센다
  let sentBefore = 0;
  run.start();
  await followPlan(run, [
    ...steady.map((w) => ({ atMs: w.endMs, work: () => (record.stream.delivered += stats.widgetEvents - sentBefore) })),
    { atMs: plan.burst.startMs, work: () => stage.ops.startBurst() },
    ...plan.cycles.map((c) => ({ atMs: c.atMs, work: (atMs) => consoleCycle(run, desktop.page, actions, atMs, record.interactions.desktop) })),
    ...plan.hides.map((h) => ({ atMs: h.atMs, work: (atMs) => hide(atMs, h.durationMs) })),
    ...steady.map((w) => ({ atMs: w.startMs, work: () => (sentBefore = stats.widgetEvents) })),
    ...plan.sampleMs.map((atMs) => ({
      atMs,
      work: () => {
        record.alerts.delivered = stats.alertEvents;
        return takeSample(run, desktop, livePath(EVENT_A));
      },
    })),
  ]);
  run.save();

  console.log('memlab: 탭을 다녀오며 스냅숏 셋을 찍어 견준다');
  const dir = mkdtempSync(join(tmpdir(), 'peaket-soak-'));
  try {
    const files = await snapshotTabTrip(run, desktop.page, actions, dir);
    await desktop.close();
    record.memlab = await findLeaks(run, files);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  run.save();

  console.log(`태블릿: CPU를 ${TABLET_CPU_SLOWDOWN}배 느리게 하고 조작만 ${plan.cycles.length}바퀴`);
  record.tabletSlowdown = { asked: TABLET_CPU_SLOWDOWN, measured: await measureSlowdown(browser, TABLET_CPU_SLOWDOWN) };
  const tablet = await openConsole(browser, run, stage, { viewport: TABLET, cpuSlowdown: TABLET_CPU_SLOWDOWN });
  const onTablet = consoleActions(run, stage, tablet.page, { tabletLayout: true });
  // 데스크톱과 같은 사이를 두고 돈다. 처음 여는 일이 조작 시간에 섞이지 않게 한 사이 뒤에 시작한다
  for (let i = 0; i < plan.cycles.length; i += 1) await consoleCycle(run, tablet.page, onTablet, run.now() + STEP_MS, record.interactions.tablet);
  await tablet.close();
}

// ---------- 파트너 ----------

async function runPartner(run, browser, stage) {
  const { PARTNER_API_ORIGIN } = await import('../budgets/partner-home.mjs');
  const { routeToMsw } = await import('../mocks/msw-route.mjs');
  const { signInPartner } = await import('../reflow/partner-api.mjs');
  const { PARTNER_PRODUCTION_ID, partnerLiveHandlers } = await import('./partner-api.mjs');
  const { record } = run;
  const { plan } = record;
  const path = `/events/${PARTNER_PRODUCTION_ID}/live`;
  record.stream = { expected: expectedPolls(plan, POLL_MS), delivered: 0 };

  const screen = await openPage(browser, run, {
    viewport: DESKTOP,
    async prepare(page) {
      // 세션 쿠키가 없으면 판매 현황 대신 로그인 화면이 뜬다
      await signInPartner(page);
      await routeToMsw(page, `${PARTNER_API_ORIGIN}/**`, partnerLiveHandlers());
      page.on('response', (response) => {
        if (response.status() === 200 && new URL(response.url()).pathname.endsWith('/live-snapshot')) record.stream.delivered += 1;
      });
      await page.goto(stage.origin + path, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.locator('svg.chart polyline.line').locator('visible=true').waitFor({ timeout: 60_000 });
    },
  });

  async function hide(atMs, durationMs) {
    const polled = record.stream.delivered;
    await hidePage(screen.page);
    await run.until(atMs + durationMs);
    // 숨기는 순간 떠 있던 조회 하나는 마저 온다
    if (record.stream.delivered > polled + 1) run.invalidate('숨긴 동안에도 주기 조회를 했다');
    const before = record.stream.delivered;
    const shownAt = run.now();
    await showPage(screen.page);
    while (record.stream.delivered === before && run.now() - shownAt < CHANGE_LIMIT_MS) await sleep(20, undefined, { signal: run.signal });
    if (record.stream.delivered === before) run.invalidate('숨겼다 돌아온 뒤 조회하지 않았다');
    else record.resumeMs.push(run.now() - shownAt);
  }

  run.start();
  await followPlan(run, [
    ...plan.hides.map((h) => ({ atMs: h.atMs, work: (atMs) => hide(atMs, h.durationMs) })),
    ...plan.sampleMs.map((atMs) => ({ atMs, work: () => takeSample(run, screen, path) })),
  ]);
  await screen.close();
}

// ---------- 명령줄 ----------

async function main() {
  const { target, mode, out, plan } = readArgs();
  const { chromium } = await import('@playwright/test');
  const interrupt = new AbortController();
  const stop = (reason) => interrupt.abort(new Error(reason));
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(name, () => stop(`${name}으로 끊었다`));
  for (const name of ['uncaughtException', 'unhandledRejection']) process.on(name, (e) => stop(`하네스 오류: ${e?.stack ?? e}`));

  const stage = await (target === 'console' ? consoleStage : partnerStage)(plan);
  const outDir = out ?? join(WEB_CHECKS, 'reports/console-soak', `${target}-${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const record = {
    target,
    mode,
    commit: commitOf(),
    startedAt: null,
    browser: null,
    plan,
    elapsedMs: 0,
    samples: [],
    longTasks: [],
    excludedWindows: [],
    interactions: null,
    resumeMs: [],
    stream: { expected: null, delivered: null },
    alerts: null,
    memlab: null,
    charts: { canvases: null, maxPoints: null },
    pageErrors: [],
    invalid: [],
  };
  let browser;
  try {
    mkdirSync(outDir, { recursive: true });
    interrupt.signal.throwIfAborted();
    // 신호는 하네스가 받는다. Playwright가 먼저 받으면 기록을 마무리하기 전에 프로세스를 끝낸다
    browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    // 기다리던 브라우저 호출이 바로 끝나게 한다
    interrupt.signal.addEventListener('abort', () => void browser.close());
    record.browser = `chromium ${browser.version()}`;
    const run = createRun({ record, signal: interrupt.signal, outDir });
    await (target === 'console' ? runConsole : runPartner)(run, browser, stage);
  } catch (e) {
    const cause = interrupt.signal.aborted ? interrupt.signal.reason : e;
    console.error(cause?.stack ?? cause);
    record.invalid.push(`도중에 끊겼다: ${cause?.message ?? cause}`);
  } finally {
    await browser?.close();
    await stage.close();
  }

  const verdict = judge(record);
  const summary = summaryMarkdown(record, verdict);
  for (const [name, text] of [['record.json', JSON.stringify(record, null, 2)], ['verdict.json', JSON.stringify(verdict, null, 2)], ['summary.md', summary]]) writeFileSync(join(outDir, name), `${text.trimEnd()}\n`);
  console.log(`\n${summary}\n결과: ${outDir}`);
  return exitCodeOf(record, verdict);
}

// 신호 처리기가 걸려 있어도 남은 손잡이를 기다리지 않고 끝낸다
main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e?.message ?? e);
    process.exit(2);
  },
);
