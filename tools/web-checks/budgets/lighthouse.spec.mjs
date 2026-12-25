// Lighthouse 적재 지표 회귀 검사(docs/frontend.md §5.8 'Lighthouse CI'·'회귀 방지와 판정의 도구가 다르다', BUILD_ORDER BAS-220).
// 대표 주소(budgets/pages.mjs)마다 Lighthouse 모바일 기본값(화면 412×823, CPU 4배 느림, 왕복 150ms·1.6Mbps, 모의 느리게 하기)으로
// 다섯 번 [가정] 재고 가운데 값의 LCP·CLS·총 차단 시간(TBT)을 본다. 한도는 §5.8 그 행의 체감 목표(LCP·CLS)와 §5.8 'Lighthouse CI'의
// 총 차단 시간이다. 행에 LCP가 없으면(좌석·결제·월렛·콘솔) 잰 값(lighthouse-baseline.json) + 여유로 회귀만 막고, CLS가 없으면 NFR-012의 0.1을 쓴다.
// 총 차단 시간만 한도를 넘은 화면은 다섯 번을 한 번 더 재고, 두 번 모두 넘을 때만 실패로 본다(소유자 결정 D16-4, §5.8 '총 차단 시간은 넘으면 한 번 더 잰다').
// 다시 잴지와 판정에 쓸 값은 limits.mjs의 measureWithRetry가 정한다. 브라우저 없이 limits.test.mjs가 본다.
// INP는 재지 않는다(탐색 모드는 조작이 없어 INP를 내지 못한다, §5.8). 랩 값이라 '랩 판정'이 아니라 회귀 방지다.
// 목표를 넘은 주소는 wbs 7.5.2까지 기준선 + 여유를 넘지 않게만 막는다.
// 회차마다 LCP 요소·네 구간(TTFB·불러오기 지연·불러오기·그리기 지연)을 runs[].lcp에 남기고, 가운데 값 회차를 lcpSummary로 요약한다(BAT-177).
// 월렛 LCP 임시 알림(OPEN[52] (다), BAT-176)은 BAT-177-r2에서 되돌렸다: 모든 화면의 세 지표가 한도를 넘으면 그대로 실패다.
// 앞 서버가 /_next/static/에 압축을 넘긴 뒤(ADR-0359) 초안 PR #65 CI에서 월렛 LCP 가운데 값 3,850ms ≤ 한도 7,255ms. 한도·기준선은 그대로다.
// 기록 파일을 먼저 쓴 뒤에 판정한다. 월렛만 lcpSummary가 비면 expect.soft로 실패하고, 다른 화면은 기록만 한다.
import { test, expect, chromium } from '@playwright/test';
import lighthouse from 'lighthouse';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { HOST } from '../seed-css/apps.mjs';
import { loadLoadTargets, loadTbtLimitMs } from '../lib/canon.mjs';
import { lighthousePages } from './pages.mjs';
import { attachPartnerApiStub } from './partner-home.mjs';
import { RUNS, loadLimit, measureWithRetry, median } from './limits.mjs';
import { lcpSummary, readLcp } from './lcp.mjs';

const targets = loadLoadTargets();
const tbtMs = loadTbtLimitMs();
const baseline = JSON.parse(readFileSync(new URL('./lighthouse-baseline.json', import.meta.url), 'utf8')).pages ?? {};
const outDir = new URL('../reports/lighthouse/', import.meta.url);
const DEBUG_PORT = 9333;

/** NFR-012의 CLS 0.1(행에 CLS가 없을 때) */
const NFR_012_CLS = 0.1;

/** 판정하는 세 지표: 기록 칸 이름, 메시지 이름, 값 글, 단위 */
const METRICS = [
  ['lcpMs', 'LCP', (v) => `${Math.round(v)}`, 'ms'],
  ['cls', 'CLS', (v) => v.toFixed(3), ''],
  ['tbtMs', '총 차단 시간', (v) => `${Math.round(v)}`, 'ms'],
];

/** Lighthouse가 쓰는 그 puppeteer-core(새 패키지를 들이지 않는다). 탭 저장소는 탭마다 따로라 Lighthouse에 넘길 탭을 먼저 만들어 넣는다 */
const puppeteer = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/lighthouse/package.json', import.meta.url))))('puppeteer-core');

/** 문서가 새로 열릴 때마다 탭 저장소를 채운 탭(Lighthouse가 저장소를 비우고 about:blank를 거쳐도 남는다) */
async function tabWithSessionStorage(entries = {}) {
  const remote = await puppeteer.connect({ browserURL: `http://127.0.0.1:${DEBUG_PORT}`, defaultViewport: null });
  const tab = await remote.newPage();
  await tab.evaluateOnNewDocument((e) => {
    try {
      for (const [k, v] of Object.entries(e)) sessionStorage.setItem(k, v);
    } catch {
      /* about:blank에는 저장소가 없다 */
    }
  }, entries);
  return {
    tab,
    async close() {
      await tab.close();
      await remote.disconnect();
    },
  };
}

let browser;
test.beforeAll(async () => {
  browser = await chromium.launch({ args: [`--remote-debugging-port=${DEBUG_PORT}`] });
});
test.afterAll(async () => {
  await browser?.close();
});

/** 화면 하나를 다섯 번(RUNS) 재고 회차 기록과 세 지표의 가운데 값을 돌려준다. 다시 잴 때도 같은 방법으로 잰다 */
async function measureRound(page, partner) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const seeded = page.sessionStorage || partner ? await tabWithSessionStorage(page.sessionStorage) : null;
    const stub = partner ? await attachPartnerApiStub(seeded.tab, page.url) : null;
    try {
      const r = await lighthouse(page.url, { port: DEBUG_PORT, output: 'json', logLevel: 'error', onlyCategories: ['performance'] }, undefined, seeded?.tab);
      expect(r?.lhr.runtimeError, `${page.url}: ${r?.lhr.runtimeError?.message}`).toBeUndefined();
      const audits = r.lhr.audits;
      const run = {
        lcpMs: audits['largest-contentful-paint'].numericValue,
        cls: audits['cumulative-layout-shift'].numericValue,
        tbtMs: audits['total-blocking-time'].numericValue,
        lcp: readLcp(audits),
        // 이 회차를 잰 기계의 속도(Lighthouse 성능 지수). 기록만 하고 판정에는 쓰지 않는다(NFR-012, FIX-tbt T4)
        benchmarkIndex: r.lhr.environment.benchmarkIndex,
      };
      if (stub) {
        // 잰 탭의 마지막 문서에서 게시판이 그려졌는지 본다. 대역이 안 붙으면 '불러오지 못했습니다' 배너가 남는다.
        // Lighthouse가 끝난 직후에는 클라이언트 fetch가 아직 그리기 전일 수 있어(느린 회선·4배 CPU) 게시판이나 오류가 뜰 때까지 기다린다
        await seeded.tab
          .waitForFunction(() => document.body.innerText.includes('LUMEN 라이브 공연') || document.body.innerText.includes('불러오지 못했습니다'), { timeout: 15_000 })
          .catch(() => undefined);
        const body = await seeded.tab.evaluate(() => document.body.innerText);
        run.partner = {
          hits: stub.hits.map((h) => h.path),
          hasBoard: body.includes('LUMEN 라이브 공연'),
          hasTodo: body.includes('할 일'),
          hasLoadError: body.includes('불러오지 못했습니다'),
        };
      }
      runs.push(run);
    } finally {
      await stub?.close();
      await seeded?.close();
    }
  }
  return { runs, median: { lcpMs: median(runs.map((x) => x.lcpMs)), cls: median(runs.map((x) => x.cls)), tbtMs: median(runs.map((x) => x.tbtMs)) } };
}

for (const page of lighthousePages(HOST)) {
  // 파트너 라이브 홈(/events)은 partner-api 대역이 있어야 게시판을 그린다(소유자 결정 H-4). 대역은 이 탭에만 붙는다
  const partner = page.row === '파트너 콘솔';
  const title = `${partner ? 'CIFIX-WB ⑤ F-07-12 ' : ''}§5.8 Lighthouse ${page.name}: 가운데 값의 LCP·CLS·총 차단 시간이 한도 안이다`;
  test(title, async () => {
    const row = { cls: NFR_012_CLS, ...targets.get(page.row) };
    const base = baseline[page.name] ?? {};
    const limit = { lcpMs: loadLimit(row.lcpMs, base.lcpMs, 'lcpMs'), cls: loadLimit(row.cls, base.cls, 'cls'), tbtMs: loadLimit(tbtMs, base.tbtMs, 'tbtMs') };
    const { runs, retryRuns, firstMedian, retryMedian, median: got } = await measureWithRetry(() => measureRound(page, partner), limit);
    mkdirSync(outDir, { recursive: true });
    const record = { name: page.name, url: page.url, row: page.row, runs, retryRuns, firstMedian, retryMedian, median: got, target: { ...row, tbtMs }, limit, lcpSummary: lcpSummary(runs) };
    // 기록 파일을 먼저 쓴다. LCP 분해를 읽지 못해도 기록(값·판정 근거)을 잃지 않는다(BAT-177).
    writeFileSync(new URL(`${page.name.replace(/\s+/g, '_')}.json`, outDir), `${JSON.stringify(record)}\n`);
    if (partner) {
      // 기준선 2,352ms × 1.25 = 2,940ms. 기준선을 소유자 결정 없이 올려 한도를 넓히지 못하게 한다
      expect(limit.lcpMs, `파트너 LCP 한도 ${limit.lcpMs}ms는 기준선 2,352ms × 1.25 = 2,940ms여야 한다`).toBe(2940);
      // 다시 쟀으면 두 번째 다섯 번에도 같은 확인을 한다
      for (const round of retryRuns.length ? [runs, retryRuns] : [runs]) {
        for (const run of round) {
          expect(run.partner, '파트너 실행에 대역 기록이 없다').toBeDefined();
          expect(run.partner.hasBoard, `파트너 본문에 'LUMEN 라이브 공연'이 없다(대역 목록 응답을 못 읽었다)`).toBe(true);
          expect(run.partner.hasTodo, `파트너 본문에 '할 일'이 없다(대역 할 일 응답을 못 읽었다)`).toBe(true);
          expect(run.partner.hasLoadError, `파트너 본문에 '불러오지 못했습니다'가 있다(대역이 붙지 않았다)`).toBe(false);
        }
        const hits = round.flatMap((x) => x.partner.hits);
        expect(hits, '파트너 대역이 목록을 부르지 않았다').toContain('/v1/partner/productions');
        expect(hits, '파트너 대역이 할 일 요약을 부르지 않았다').toContain('/v1/partner/todo-summary');
      }
    }
    // 월렛만 LCP 요소·분해가 기록됐는지 본다. 다른 화면은 기록만 하고 실패하지 않는다.
    if (page.name === '월렛') {
      expect.soft(record.lcpSummary, `${page.name}: LCP 요소·분해(lcp-breakdown-insight)를 기록하지 못했다`).not.toBeNull();
    }
    const retried = retryMedian ? { tbtMs: `(다시 잼: ${Math.round(firstMedian.tbtMs)} → ${Math.round(retryMedian.tbtMs)}ms)` } : {};
    for (const [k, ko, fmt, unit] of METRICS) {
      const msg = `${page.name} ${ko} ${fmt(got[k])}${unit} > 한도 ${limit[k]}${unit}${retried[k] ?? ''}`;
      expect.soft(got[k], msg).toBeLessThanOrEqual(limit[k]);
    }
  });
}
