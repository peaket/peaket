// F-03-7 T2 데이터가 있는 /audit·/compliance 실제 서버 확인(Chromium·Firefox).
// 무대는 console-commands/stage.mjs 하나를 재사용한다(pnpm run console-commands의 webServer와 같은 주소, core만 더 켠다).
// 명령 T13~T16의 패스키 가상 인증기는 Chromium CDP만 있어 이 대본은 로그인·조회·판단·종결만 한다.
import { defineConfig, devices } from '@playwright/test';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /audit-compliance\.spec\.mjs$/,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-audit.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 감사 기록의 회차 이름(GET /v1/ops/events)은 core-svc가 답한다. core가 없으면 404가 콘솔 오류로 남는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
