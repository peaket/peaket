// FE-T27 장시간 실행의 브라우저 다루기: 긴 작업과 조작 시간 모으기, 힙 재기, 숨김 흉내, 앱 안 주소 옮기기, 힙 스냅숏.
// 몇 시간 도는 화면의 힙을 재므로 화면 안에 쌓는 것은 가져올 때마다 비운다. 하네스가 화면의 객체를 붙들지 않게 handle도 남기지 않는다.
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';

/** 브라우저가 알려 주는 가장 짧은 조작. 이보다 짧으면 화면이 바뀐 것을 보고 이 값으로 적는다 */
const SHORTEST_EVENT_MS = 16;
/** 화면이 바뀐 뒤 조작 시간이 오기를 기다리는 한도. 이때까지 없으면 16ms보다 짧은 조작이다 */
const EVENT_REPORT_MS = 2_000;
/** 화면이 바뀌기를 기다리는 한도 */
export const CHANGE_LIMIT_MS = 15_000;

const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`;
/** 'n초 전', '2분 47초 전', '1시간 5분 전'. 이어 쓴 것은 통째로 뺀다 */
const AGE = new RegExp(String.raw`(?:${NUMBER}시간(?:\s*${NUMBER}분)?(?:\s*${NUMBER}초)?|${NUMBER}분(?:\s*${NUMBER}초)?|${NUMBER}초)\s*전`, 'g');
const CLOCK = /\d{1,2}:\d{2}(?::\d{2})?/g;

/** 화면 글에서 지난 시간과 시각을 빼 자료 값만 남긴다. 자료가 멈춰도 이 둘은 계속 바뀐다 */
export function dataText(raw) {
  return raw.replace(AGE, '').replace(CLOCK, '').replace(/\s+/g, ' ').trim();
}

/** 화면이 열리기 전에 긴 작업과 조작 시간을 모으는 관찰자를 건다 */
export async function installProbe(page) {
  await page.addInitScript(() => {
    const longTasks = [];
    const clicks = [];
    const tasks = new PerformanceObserver((list) => addTasks(list.getEntries()));
    const events = new PerformanceObserver((list) => addEvents(list.getEntries()));
    const addTasks = (entries) => longTasks.push(...entries.map((e) => ({ atMs: e.startTime, durationMs: e.duration })));
    // interactionId가 없는 것은 마우스가 지나간 일 같은, 조작이 아닌 사건이다
    const addEvents = (entries) => clicks.push(...entries.filter((e) => e.interactionId > 0).map((e) => e.duration));
    tasks.observe({ type: 'longtask', buffered: true });
    events.observe({ type: 'event', durationThreshold: 16 });
    window.__soak = {
      /** 모은 것을 넘기고 비운다 */
      takeLongTasks() {
        addTasks(tasks.takeRecords());
        return longTasks.splice(0);
      },
      takeClicks() {
        addEvents(events.takeRecords());
        return clicks.splice(0);
      },
    };
  });
}

/** 모은 긴 작업을 가져온다. 시각은 화면 시계를 지금(now)에 맞춰 실행 시작부터의 밀리초로 바꾼다 */
export async function takeLongTasks(page, now) {
  const before = now();
  const { pageNow, tasks } = await page.evaluate(() => ({ pageNow: performance.now(), tasks: window.__soak.takeLongTasks() }));
  const offset = (before + now()) / 2 - pageNow;
  return tasks.map((t) => ({ atMs: Math.round(t.atMs + offset), durationMs: Math.round(t.durationMs) }));
}

/**
 * 한 번 누르고 그 조작의 시간(밀리초)을 준다. 누른 뒤 changed가 보여야 화면이 바뀐 것이다.
 * 화면이 바뀌지 않으면 null이다
 * @param {import('@playwright/test').Page} page
 * @param {{ target: import('@playwright/test').Locator, changed: import('@playwright/test').Locator }} press
 * @param {() => void} onChanged 화면이 바뀐 것을 본 때 부른다(그 뒤에는 조작 시간이 오기를 기다릴 뿐이다)
 */
export async function timedClick(page, { target, changed }, onChanged) {
  // 누르기 전부터 보이면 바뀐 것을 확인할 수 없다
  if (await changed.isVisible()) return null;
  await page.evaluate(() => void window.__soak.takeClicks());
  try {
    await target.click({ timeout: CHANGE_LIMIT_MS });
    await changed.waitFor({ state: 'visible', timeout: CHANGE_LIMIT_MS });
  } catch (e) {
    if (e?.name === 'TimeoutError') return null;
    throw e;
  }
  onChanged();
  return page.evaluate(
    async ({ limitMs, shortestMs }) => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const deadline = performance.now() + limitMs;
      const durations = window.__soak.takeClicks();
      while (durations.length === 0 && performance.now() < deadline) {
        await wait(50);
        durations.push(...window.__soak.takeClicks());
      }
      // 누름·뗌·클릭이 나뉘어 올 수 있어 조금 더 받는다
      await wait(100);
      durations.push(...window.__soak.takeClicks());
      return Math.max(shortestMs, ...durations);
    },
    { limitMs: EVENT_REPORT_MS, shortestMs: SHORTEST_EVENT_MS },
  );
}

/** 가비지를 거둔 뒤의 JS 힙과 DOM 노드 수(떼어 냈지만 아직 붙들린 노드도 든다). 못 잰 값은 null이다 */
export async function measureHeap(cdp) {
  // 한 번 거두면 풀려나는 것이 더 있어(DOM과 JS가 서로 붙든 것) 되풀이한다
  for (let i = 0; i < 3; i += 1) await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const metric = (name) => metrics.find((m) => m.name === name)?.value ?? null;
  return { heapBytes: metric('JSHeapUsedSize'), nodes: metric('Nodes') };
}

/**
 * CPU를 rate배 느리게 시켰을 때 실제로 몇 배 느려지는지. 빈 화면에서 같은 계산을 되풀이해 견준다.
 * 시킨 배수와 꼭 같지 않고 PC와 그때의 부하에 따라 크게 다를 수 있어, 조작 시간을 읽을 때 함께 본다
 */
export async function measureSlowdown(browser, rate) {
  const page = await browser.newPage();
  try {
    const cdp = await page.context().newCDPSession(page);
    const typicalMs = async (cpuRate) => {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
      return page.evaluate(async () => {
        const times = [];
        for (let round = 0; round < 15; round += 1) {
          const started = performance.now();
          let sum = 0;
          for (let i = 0; i < 1e7; i += 1) sum += Math.sqrt(i);
          if (sum > 0) times.push(performance.now() - started);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return times.sort((a, b) => a - b)[7];
      });
    };
    const normal = await typicalMs(1);
    return Number(((await typicalMs(rate)) / normal).toFixed(1));
  } finally {
    await page.close();
  }
}

/** 탭을 숨긴 것처럼 한다. 타이머가 늦춰지는 일은 흉내 내지 않는다 */
export async function hidePage(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
}

/**
 * 숨김을 풀고, selector의 글이 바뀔 때까지의 밀리초를 준다. 한도 안에 안 바뀌면 null이다.
 * selector가 없으면 숨김만 푼다
 */
export async function showPage(page, selector) {
  return page.evaluate(
    async ({ watched, limitMs }) => {
      const read = () => [...document.querySelectorAll(watched)].map((el) => el.textContent).join('|');
      const before = watched && read();
      delete document.visibilityState;
      delete document.hidden;
      const started = performance.now();
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      if (!watched) return null;
      while (performance.now() - started < limitMs) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (read() !== before) return Math.round(performance.now() - started);
      }
      return null;
    },
    { watched: selector ?? null, limitMs: CHANGE_LIMIT_MS },
  );
}

/** 화면을 다시 열지 않고 주소만 바꾼다. 다시 열면 힙이 처음으로 돌아가 누수가 가려진다 */
export async function goInApp(page, url) {
  await page.evaluate((to) => {
    // React Router가 주소 기록에 두는 칸(차례 idx, 열쇠 key)을 이어 쓴다
    const state = { ...history.state, idx: (history.state?.idx ?? 0) + 1, key: Math.random().toString(36).slice(2, 10) };
    history.pushState(state, '', to);
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
  }, url);
}

/** 힙 스냅숏을 파일로 찍는다(memlab이 읽는 Chrome 형식) */
export async function takeHeapSnapshot(page, file) {
  const cdp = await page.context().newCDPSession(page);
  const out = createWriteStream(file);
  const done = finished(out);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => out.write(chunk));
  try {
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  } finally {
    out.end();
    await done;
    await cdp.detach().catch(() => undefined); // 화면이 먼저 닫혔으면 이미 떨어졌다
  }
}
