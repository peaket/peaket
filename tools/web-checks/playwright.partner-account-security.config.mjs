// F-07-13 T2 브라우저 확인: 파트너 SCR-020 보안 설정의 인증 앱 다시 등록 → 복구 코드 한 번 표시 →
// 재로그인 TOTP → 복구 코드 로그인을 Chromium 하나로 돈다. 서버는 계약 모양 대역(같은 폴더 spec의 page.route)이고
// 실제 PostgreSQL·Valkey·Drizzle은 T1 통합 시험(test-int/partner-account-security.int.test.ts)이 본다.
// 운영 빌드(`apps/partner/.next`)를 띄운다. 실행: node_modules/.bin/playwright test -c playwright.partner-account-security.config.mjs
import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { APPS, portOf } from './seed-css/apps.mjs';

const partner = APPS.find((a) => a.name === 'partner');
const port = portOf(partner, 'prod');

export default defineConfig({
  testDir: './partner-account-security',
  testMatch: /\.spec\.mjs$/,
  timeout: 120_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['junit', { outputFile: 'reports/partner-account-security.junit.xml' }]],
  use: { ...devices['Desktop Chrome'], locale: 'ko-KR', timezoneId: 'Asia/Seoul', trace: 'off' },
  webServer: [
    {
      // Next.js가 next.config.ts의 상대 경로를 작업 폴더에서 찾으므로 앱 폴더(cwd)에서 띄운다
      command: `node node_modules/next/dist/bin/next start -p ${port}`,
      cwd: '../../apps/partner',
      env: { NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY || randomBytes(32).toString('base64') },
      url: `http://127.0.0.1:${port}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
