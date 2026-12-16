// 성능 예산 검사(docs/frontend.md §5.8, BUILD_ORDER BAS-220). 먼저 `node seed-css/build.mjs`로 앱 다섯을 운영 빌드한다.
// 이어 `node budgets/build-error-sdk.mjs`로 공개 DSN을 넣은 스캐너 빌드도 만든다. 없으면 그 서버(4124)가 뜨지 않아 프로젝트 하나만 골라도 멈춘다.
// 프로젝트 js: 첫 화면 HTML이 싣는 JS의 gzip 크기를 §5.8 '첫 JS' 열과 견준다(브라우저를 띄우지 않는다).
// 프로젝트 lighthouse: 대표 주소를 Lighthouse 모바일 기본값(화면 412×823, CPU 4배 느림, 왕복 150ms·1.6Mbps)으로 다섯 번 재고
// 가운데 값의 LCP·CLS·총 차단 시간을 §5.8 체감 목표와 견준다. 판을 고정한 Playwright 컨테이너의 Chromium으로 돈다(lib/docker.mjs budgets).
import { defineConfig } from '@playwright/test';
import { APPS, EXTERNAL_SERVERS, HOST, mockApiServer, portOf, readyPath, serverCommand } from './seed-css/apps.mjs';
import { ERROR_SDK, QUEUE_ROOM } from './budgets/pages.mjs';

// 컨테이너 실행(lib/docker.mjs budgets)에서는 웹 출처가 http://host.docker.internal:…이라 보안 맥락이 아니어서(localhost가 아님)
// 보안 맥락이 필요한 브라우저 기능이 없다. 그 기능을 쓰는 프로젝트(검색 품질, 구매 세션이 서명 키를 만드는 worker)의 Chromium만 그 웹 출처를 보안 맥락으로 본다
// (시험 설정만, 운영과 무관, 계획 BAT-165 '### 19' (d)·SEATMAP-preload-2026-12-17 RV-02)
const webOrigin = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'web'), 'prod')}`;
const secureWebOrigin = HOST === '127.0.0.1' || HOST === 'localhost' ? {} : { launchOptions: { args: [`--unsafely-treat-insecure-origin-as-secure=${webOrigin}`] } };

export default defineConfig({
  testDir: './budgets',
  testMatch: /\.spec\.mjs$/,
  timeout: 180_000,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/budgets.junit.xml' }], ['json', { outputFile: 'reports/budgets.json' }]],
  use: { trace: 'off', screenshot: 'off' },
  projects: [
    { name: 'js', testMatch: /js\.spec\.mjs$/ },
    { name: 'isr', testMatch: /isr\.spec\.mjs$/ },
    { name: 'lighthouse', testMatch: /lighthouse\.spec\.mjs$/ },
    // SR-T14 검색 화면 색인 제외(BAT-165 웨이브 7 T-21)
    { name: 'seo', testMatch: /seo\.spec\.mjs$/ },
    // 검색 품질 사건을 부르는 자리(BAT-165 리뷰 R165-5)
    { name: 'search-quality', testMatch: /search-quality\.spec\.mjs$/, use: secureWebOrigin },
    // FE-T25 콘솔 덩어리 나눔(F-03-2 T11): 관제 화면 덩어리·파트너 늦게 싣는 부분·끌어 놓기 라이브러리
    { name: 'chunks', testMatch: /chunks\.spec\.mjs$/ },
    // F-08-1: 좌석 화면 Worker 스크립트 예산(§5.8 좌석 화면 '+ Worker 60KB'), 미리 받기 목록이 첫 그림까지의 늦은 파일을 모두 담는지(ADR-0475)
    { name: 'worker', testMatch: /worker\.spec\.mjs$/, use: secureWebOrigin },
    // F0112L ⑦ 오류 SDK 늦게 싣기(FIX-sentry-lazy-2026-12-14): 공개 DSN을 넣은 스캐너 빌드와 진짜 SDK
    { name: 'error-sdk', testMatch: /error-sdk\.spec\.mjs$/ },
  ],
  // 앱마다 운영 빌드 서버 하나(4101~4105)와 대기실 경량 페이지 정적 서버(4106), DSN을 넣은 스캐너 빌드의 정적 서버(4124). 밖에서 띄웠으면(lib/docker.mjs) 여기서 띄우지 않는다
  webServer: EXTERNAL_SERVERS
    ? undefined
    : [
        mockApiServer(),
        ...APPS.map((app) => {
          const { command, env } = serverCommand(app, 'prod');
          return { command, env, url: `http://127.0.0.1:${portOf(app, 'prod')}${readyPath(app, 'prod')}`, reuseExistingServer: !process.env.CI, timeout: 120_000, stdout: 'ignore', stderr: 'pipe' };
        }),
        ...[QUEUE_ROOM, ERROR_SDK].map((s) => ({ command: s.command, url: `http://127.0.0.1:${s.port}${s.path}`, reuseExistingServer: !process.env.CI, timeout: 60_000, stdout: 'ignore', stderr: 'pipe' })),
      ],
});
