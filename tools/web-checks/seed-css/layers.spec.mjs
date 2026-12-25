// FE-T36 ④: 탐침 화면(packages/ds/src/poc/SeedLayerProbe.tsx)의 계산된 스타일을 세 엔진에서 본다(docs/frontend.md §5.17).
// - Tailwind 유틸(px-8 = 32px)이 같은 요소의 SEED 부품(action-button의 자기 여백)을 이긴다: utilities 층 > seed-components 층
// - Tailwind 초기화(base 층의 button 배경 투명)가 SEED 부품 배경을 덮지 않고, 피켓 토큰(components 층)이 SEED 브랜드 색을 덮는다
import { test, expect } from '@playwright/test';
import { APPS, HOST, portOf, sessionHeaders } from './apps.mjs';
import { sendCookieWithDocuments } from '../lib/session-cookie.mjs';
import { semanticColor, rgb } from '../lib/canon.mjs';

/** 탐침 화면을 연다(파트너는 세션 쿠키가 없으면 로그인으로 넘어간다) */
async function openProbe(page, app) {
  const origin = `http://${HOST}:${portOf(app, 'poc')}`;
  const { cookie } = sessionHeaders(app.name);
  if (cookie) await sendCookieWithDocuments(page, origin, cookie);
  await page.goto(origin + app.probe);
}

const primary = rgb(semanticColor('light', 'primary'));

for (const app of APPS) {
  test(`FE-T36 ④ ${app.name}: 같은 요소의 Tailwind 유틸이 SEED 부품을 이기고 Tailwind 초기화가 SEED 부품을 덮지 않는다`, async ({ page }) => {
    await openProbe(page, app);
    await expect(page.locator('[data-probe="seed-only"]')).toBeVisible();
    const s = await page.evaluate(() => {
      const el = (p) => document.querySelector(`[data-probe="${p}"]`);
      const util = getComputedStyle(el('seed-util'));
      const only = getComputedStyle(el('seed-only'));
      return { classes: el('seed-only').className, utilPad: util.paddingLeft, onlyPad: only.paddingLeft, utilBg: util.backgroundColor, onlyBg: only.backgroundColor };
    });
    expect(s.classes).toContain('seed-action-button');
    expect(s.utilPad, '유틸(px-8)이 SEED 부품 여백을 이겨야 한다').toBe('32px');
    expect(s.onlyPad, 'SEED 부품만 준 버튼은 SEED 여백이어야 한다').not.toBe('32px');
    expect(Number.parseFloat(s.onlyPad), 'SEED 부품 CSS가 실려야 한다').toBeGreaterThan(0);
    expect(s.onlyBg, 'Tailwind 초기화가 SEED 배경을 덮거나 피켓 토큰이 SEED 색을 덮지 못했다').toBe(primary);
    expect(s.utilBg).toBe(primary);
  });
}

// SEED base의 :root·[data-seed-color-mode="system"]{color-scheme: light dark}가 밝은 화면의 맨 바깥(스크롤바·입력 칸)을
// 운영체제 다크에 따라 어둡게 그리지 않는지(리뷰 2026-11-04 중간 4 재현). 키트 테마(.pk·.pk.dark)를 따르고, 스캐너는 light only다.
// 소비자 웹만 SEED 색 모드 스크립트를 실어 운영체제 다크를 키트 테마로 따른다(HOT-291, packages/ds ds.css). 설치한 정식 Firefox(BiDi)는 다크 흉내가 먹지 않아 그 브라우저가 본 값으로 견준다
for (const app of APPS) {
  test(`SEED base를 실어도 ${app.name} 루트 color-scheme은 키트 테마를 따른다(운영체제 다크에서도)`, async ({ page, browserName }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openProbe(page, app);
    await expect(page.locator('[data-probe="seed-only"]')).toBeVisible();
    const { scheme, osDark } = await page.evaluate(() => ({ scheme: getComputedStyle(document.documentElement).colorScheme, osDark: matchMedia('(prefers-color-scheme: dark)').matches }));
    if (browserName === 'chromium') expect(osDark, '다크 흉내가 먹어야 시험이 뜻이 있다').toBe(true);
    expect(scheme).toBe(app.name === 'scanner' ? 'light only' : app.name === 'web' && osDark ? 'dark' : 'light');
  });
}

// 탐침 화면은 밝은 화면(.pk)이라 위 시험은 라이트 쪽만 본다. 관제·포렌식의 운영 첫 화면은 <body class="pk dark">라
// 루트 color-scheme이 dark여야 한다(packages/ds/src/styles/ds.css의 :root:has(.pk.dark)). 운영체제가 라이트여도 다크여도 같다
const DARK_FIRST_SCREEN = ['console', 'forensics'];
for (const app of APPS.filter((a) => DARK_FIRST_SCREEN.includes(a.name))) {
  for (const os of ['light', 'dark']) {
    test(`SEED base를 실어도 ${app.name} 운영 첫 화면(.pk.dark)의 루트 color-scheme은 dark다(운영체제 ${os})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: os });
      await page.goto(`http://${HOST}:${portOf(app, 'prod')}${app.pages[0].path}`);
      await expect(page.locator('body.pk.dark')).toHaveCount(1);
      const scheme = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
      expect(scheme).toBe('dark');
    });
  }
}

// 부품의 인라인 display가 유틸의 hidden을 덮지 않는다(2026-11-09 CI Lighthouse에서 찾음: 휴대폰 공연 상세에 포스터가 두 장 보이고 지연 로딩하는 쪽이 LCP가 됐다)
const web = APPS.find((a) => a.name === 'web');
for (const [label, width] of [['휴대폰', 412], ['데스크톱', 1280]]) {
  test(`공연 상세 ${label} 폭: 히어로 포스터는 한 장만 보인다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 823 });
    await page.goto(`http://${HOST}:${portOf(web, 'prod')}${web.pages[1].path}`);
    await expect(page.locator('main picture:not(#detail-body picture):visible')).toHaveCount(1);
  });
}
