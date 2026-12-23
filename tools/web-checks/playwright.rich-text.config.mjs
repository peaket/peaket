// FE-T41 공연 설명 편집기(docs/frontend.md FE-T41, ADR-0204, ADR-0247). 파트너 콘솔 빌드(node rich-text/build.mjs)를 띄워
// 묶음 B CSP·Trusted Types 보고 모드(apps/partner/proxy.ts)에서 실제 위저드(/events/new)를 연다. 처음 PoC 결과는 rich-text/RESULT.md에 있다.
// 컨테이너(CI와 같은 판의 세 엔진): 이 PC에서 서버를 띄워 두고(README 'rich-text') `node lib/docker.mjs rich-text`.
import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';
import { EXTERNAL_SERVERS, HOST } from './seed-css/apps.mjs';

const PORT = 4122;
/**
 * 로그인한 것처럼 연다. 세션 쿠키가 없으면 proxy가 위저드 대신 로그인 화면으로 보낸다. proxy는 값이 있는지만 보고, 이 검사는 서버 API의 답을 쓰지 않는다.
 * 요청 머리로 넣는 까닭: WebKit은 http 주소에서 Secure 쿠키(__Secure- 접두)를 저장하지 않는다
 */
const SESSION = '__Secure-peaket_partner_at=web-checks';

export default defineConfig({
  testDir: './rich-text',
  testMatch: /\.spec\.mjs$/,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['junit', { outputFile: 'reports/rich-text.junit.xml' }]],
  use: { baseURL: `http://${HOST}:${PORT}`, trace: 'off', extraHTTPHeaders: { cookie: SESSION } },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    // 이 PC(Windows)에서는 Playwright 판 Firefox가 뜨지 않아 PEAKET_FIREFOX=system을 꼭 붙인다(설치한 정식 Firefox, lib/firefox.mjs, RESULT.md)
    { name: 'firefox', use: firefoxUse() },
  ],
  webServer: EXTERNAL_SERVERS
    ? undefined
    : {
        command: `pnpm --dir ../../apps/partner exec next start -p ${PORT}`,
        env: { PEAKET_NEXT_DIST: '.next-rich-text', NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: randomBytes(32).toString('base64') },
        url: `http://127.0.0.1:${PORT}/events/new`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
      },
});
