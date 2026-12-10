// F-09-6-t2 S8 관리 계정·세션 화면(SCR-064) 실서버 무대 시험(BOT-152 ㉓, I-T61 ①②④·AZ-T14 ①, 계획 docs/review/plans/F-09-6-t2.md §6 S8·§8.4).
// 무대는 console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)로 띄운다: 실제 identity-svc·core-svc·ops-svc·합본과 운영 빌드 콘솔(HTTP).
// 실행(이 폴더에서): PEAKET_STAGE_DOCKER_SLOT=<잡은 자리> PEAKET_STAGE_DOCKER_OWNER=<잡은 잠금 태그> pnpm run console-accounts
// 빌드 먼저(뿌리에서): 서비스 빌드(계획 §8.4), 그리고 운영 콘솔 PEAKET_OPS_API_ORIGIN=http://localhost:4290 pnpm --filter @peaket/console-host build.
// 포트는 4290(미리보기)·4291(무대 제어)이다. 다른 갈래의 console-commands 무대(4280·4281)와 겹치지 않게 바깥 값이 없으면 이 값을 쓴다.
// 엔진: Chromium·Firefox. 화면 쓰기(초대)는 패스키 가상 인증기(CDP WebAuthn)가 있는 Chromium만 하고, 나머지는 두 엔진 모두 돈다.
// 프로젝트를 시험 이름 grep으로 나누지 않는다(TA-P11). 이미 떠 있는 무대를 다시 쓰지 않는다(reuseExistingServer: false).
// Firefox가 뜨지 않는 PC는 PEAKET_FIREFOX=system을 더한다(lib/firefox.mjs).
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';

export const PREVIEW_PORT = Number(process.env.PEAKET_CONSOLE_COMMANDS_PREVIEW_PORT ?? 4290);
export const STAGE_PORT = Number(process.env.PEAKET_CONSOLE_COMMANDS_STAGE_PORT ?? 4291);
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;
// 시험 쪽 도우미(stage-client.mjs·ui.mjs)가 읽는 주소. 일꾼 프로세스도 이 설정 파일을 읽으므로 여기서 정한다
process.env.PEAKET_CONSOLE_COMMANDS_STAGE ??= `http://127.0.0.1:${STAGE_PORT}`;
process.env.PEAKET_CONSOLE_COMMANDS_BASE ??= PREVIEW_ORIGIN;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /accounts-actual\.spec\.mjs$/,
  // [가정] 로그인 셋(같은 계정은 30초 인증 앱 칸을 한 번만 쓴다)과 재인증 한 번까지
  timeout: 300_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-accounts.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, timezoneId: 'Asia/Seoul', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: firefoxUse() },
  ],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER 등) 위에 core 켜기와 포트만 얹는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_COMMANDS_PREVIEW_PORT: String(PREVIEW_PORT), PEAKET_CONSOLE_COMMANDS_STAGE_PORT: String(STAGE_PORT) },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: false,
      // [가정] core 무대 준비(약 75초)의 여유 상한(console-extract와 같은 값)
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
