// F-03-7-demo 데모 모드 ops-svc 무대 시험(OPS-400, C-T60 T2-15 ①~③, 계획 docs/review/plans/F-03-7-demo.md §5.3·§6, 감독 결정 D-1~D-4).
// 무대는 console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)와 데모 켜기(PEAKET_CONSOLE_STAGE_DEMO=1)로 띄운다:
// ops-svc만 PEAKET_ENV=demo(무대 Kafka와 명시 평문 PEAKET_KAFKA_AUTH=plaintext), identity-svc·core-svc·받는 쪽 넷은 local 그대로다.
// 실행(이 폴더에서): PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잡은 잠금 태그> pnpm run console-demo
// 빌드 먼저(뿌리에서): 서비스 빌드, 그리고 **데모 콘솔** PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build.
// 끝나면 콘솔을 운영 빌드(PEAKET_CONSOLE_DEMO 없이)로 되돌린다. 무대는 apps/console-host/dist 하나를 내므로, 데모 빌드가 남은 채
// console-close를 돌리면 T2-13이 '자기 점검(시연)' 0개 단언에서 실패한다.
// 엔진: Chromium·Firefox(이 흐름에는 재인증·패스키가 없다. 짝인 T2-13과 같은 두 엔진). WebKit은 HTTP 무대에서 __Host- 쿠키를 저장하지 못해 뺀다.
// 프로젝트를 시험 이름 grep으로 나누지 않는다(TA-P11). 무대 포트(4280·4281)는 console-commands와 같다.
// 데모를 켜지 않은 무대를 잘못 다시 쓰지 않게 이미 떠 있는 무대를 쓰지 않는다(reuseExistingServer: false, console-apply와 같다).
// Firefox가 뜨지 않는 PC는 PEAKET_FIREFOX=system을 더한다(lib/firefox.mjs).
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  // F-03-9 T2 C-T60 ⑭(access-review-summary-demo.spec.mjs)는 같은 데모 무대에서 엔진마다 따로 만든 점검의 요약만 본다(계획 F-03-9 §5.4)
  testMatch: /(self-review-demo|access-review-summary-demo)\.spec\.mjs$/,
  // [가정] 재인증이 없다. 로그인 TOTP 30초 칸 기다림 한 번까지 넣은 한도
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-demo.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: firefoxUse() },
  ],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER 등) 위에 core 켜기와 데모 켜기만 얹는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_STAGE_DEMO: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: false,
      // [가정] core 무대 준비(약 75초)에 Kafka 컨테이너·토픽 만들기와 데모 ops-svc 준비를 더한 상한
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
