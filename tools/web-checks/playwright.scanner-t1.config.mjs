// F-05-9-t2-t1 큐 비움 보고 대역 API 시험 설정(계획 docs/review/plans/F-08-t1-2026-12-11.md §3.1 ②).
// 제품 스캐너 빌드·웹서버가 필요 없다. 빈 페이지에 fakeApi 라우트만 걸고 fetch로 경로를 본다.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /scanner-k10[\\/]queue-reports\.spec\.mjs$/,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
});
