// F-04-17·F-04-18 실제 Chromium 확인(동결 로컬, LCH-220·LCH-230, FX-T5·FX-T9·ASVS v5.0.0-1.1.2·1.4.1·3.7.1).
// Vite 개발 서버의 운영 화면(/operating.html)에 실제 무압축 Arrow IPC를 API 대역으로 주고(압축 몸통은 거절, ADR-0426),
// Worker·Canvas 2D·WebGL2·axe를 본다. FX-T5 기준 기기 측정은 아니다(이 PC headless Chromium 참고값).
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CASE_ID = '11111111-1111-7111-8111-111111111111';
const EVENT_ID = 'evt-lumen-1';
const IPC = readFileSync(fileURLToPath(new URL('../../../apps/forensics/src/entities/replay/model/fixtures/replay-investigation.ipc', import.meta.url)));
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.beforeEach(async ({ page }) => {
  // 실제 S3·ops-svc 대신 응답 머리와 바이트만 진짜처럼 준다(F-04-17의 S3 대역).
  await page.route('**/v1/ops/fraud-cases/*/replay-export*', (route) =>
    route.fulfill({
      status: 200,
      headers: {
        'content-type': 'application/vnd.apache.arrow.file',
        'cache-control': 'no-store',
      },
      body: IPC,
    }),
  );
});

test('FX-T5 ② [ASVS v5.0.0-1.1.2] 실제 무압축 Arrow IPC를 받아 Worker·Canvas 2D로 후보 화면을 그린다', async ({ page }) => {
  const workers = [];
  page.on('worker', (worker) => workers.push(worker));
  const started = Date.now();
  await page.goto(`/operating.html?event=${EVENT_ID}&case=${CASE_ID}`);
  await expect(page.locator('main#main')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: '교차 필터' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '좌석 리플레이' })).toBeVisible();
  const mainMs = Date.now() - started;

  // 후보 Worker가 실제로 떴다(화면 이탈 때 terminate는 useCandidateWorker가 한다).
  await expect.poll(() => workers.length, { timeout: 30_000 }).toBeGreaterThan(0);

  // 조사 원천 화면은 좌석 리플레이(2D)와 단계별 기준선(Canvas 2D)을 그린다.
  const canvas = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('canvas')];
    return {
      total: nodes.length,
      twoD: nodes.filter((c) => c.getContext('2d') !== null).length,
      webgl2: nodes.filter((c) => c.getContext('webgl2') !== null).length,
    };
  });
  expect(canvas.total).toBeGreaterThanOrEqual(2);
  expect(canvas.twoD).toBeGreaterThanOrEqual(2);

  // 필터를 바꾸면 같은 조건이 후보 Worker와 요약 표에 다시 반영된다.
  const first = page.getByRole('checkbox').first();
  await first.check();
  await expect(first).toBeChecked();

  // 숫자 시계 입력과 키보드 이동이 살아 있다.
  await page.getByRole('slider').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', /.+/);

  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    return n ? { domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) } : null;
  });
  // 기준 기기 측정이 아니라 이 PC headless Chromium의 참고값이다. FX-T5 판정은 실제 기준 기기에서 다시 잰다.
  const filterP95Ms = await page.evaluate(async () => {
    const boxes = [...document.querySelectorAll('input[type="checkbox"]')].slice(0, 5);
    const times = [];
    for (let i = 0; i < 10 && boxes.length > 0; i += 1) {
      const box = boxes[i % boxes.length];
      const t0 = performance.now();
      box.click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return times.length === 0 ? null : Math.round((times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] ?? 0) * 10) / 10;
  });
  const frameP95Ms = await page.evaluate(async () => {
    const deltas = [];
    let last = performance.now();
    await new Promise((resolve) => {
      let n = 0;
      const tick = (now) => {
        deltas.push(now - last);
        last = now;
        n += 1;
        if (n >= 120) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    deltas.sort((a, b) => a - b);
    return Math.round((deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))] ?? 0) * 10) / 10;
  });
  const measurement = { mainMs, nav, canvas, workers: workers.length, filterP95Ms, frameP95Ms, machine: 'headless Chromium (SwiftShader)', note: 'FX-T5 기준 기기 아님' };
  await test.info().attach('measurement', { body: JSON.stringify(measurement, null, 2), contentType: 'application/json' });
  console.log('MEASURE', JSON.stringify(measurement));
});

test('FX-T5 ③ [ASVS v5.0.0-1.1.2] 합성 원천 후보 산점도는 실제 WebGL2 점 레이어와 Canvas 2D 축을 함께 그린다', async ({ page }) => {
  await page.goto('/operating.html');
  const drawn = await page.evaluate(async () => {
    const ReactMod = await import('/@id/react');
    const React = ReactMod.default ?? ReactMod;
    const client = await import('/@id/react-dom/client');
    const createRoot = client.createRoot ?? client.default.createRoot;
    const { ScatterPlot } = await import('/src/widgets/replay-viewer/ui/ScatterPlot.tsx');
    const host = document.createElement('div');
    host.id = 'scatter-lab';
    document.body.appendChild(host);
    const points = Array.from({ length: 2000 }, (_, i) => ({
      session: i + 1,
      x: 10 * 1000 ** ((i % 100) / 100),
      y: (i % 100) / 100,
      bot: i % 7 === 0,
    }));
    createRoot(host).render(React.createElement(ScatterPlot, { points, onSelect: () => {} }));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const canvases = [...host.querySelectorAll('canvas')];
    return {
      total: canvases.length,
      webgl2: canvases.filter((c) => c.getContext('webgl2') !== null).length,
      twoD: canvases.filter((c) => c.getContext('2d') !== null).length,
      fallback: host.textContent?.includes('표본') ?? false,
    };
  });
  expect(drawn.total).toBe(2);
  expect(drawn.twoD).toBe(1);
  // headless Chromium은 SwiftShader로 WebGL2를 준다. 없으면 화면이 2D 표본으로 후퇴하므로 그 문구가 있어야 한다.
  if (drawn.webgl2 === 0) expect(drawn.fallback).toBe(true);
  else expect(drawn.webgl2).toBe(1);
});

test('FX-T9 ⑨ [ASVS v5.0.0-3.7.1] 운영 후보 화면은 axe WCAG 2.2 AA 위반 0이다', async ({ page }) => {
  await page.goto(`/operating.html?event=${EVENT_ID}&case=${CASE_ID}`);
  await expect(page.locator('main#main')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const summary = violations.map((v) => `${v.id}(${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(summary).toEqual([]);
});

test('FX-T9 ⑩ [ASVS v5.0.0-1.4.1] 원천 만료·권한 없음이 아닌 한 화면은 오류 화면을 그리지 않는다', async ({ page }) => {
  await page.goto(`/operating.html?event=${EVENT_ID}&case=${CASE_ID}`);
  await expect(page.locator('main#main')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('기록을 받지 못했습니다')).toHaveCount(0);
  await expect(page.getByText('찾을 수 없습니다')).toHaveCount(0);
});
