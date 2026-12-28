// F-04-15-stage 부정 예매 조치 승인 화면 시험(LCH-310, C-T64·C-T66·C-T73).
// 무대는 console-commands/stage.mjs에 부정 예매 승인 덧붙임(PEAKET_CONSOLE_STAGE_FRAUD=1)을 켜 띄운다(계획 §3.3·§3.4).
// 실제 identity-svc·ops-svc(PEAKET_ENV=local)·PostgreSQL·합본(queue·purchase 업무 gRPC)·운영 빌드 콘솔(HTTP)을 그대로 쓴다.
// 실행(저장소 뿌리에서 빌드한 뒤, tools/web-checks에서):
//   PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잡은 잠금 태그> pnpm run console-fraud
// 빌드: 서비스(pnpm build)와 운영 콘솔(PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build).
// 브라우저 시간대는 UTC다(KST 표시는 화면이 Asia/Seoul로 그리는지 본다). 가상 인증기(CDP WebAuthn)가 필요해 Chromium만 쓴다.
// 포트(4280·4281)는 console-commands와 같다. 덧붙임을 켜지 않은 무대를 잘못 재사용하지 않도록 reuseExistingServer: false다.
import { defineConfig, devices } from '@playwright/test';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /fraud-approval-actual\.spec\.mjs$/,
  // [가정] 재인증은 TOTP 30초 칸과 가상 인증기를 기다린다. 시험마다 시드·재인증을 거치므로 넉넉히 둔다
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-fraud.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, timezoneId: 'UTC', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER)은 그대로 두고 부정 예매 승인 덧붙임과 core를 켠다.
      // 상세의 공연 회차 이름(GET /v1/ops/events)은 core-svc가 답한다. core가 없으면 404가 콘솔 오류로 남는다
      env: { ...process.env, PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_STAGE_FRAUD: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: false,
      // [가정] PostgreSQL·Valkey·마이그레이션·합본·identity·ops·미리보기까지(계획 §3.4)
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
