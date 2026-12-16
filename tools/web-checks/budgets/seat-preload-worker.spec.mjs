// 좌석 화면이 첫 그림까지 받는 늦은 묶음이 대기실의 미리 받기 목록에 모두 있는지(F-08-1, ADR-0475, docs/frontend.md §5.1 '차례와 입장').
// 목록은 웹 운영 빌드가 만든 apps/web/.next/seat-preload.json이다. 파일이 없으면 건너뛰지 않고 실패한다.
// 보는 법: 좌석 화면 데모를 열면서 목록에도 첫 HTML에도 없는 JS는 모두 막는다. 그래도 Worker가 떠서 좌석맵 파일을 달라고 하면
// 그때까지 필요한 파일이 목록에 다 있다는 뜻이다(이 서버에는 좌석맵 파일이 없어 그림 자체는 나오지 않는다, pages.mjs).
// 하나라도 빠지면 그 파일이 막혀 Worker까지 가지 못하고 실패한다. 파일 이름·변수 글자를 여기에 적지 않으므로 빌드마다 이름이 바뀌어도 된다.
// 파일 이름이 worker.spec.mjs로 끝나는 까닭: playwright.budgets.config.mjs의 worker 프로젝트(/worker\.spec\.mjs$/)가 집는다.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from '../lib/canon.mjs';
import { lighthousePages, seatDemoAdmission } from './pages.mjs';
import { HOST } from '../seed-css/apps.mjs';

const isChunk = (path) => path.startsWith('/_next/static/') && path.endsWith('.js');

test('F081-18 FE-T10 SCR-008 좌석 화면은 첫 HTML과 seat-preload.json의 파일만으로 Worker가 좌석맵을 받는 데까지 간다', async ({ page }) => {
  const { v, assets } = JSON.parse(readFileSync(join(repoRoot, 'apps/web/.next/seat-preload.json'), 'utf8'));
  expect(v).toBe(1);
  const listed = new Set(assets);
  const seat = lighthousePages(HOST).find((p) => p.name === '좌석 화면 데모');
  expect(seat, '대표 주소의 좌석 화면 데모').toBeDefined();

  // 첫 HTML이 싣는 스크립트(목록에 없어도 되는 것은 이것뿐이다)
  const html = await (await page.request.get(seat.url)).text();
  const initial = new Set([...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => new URL(m[1], seat.url).pathname).filter(isChunk));
  expect(initial.size, '첫 HTML이 싣는 스크립트').toBeGreaterThan(0);

  const requested = new Set();
  const blocked = new Set();
  await page.context().route(/\/_next\/static\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!isChunk(path)) return route.continue();
    requested.add(path);
    if (listed.has(path) || initial.has(path)) return route.continue();
    blocked.add(path);
    return route.abort();
  });
  const workers = [];
  page.on('worker', (w) => workers.push(new URL(w.url())));
  let layoutRequests = 0;
  page.context().on('request', (r) => {
    if (/\/v1\/events\/[^/]+\/seatmap-layouts\/\d+\.json$/.test(new URL(r.url()).pathname)) layoutRequests++;
  });
  await page.addInitScript((entries) => {
    for (const [k, value] of entries) sessionStorage.setItem(k, value);
  }, Object.entries(seatDemoAdmission()));

  await page.goto(seat.url, { waitUntil: 'domcontentloaded' });
  // 실패하면 무엇이 빠졌는지 보이게, 막은 파일을 오류에 싣는다
  const withBlocked = (e) => {
    throw new Error(`목록에 없어 막은 파일: ${[...blocked].sort().join(', ') || '없음'}\n${e.message}`);
  };
  await expect.poll(() => workers.length, { message: '좌석맵 Worker가 만들어지지 않았다', timeout: 30_000 }).toBe(1).catch(withBlocked);
  await expect.poll(() => layoutRequests, { message: 'Worker가 좌석맵 파일을 달라고 하지 않았다', timeout: 30_000 }).toBeGreaterThan(0).catch(withBlocked);

  // Worker 진입 파일과 그것이 받는 파일은 이름으로도 본다(`#params=`의 첫 칸, worker.spec.mjs와 같은 규칙)
  const [worker] = workers;
  const chunks = JSON.parse(decodeURIComponent(worker.hash.slice('#params='.length)))[0];
  expect(chunks.length, 'Worker가 받는 파일').toBeGreaterThan(0);
  const workerFiles = [worker.pathname, ...chunks.map((c) => new URL(c, worker.origin).pathname)];
  expect(workerFiles.filter((f) => !listed.has(f)), 'seat-preload.json에 없는 Worker 파일').toEqual([]);
  // 목록에만 있고 첫 그림까지 쓰지 않는 JS가 없다(100만 명이 함께 받으므로 필요한 것만 받는다, ADR-0475 결정 2)
  expect(assets.filter((a) => a.endsWith('.js') && !requested.has(a)), '첫 그림까지 쓰지 않는 목록의 JS').toEqual([]);
});
