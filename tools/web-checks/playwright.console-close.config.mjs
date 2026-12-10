// F-03-7-close 실제 무대 시험(OPS-390·OPS-400·FE-T18, 계획 docs/review/plans/F-03-7-close.md §4.3·§5):
// compliance-actions(T2-8~T2-13 법정 조치 쓰기 흐름), command7(T2-14 명령 7 dry-run), keyboard(FE-T18 2.1.4 ①~⑦ 한 글자 단축키).
// 무대는 console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)로 띄운다: 실제 identity-svc·ops-svc·core-svc·받는 쪽 넷과 운영 빌드 콘솔(HTTP).
// 실행(이 폴더에서): PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잠금 태그> pnpm run console-close
// 빌드 먼저: 뿌리에서 pnpm build, 그리고 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build.
// 엔진: Chromium·Firefox. 패스키 가상 인증기(CDP WebAuthn)가 필요한 시험(T2-10~T2-12, T2-14)은 시험 안에서 Firefox를 까닭과 함께 건너뛴다.
// 프로젝트를 시험 이름 grep으로 나누지 않는다(0개 실행으로 통과하는 길을 막는다, TA-P11). WebKit은 HTTPS 무대라 playwright.console-webkit.config.mjs가 keyboard만 돌린다.
// 무대 포트(4280·4281)는 console-commands와 같다. 이미 떠 있는 core 없는 무대를 다시 쓰면 T2-8·T2-9가 status.core로 멈춘다(그 무대를 내리고 다시 띄운다).
// Firefox가 뜨지 않는 PC는 PEAKET_FIREFOX=system을 더한다(lib/firefox.mjs).
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /(compliance-actions|command7|keyboard)\.spec\.mjs$/,
  // 재인증(TOTP 30초 칸 기다림, 같은 계정 30초 겹침 뒤 다시 하기)을 두세 번 거치는 시험이 있다
  timeout: 360_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-close.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: firefoxUse() },
  ],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER 등) 위에 core 켜기만 얹는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      // core DB 마이그레이션·역할 로그인·core-svc까지 띄운다(console-notices-actual과 같은 상한)
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
