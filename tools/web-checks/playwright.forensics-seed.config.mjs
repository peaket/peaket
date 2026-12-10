// F-04-9 FX-T1 ⑩ 세 엔진 바이트 재현(docs/features/forensic-replay.md §5.3·§8 FX-T1, 계획 docs/review/plans/F-04-9.md §17.4).
// 시험·시연 빌드의 Vite 개발 서버(@peaket/forensics)를 띄우고 Chromium·WebKit·Firefox에서 같은 생성기·쓰기 모듈로 시나리오 파일을 만든다.
// 엔진마다 잰 SHA-256을 Node에서 같은 모듈로 잰 값과 견준다. Firefox는 lib/firefox.mjs(PEAKET_FIREFOX=system이면 설치한 정식 Firefox)를 따른다.
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';

export const PORT = 4306;

export default defineConfig({
  testDir: './forensics',
  testMatch: /seed\.spec\.mjs$/,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  // 시험 하나가 시나리오 파일 넷(인기 콘서트는 사건 약 60만 건)을 엔진 안에서 만든다. 엔진 셋을 겹쳐 돌리면 메모리가 몰려 하나씩 돈다.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['json', { outputFile: 'reports/forensics-seed.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'firefox', use: firefoxUse() },
  ],
  webServer: {
    command: `corepack pnpm --dir ../.. --filter @peaket/forensics exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
