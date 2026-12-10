// F-03-8-stage 추출 무대 시험(OPS-400 자료 추출, C-T59 ⑤⑥·C-T17·C-T74 ⑤·C-T77 ①·C-T78 ①②·C-T19 ①, 계획 docs/review/plans/F-03-8-stage.md §6.2·§7, 감독 결정 G-1~G-8).
// 무대는 console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)와 추출 켜기(PEAKET_CONSOLE_STAGE_EXTRACT=1)로 띄운다:
// 실제 identity-svc·core-svc·ops-svc(PEAKET_ENV=local, 추출 설정 일곱)·합본(purchase-svc gRPC 포함)·ClickHouse(접속기록)·moto(S3·KMS 흉내)와 운영 빌드 콘솔(HTTP).
// 실행(이 폴더에서): PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잡은 잠금 태그> pnpm run console-extract
// 빌드 먼저(뿌리에서): 서비스 빌드(계획 §8 1), 그리고 운영 콘솔 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build(데모 값 없음).
// 엔진: Chromium·Firefox. 추출 요청·승인을 화면으로 하는 시험(T2-1~T2-5)은 패스키 가상 인증기(CDP WebAuthn)가 있는 Chromium만, 서버 탐침(T2-6)은 브라우저와 상관없어
// Chromium 한 엔진만 돈다. Firefox(T2-7)는 요청·승인을 REST와 시험 도우미 서명 재인증으로 하고 화면에서는 보기·내려받기·제출 기록만 누른다(G-4 (가)).
// T2-4는 정비 작업의 실제 주기(5분)를 조건 대기로 기다려 최악 약 7분이다(G-5, 시험 안에서 test.setTimeout). 한 번 실행 15~20분 [가정].
// 프로젝트를 시험 이름 grep으로 나누지 않는다(TA-P11). 추출을 켜지 않은 무대를 잘못 다시 쓰지 않게 이미 떠 있는 무대를 쓰지 않는다(reuseExistingServer: false).
// 무대 포트(4280·4281)는 console-commands와 같다. 제출 일시 칸(datetime-local)을 KST로 읽게 브라우저 시간대를 Asia/Seoul로 고정한다.
// Firefox가 뜨지 않는 PC는 PEAKET_FIREFOX=system을 더한다(lib/firefox.mjs).
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';

export const PREVIEW_PORT = 4280;
export const STAGE_PORT = 4281;
export const PREVIEW_ORIGIN = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: './console-commands',
  testMatch: /extract-actual\.spec\.mjs$/,
  // [가정] 재인증 한 번(TOTP 칸 기다림)까지. 재인증을 여러 번 거치는 시험(T2-1·T2-5 ②·T2-7)과 실제 주기를 기다리는 T2-4는 시험 안에서 늘린다
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/console-extract.junit.xml' }]],
  use: { baseURL: PREVIEW_ORIGIN, timezoneId: 'Asia/Seoul', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: firefoxUse() },
  ],
  webServer: [
    {
      command: 'node console-commands/stage.mjs',
      // 바깥 환경 값(PEAKET_STAGE_DOCKER_SLOT·OWNER 등) 위에 core 켜기와 추출 켜기만 얹는다
      env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_STAGE_EXTRACT: '1' },
      url: `http://127.0.0.1:${STAGE_PORT}/health`,
      reuseExistingServer: false,
      // [가정] core 무대 준비(약 75초)에 ClickHouse·moto 컨테이너와 DDL·버킷 만들기를 더한 상한(계획 §4.4)
      timeout: 600_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
