// 좌석맵 랩(F-08-1, docs/frontend.md §5.8 '판정은 둘로 나눈다'·'좌석맵 INP 시나리오'·FE-T10).
// 5만 석(seats 하네스)을 중급 모바일(412×823·배율 2.625)에서 CPU 4배로 열어, Canvas(메인 스레드 대체)와 Worker 길을 회차마다 잰다.
// 회차: 첫 그림(ready) → 계측 비우기 → 휠 확대 3번 → 0구역 초점 → 좌석 10개 누르기 → 1초 쉼 → INP·LCP·CLS·LoAF·긴 작업·메시지 p95·힙.
// 회차 수는 §5.8의 20회 [가정]을 정본에서 읽는다. 로컬 확인은 PEAKET_LAB_REPS=3처럼 줄일 수 있고, 그 결과는 '잠정'이다.
// 망 흉내는 PEAKET_LAB_NETWORK=1일 때만 켠다. 망 흉내는 Worker가 받는 좌석맵 파일에도 걸린다(2026-12-08 실행에서 확인, F-08-1-net 계획 §1의 3).
// 그래서 랩 서버(seats/server.mjs)가 운영 CDN처럼 압축해 보내고, 회차마다 서버의 전송 기록을 잘라 run.transfer로 남긴다.
// 망 흉내 회차에서 좌석맵 파일이 압축 없이 왔거나 전송 기록이 없으면(낡은 서버를 다시 쓴 경우 포함) 판정에서 무효다(lab-judge.mjs).
// 미리 받기(F-08-1-preload, ADR-0446): 기본은 제품처럼 대기 중에 좌석맵 파일·목록·첫 화면 JS·CSS를 데운 캐시(warm)로 잰다.
// 데우는 일은 잰 구간(page.goto(path)) 밖에서 한 번만 하고, 데운 자원을 잰 구간에서 다시 받으면 그 회차는 무효다.
// PEAKET_LAB_CACHE=cold는 빈 캐시 참고 실행이다(최악의 경우 참고, FE-T10 판정 아님).
// 판정은 lib/vitals.mjs·seats/lab-judge.mjs가 한다. 이 파일은 재고 쓰는 일만 한다.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { renderLabReport } from '../lib/vitals.mjs';
import { loadLabRuns } from '../lib/canon.mjs';
import { generateLayout, SECTIONS } from './layout.mjs';
import { VITALS_COLLECTOR_SOURCE } from './vitals-collector.mjs';
import { compareModes, judgeMode, preloadSummary, refetchOf, transferOf, transferSummary, warmOf } from './lab-judge.mjs';
import { PRELOAD_LIST_URL, WARM_PAGE_URL } from './preload.mjs';

test.describe.configure({ mode: 'serial' });

const REPS = Number(process.env.PEAKET_LAB_REPS ?? loadLabRuns());
if (!Number.isInteger(REPS) || REPS < 1) throw new Error(`PEAKET_LAB_REPS가 틀렸다: ${process.env.PEAKET_LAB_REPS}`);
const NETWORK = process.env.PEAKET_LAB_NETWORK === '1';
/** 캐시 조건. warm은 제품처럼 대기 중 미리 받은 캐시, cold는 빈 캐시 참고 실행이다(계획 §5.6) */
const CACHE = process.env.PEAKET_LAB_CACHE ?? 'warm';
if (CACHE !== 'warm' && CACHE !== 'cold') throw new Error(`PEAKET_LAB_CACHE가 틀렸다: ${process.env.PEAKET_LAB_CACHE}(warm 또는 cold)`);
const PROFILE = `412×823·배율 2.625·CPU 4배${NETWORK ? '·왕복 150ms·1.6Mbps' : '·망 흉내 끔'}`;
const OUT = new URL('../reports/seats-lab/', import.meta.url);
const VIEWPORT = { width: 412, height: 823 };
const CANVAS = { w: 412, h: 760 };
const layout = generateLayout();

/** 가까운 순위 백분위(회차 안 p95). lib/vitals.mjs의 p75와 같은 규칙(보간 없음) */
const nearRank = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};

/** Worker 대상의 GC 뒤 쓰는 힙(Chromium 개발자 도구 규약). Playwright newCDPSession은 Worker를 받지 않는다 */
async function workerHeapBytes(browser) {
  const b = await browser.newBrowserCDPSession();
  try {
    const { targetInfos } = await b.send('Target.getTargets');
    const w = targetInfos.filter((x) => x.type === 'worker').pop();
    if (!w) return null;
    const { sessionId } = await b.send('Target.attachToTarget', { targetId: w.targetId, flatten: false });
    let id = 0;
    const pending = new Map();
    b.on('Target.receivedMessageFromTarget', (ev) => {
      const m = JSON.parse(ev.message);
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    });
    const send = (method, params = {}) =>
      new Promise((ok) => {
        const i = ++id;
        pending.set(i, ok);
        b.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: i, method, params }) });
      });
    await send('HeapProfiler.collectGarbage');
    const r = await send('Runtime.getHeapUsage');
    await b.send('Target.detachFromTarget', { sessionId });
    return r.result?.usedSize ?? null;
  } finally {
    await b.detach();
  }
}

/** 랩 서버의 기록(F-08-1-net)과 미리 받기 목록(F-08-1-preload). 낡은 서버는 transfers가 없어 빈 배열이 된다 */
async function serverLog() {
  const res = await fetch(`${origin}/__seats/log`);
  const log = await res.json();
  return { transfers: Array.isArray(log.transfers) ? log.transfers : [], preload: log.preload };
}
async function serverTransfers() {
  return (await serverLog()).transfers;
}

/** 한 회차. 새 문맥에서 열고 재고 닫는다 */
async function one(browser, { path, expectedMode }) {
  // 회차 사이에 /__seats/reset을 부르지 않는다. 시작 때 길이를 재 두고 끝에 그 뒤 줄만 자른다
  const transferMark = (await serverTransfers()).length;
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });
  try {
    await context.addInitScript({ content: VITALS_COLLECTOR_SOURCE });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    if (NETWORK) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8, connectionType: 'cellular3g' });

    // 미리 받기 창은 잰 구간 밖이다. 제품 preloadSeat와 같은 경로·옵션으로 데우고, 응답 본문을 끝까지 읽어 캐시에 넣는다
    let warm = null;
    let warmed = [];
    let warmMark = transferMark;
    if (CACHE === 'warm') {
      // F081P warm: 빈 페이지로 먼저 이동한 뒤 제품과 같은 요청을 한 번에 보낸다(계획 §5.1)
      await page.goto(WARM_PAGE_URL, { waitUntil: 'domcontentloaded' });
      const browserList = await page.evaluate(
        async ({ listUrl, layoutUrl }) => {
          /** 응답 본문을 끝까지 읽는다(제품 preloadSeat와 같은 arrayBuffer. 캐시에 들어가기 전에 이동하지 않는다) */
          const whole = async (res) => {
            if (!res.ok) throw new Error(`미리 받기 응답 ${res.status}: ${res.url}`);
            await res.arrayBuffer();
          };
          await whole(await fetch(layoutUrl, { priority: 'low', credentials: 'omit' }));
          const listRes = await fetch(listUrl, { priority: 'low', credentials: 'same-origin', cache: 'no-cache' });
          if (!listRes.ok) throw new Error(`미리 받기 목록 응답 ${listRes.status}`);
          const list = await listRes.json();
          if (!Array.isArray(list.assets)) return null;
          for (const asset of list.assets) await whole(await fetch(asset, { priority: 'low', credentials: 'same-origin' }));
          return list.assets;
        },
        { listUrl: PRELOAD_LIST_URL, layoutUrl: '/v1/events/evt-50k/seatmap-layouts/1.json' },
      );
      // 캐시 쓰기가 끝나기를 두 애니메이션 프레임만큼 기다린다(고정 밀리초 대기를 쓰지 않는다)
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      const log = await serverLog();
      if (!Array.isArray(log.preload)) throw new Error('랩 서버가 미리 받기 목록(preload)을 내지 않는다(낡은 서버인가)');
      warmed = log.preload;
      warmMark = log.transfers.length;
      const listOk = Array.isArray(browserList) && JSON.stringify(browserList) === JSON.stringify(warmed);
      warm = warmOf(log.transfers.slice(transferMark), warmed, { network: NETWORK, listOk });
    }

    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window.__seats?.messages.some((m) => m.type === 'ready') ?? false), { message: '첫 그림(ready)', timeout: 30_000 }).toBe(true);
    const boot = await page.evaluate(() => {
      const ready = window.__seats.messages.filter((m) => m.type === 'ready').at(-1);
      return { navStart: window.__seats.navStart, mode: window.__seats.mode, ready };
    });
    const firstPaintMs = boot.ready.firstPaintAt - boot.navStart;

    // 시나리오 시작: 계측과 긴 작업 기록을 비운다
    await page.evaluate(() => {
      window.__peaketVitalsReset();
      window.__seats.reset();
    });
    await page.waitForTimeout(50);

    // 휠 확대 3번(실제 입력 사건) → 0구역 초점
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(CANVAS.w / 2, CANVAS.h / 2);
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(80);
    }
    await page.evaluate(() => window.__seats.send({ type: 'focusSection', section: 0 }));
    await expect
      .poll(() => page.evaluate(() => window.__seats.messages.filter((m) => m.type === 'view').at(-1)?.level ?? null), { message: '좌석 단계', timeout: 10_000 })
      .toBe('seats');

    // 화면에 보이는 0구역 좌석 10개를 누른다. 카메라로 화면 좌표를 계산한다
    const view = await page.evaluate(() => window.__seats.messages.filter((m) => m.type === 'view').at(-1));
    const cam = view.camera;
    const sec = layout.sections[0];
    const inside = [];
    for (let i = 0; i < sec.seats.x.length && inside.length < 10; i += 37) {
      const x = sec.seats.x[i] * cam.scale + cam.tx;
      const y = sec.seats.y[i] * cam.scale + cam.ty;
      if (x > 30 && x < CANVAS.w - 30 && y > 30 && y < CANVAS.h - 30) inside.push({ x, y });
    }
    let hits = 0;
    for (const p of inside) {
      const before = await page.evaluate(() => window.__seats.messages.length);
      await page.locator('#map').click({ position: p });
      await page.waitForTimeout(60);
      const after = await page.evaluate((n) => window.__seats.messages.slice(n).some((m) => m.type === 'hit' || m.type === 'selection'), before);
      if (after) hits++;
    }
    // INP·LoAF가 마지막 조작 뒤 갱신될 시간을 준다
    await page.waitForTimeout(1000);

    const out = await page.evaluate(() => {
      const handled = window.__seats.handled;
      return { vitals: window.__peaketVitals, longTasks: window.__seats.longTasks, handled, mode: window.__seats.mode };
    });
    const heap = boot.mode === 'worker' ? await workerHeapBytes(browser) : (await cdp.send('HeapProfiler.collectGarbage'), (await cdp.send('Runtime.getHeapUsage')).usedSize);
    const measured = (await serverTransfers()).slice(warmMark);
    return {
      mode: boot.mode,
      expectedMode,
      seats: boot.ready.seatCount,
      sectionCount: boot.ready.sectionCount,
      firstPaintMs,
      longTasks: out.longTasks,
      loafCount: out.vitals?.loaf?.count ?? 0,
      messageP95Ms: out.handled.length ? nearRank(out.handled, 0.95) : null,
      heapMB: typeof heap === 'number' ? Math.round((heap / 1048576) * 100) / 100 : null,
      clicks: { asked: inside.length, hits },
      vitals: out.vitals,
      network: NETWORK,
      cache: CACHE,
      warm,
      refetchedWarm: refetchOf(measured, warmed),
      transfer: transferOf(measured),
    };
  } finally {
    await context.close();
  }
}

const PORT = 4131;
const origin = `http://127.0.0.1:${PORT}`;

for (const { name, path, expectedMode, label } of [
  { name: 'worker', path: `/?w=${CANVAS.w}&h=${CANVAS.h}`, expectedMode: 'worker', label: 'Worker(OffscreenCanvas)' },
  { name: 'canvas', path: `/?w=${CANVAS.w}&h=${CANVAS.h}&main=1`, expectedMode: 'main-thread', label: 'Canvas(메인 스레드)' },
]) {
  test(`F081-11 좌석맵 랩 ${name}: 5만 석을 ${REPS}회 열어 첫 그림·INP·긴 작업·LoAF·메시지 p95·힙을 남긴다`, async ({ browser }) => {
    const runs = [];
    for (let i = 0; i < REPS; i++) {
      const r = await one(browser, { path: origin + path, expectedMode });
      runs.push(r);
      // 회차마다 한 줄: 진행을 보이고, 회차가 무효면 까닭이 보이게 한다
      console.log(`[${name} ${i + 1}/${REPS}] cache=${CACHE} firstPaint=${Math.round(r.firstPaintMs)}ms inp=${r.vitals?.inpMs ?? '-'} msgs=${r.clicks.hits}/${r.clicks.asked} long=${r.longTasks?.length ?? '-'} layout=${r.transfer.layout ? `${r.transfer.layout.encoding} ${r.transfer.layout.bytes}B` : '기록 없음'} 미리 받기=${r.warm ? (r.warm.complete ? '완전' : `불완전(${r.warm.reason})`) : '건너뜀'} 다시 받음=${r.refetchedWarm.length}`);
    }
    const { summary, verdict } = judgeMode(runs, { mode: expectedMode, reps: REPS });
    const preload = preloadSummary(runs);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(new URL(`${name}.json`, OUT), `${JSON.stringify({ name, label, reps: REPS, profile: PROFILE, network: NETWORK, cache: CACHE, official: preload.official, preload, runs, summary, verdict }, null, 2)}\n`);
    expect(summary.n, '유효 회차').toBeGreaterThan(0);
    // 미달(fail)이어도 두 모드와 보고서를 끝까지 남긴다. 판정은 summary.json·report.md가 한다(계획 §6.4)
    expect(verdict.status, verdict.reasons.join(' · ')).not.toBe('unknown');
  });
}

test('F081-12 좌석맵 랩 보고서: 두 모드의 결과를 한 표와 비교로 남긴다', async () => {
  const read = (n) => JSON.parse(readFileSync(new URL(`${n}.json`, OUT), 'utf8'));
  const worker = read('worker');
  const canvas = read('canvas');
  const cmp = compareModes(canvas.summary, worker.summary);
  const preload = { worker: preloadSummary(worker.runs), canvas: preloadSummary(canvas.runs) };
  const transfer = { worker: transferSummary(worker.runs), canvas: transferSummary(canvas.runs) };
  const transferLine = (t) => {
    const e = t.layout.encodings;
    const bytes = (n) => (n === null ? '-' : `${n.toLocaleString('en-US')}B`);
    return `좌석맵 파일 br ${e.br}·gzip ${e.gzip}·원본 ${e.identity}·기록 없음 ${e.none}회, 최대 ${bytes(t.layout.maxBytes)}(원본 ${bytes(t.layout.maxRawBytes)}), 정적 자원 최대 ${bytes(t.assets.maxBytes)}(원본 ${bytes(t.assets.maxRawBytes)})`;
  };
  const preloadLine = (t) => `좌석맵 br ${t.layout.br}·gzip ${t.layout.gzip}·원본 ${t.layout.identity}·기록 없음 ${t.layout.none}회, 목록 ${t.list}회, 자산 ${t.assets.fetched}/${t.assets.expected}`;
  const cacheLine =
    CACHE === 'warm'
      ? `- 캐시 조건: 대기 중 미리 받은 캐시${NETWORK ? '' : '(망 흉내를 꺼 공식 조건이 아니다)'}`
      : '- 캐시 조건: 빈 캐시(최악의 경우 참고, FE-T10 판정 아님)';
  const md = renderLabReport({
    reps: REPS,
    profile: PROFILE,
    modes: [
      { name: 'canvas', label: canvas.label, summary: canvas.summary, verdict: canvas.verdict },
      { name: 'worker', label: worker.label, summary: worker.summary, verdict: worker.verdict },
    ],
  });
  const extra = [
    '',
    `- 회차 수: ${REPS}(정본 20회${REPS < loadLabRuns() ? ', 모자라 잠정' : ''})`,
    `- 망 흉내: ${NETWORK ? '켬(왕복 150ms·1.6Mbps)' : '끔(CPU 4배만)'}`,
    cacheLine,
    `- 미리 받기: Worker ${preloadLine(preload.worker)} / Canvas ${preloadLine(preload.canvas)}`,
    `- 공식 조건: ${preload.worker.official && preload.canvas.official ? '그렇다(미리 받은 캐시+망 흉내)' : '아니다(참고값)'}`,
    `- 전송 압축: Worker ${transferLine(transfer.worker)} / Canvas ${transferLine(transfer.canvas)}`,
    `- Canvas/Worker 힙 감축률: ${cmp.heapReduction === null ? '잴 수 없음' : `${(cmp.heapReduction * 100).toFixed(1)}%(보조 숫자, 판정 제외)`}`,
    `- ${cmp.note}`,
    `- v0 문서 인용: docs/verification.md §3.10 2026-11-03 K5 — INP p75 88ms, 그리기 p75 471ms, 긴 작업 31(목표 0을 못 지킴)`,
  ].join('\n');
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL('report.md', OUT), `${md}\n${extra}\n`);
  writeFileSync(new URL('summary.json', OUT), `${JSON.stringify({ reps: REPS, profile: PROFILE, network: NETWORK, cache: CACHE, official: preload.worker.official, preload, modes: { worker: worker.verdict, canvas: canvas.verdict }, transfer, compare: cmp }, null, 2)}\n`);
  expect(worker.verdict.status).not.toBe('unknown');
  expect(cmp.secondary).toEqual(['heapReduction']);
});
