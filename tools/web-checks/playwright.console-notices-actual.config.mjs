// F-03-5-close T17 실제 서버 공지·홈 구성 확인(OPS-410·OPS-420·C-T29, 계획 docs/review/plans/F-03-5-close.md §4.5·§5).
// 무대는 console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)로 띄운다: 실제 identity-svc·ops-svc·core-svc·받는 쪽 넷과 운영 빌드 콘솔.
// 실행(이 폴더에서): PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잠금 태그> pnpm run console-notices-actual
// 빌드 먼저: 뿌리에서 pnpm build, 그리고 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build.
// 엔진: 프로젝트는 Chromium 하나다(①~⑦, 패스키 재인증이 CDP 가상 인증기). ⑥은 같은 시험 안에서 Firefox를 lib/firefox.mjs 설정으로 따로 띄워
// 두 엔진을 본다. 프로젝트를 시험 이름 grep으로 나누지 않아 0개 실행으로 통과하는 길이 없다(TA-P11).
// 무대 포트(4280·4281)는 console-commands와 같다. 이미 떠 있는 core 없는 무대를 다시 쓰면 시험의 beforeAll이 status.core로 멈춘다.
import { defineConfig, devices } from '@playwright/test';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /notices-actual\.spec\.mjs$/,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-notices-actual.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER 등) 위에 core 켜기만 얹는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
