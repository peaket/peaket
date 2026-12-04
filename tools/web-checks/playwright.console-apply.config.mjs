// F-02-5-close 실서버 적용 확인 무대 시험(F025-STAGE ①~④, C-T54, 계획 docs/review/plans/F-02-5-close.md '공개 인터페이스'·'판정 항목별 시험', 감독 결정 D-3·D-5).
// 무대는 console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)와 적용 확인 덧붙임(PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1)으로 띄운다:
// 실제 identity-svc·ops-svc·core-svc·받는 쪽 넷(bundle)·운영 빌드 콘솔에 실제 Kafka·ops Outbox 릴레이·실제 Prometheus·trust-svc 둘을 더한 무대다.
// 실행(이 폴더에서): PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잡은 잠금 태그> pnpm run console-apply
// 빌드 먼저: 뿌리에서 pnpm build, 그리고 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build.
// 엔진: Chromium만(명령 5 재인증의 패스키를 Chromium 가상 인증기(CDP WebAuthn)가 답한다). 프로젝트를 시험 이름 grep으로 나누지 않는다(TA-P11).
// 무대 포트(4280·4281)는 console-commands와 같다. 덧붙임을 켜지 않은 무대를 잘못 다시 쓰지 않게 이미 떠 있는 무대를 쓰지 않는다(reuseExistingServer: false).
import { defineConfig, devices } from '@playwright/test';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /apply-status\.spec\.mjs$/,
  // [가정] 한 시험이 재인증 두 번(TOTP 30초 칸 기다림)과 30초 창·1분 다시 보기를 실제 시간으로 지난다(계획 '감독에게' 8)
  timeout: 420_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-apply.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER 등) 위에 core 켜기와 적용 확인 덧붙임만 얹는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_COMMANDS_APPLY_CHECK: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: false,
      // core DB 마이그레이션·core-svc에 Kafka·Prometheus 컨테이너와 trust-svc 둘까지 띄운다
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
