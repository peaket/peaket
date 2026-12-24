// 연구 내보내기 화면 시험(LCH-330 T2, FX-T10·FX-T17·A-T23). 정본: docs/features/forensic-replay.md §6.1~§6.8.
// 무대는 console-commands/stage.mjs에 core와 연구 덧붙임(stage-research.mjs)을 켜 띄운다: 실제 identity-svc·core-svc·ops-svc·PostgreSQL·ClickHouse와
// 운영 빌드 콘솔·포렌식. 실행과 빌드 명령은 console-commands/README.md '연구 내보내기 무대'에 있다.
// 포트(4280·4281)는 console-commands와 같다. 덧붙임을 켜지 않은 무대를 잘못 다시 쓰지 않게 이미 떠 있는 무대를 쓰지 않는다.
import { defineConfig, devices } from '@playwright/test';

const PREVIEW_ORIGIN = 'http://localhost:4280';

export default defineConfig({
  testDir: './console-commands',
  testMatch: /research-export-actual\.spec\.mjs$/,
  // [가정] 로그인마다 TOTP 30초 칸을 기다리고, ops-svc를 다시 띄우는 시험이 있다
  timeout: 240_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-research.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, timezoneId: 'UTC', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  // 리플레이 후보 패널이 WebGL2를 쓴다(forensics-files 설정과 같은 인자)
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, launchOptions: { args: ['--enable-unsafe-swiftshader'] } } }],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      env: { ...process.env, PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_STAGE_RESEARCH: '1' },
      url: 'http://127.0.0.1:4281/health',
      reuseExistingServer: false,
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
