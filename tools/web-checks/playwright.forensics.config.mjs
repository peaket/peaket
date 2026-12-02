// F-04-17·F-04-18 실제 브라우저 확인(동결 로컬, LCH-220·LCH-230).
// 실제 Chromium으로 운영 재생 화면을 열고 Arrow IPC(ZSTD) → Worker → Canvas/WebGL2 → axe를 본다.
// 기준 기기 성능(FX-T5)은 이 PC의 headless Chromium 수치일 뿐이므로 판정으로 쓰지 않고 참고로만 남긴다.
import { defineConfig, devices } from '@playwright/test';

export const PORT = 4305;

export default defineConfig({
  testDir: './forensics',
  testMatch: /replay\.spec\.mjs$/,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['json', { outputFile: 'reports/forensics-replay.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: { args: ['--enable-unsafe-swiftshader'] },
      },
    },
  ],
  webServer: {
    command: `corepack pnpm --dir ../.. --filter @peaket/forensics exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/operating.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { VITE_OPS_API_ORIGIN: `http://127.0.0.1:${PORT}` },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
