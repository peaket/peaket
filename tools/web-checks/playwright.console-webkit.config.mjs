// F-03-7 T4 WebKit HTTPS 무대 확인. HTTP 무대에서는 `__Host-`·Secure 쿠키를 WebKit이 저장하지 못해
// 로그인 단계에서 막혔다(docs/review/browser-check/F-03-7/actual-server.md §3). 이 설정은 같은 무대를
// localhost 자기 서명 PFX로 HTTPS로 띄워 WebKit이 쿠키·화면을 실제로 다루는지 본다.
// PFX: tools/web-checks/console-commands/make-local-pfx.ps1(Windows) 또는 README의 openssl(Linux/CI).
// 실행: tools/web-checks에서 `pnpm run console-webkit`.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `https://localhost:${PREVIEW_PORT}`;
export const STAGE_ORIGIN = `https://localhost:${STAGE_PORT}`;

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const TLS_PFX = process.env.PEAKET_PREVIEW_TLS_PFX?.trim() || path.join(REPO, '.cache', 'peaket-tools', 'peaket-localhost.pfx');
const TLS_PASSPHRASE = process.env.PEAKET_PREVIEW_TLS_PFX_PASSPHRASE || 'peaket-local';

// 시험 코드(console-commands/stage-client.mjs)가 같은 HTTPS 무대 제어를 부르게 한다
process.env.PEAKET_CONSOLE_COMMANDS_HTTPS = '1';
process.env.PEAKET_CONSOLE_COMMANDS_STAGE = STAGE_ORIGIN;

export default defineConfig({
  testDir: './console-commands',
  // F-03-7-close: FE-T18 2.1.4 한 글자 단축키(keyboard.spec.mjs)도 같은 HTTPS 무대에서 WebKit으로 돈다
  testMatch: /(webkit-https|keyboard)\.spec\.mjs$/,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-webkit.junit.xml' }]],
  use: {
    baseURL: PREVIEW_ORIGIN,
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      url: `${STAGE_ORIGIN}/health`,
      // 자기 서명 인증서라 무대 준비 확인도 검증을 끈다(use.ignoreHTTPSErrors와 별개 설정)
      ignoreHTTPSErrors: true,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
      env: {
        // 회차 이름(GET /v1/ops/events)은 core-svc가 답한다. core가 없으면 회차가 있는 화면마다 404가 콘솔 오류로 남는다
        PEAKET_CONSOLE_STAGE_CORE: '1',
        PEAKET_CONSOLE_COMMANDS_HTTPS: '1',
        PEAKET_PREVIEW_TLS_PFX: TLS_PFX,
        PEAKET_PREVIEW_TLS_PFX_PASSPHRASE: TLS_PASSPHRASE,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
