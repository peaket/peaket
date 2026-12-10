// F-04-17 남은 몫(LCH-220·FX-T8) 세 엔진 브라우저 확인(docs/features/forensic-replay.md §2.1~§2.3·§3.2·§5.3, 계획 docs/review/plans/F-04-17.md §16.4).
// 시험·시연 빌드의 Vite 개발 서버(@peaket/forensics)를 띄우고 Chromium·WebKit·Firefox에서 [이 시나리오 내려받기]·[파일 불러오기]·
// 불러온 재생 화면의 키보드·표 보기·axe와 운영 화면의 조사 원천 기준선 표를 본다. Firefox는 lib/firefox.mjs(PEAKET_FIREFOX=system이면 설치한 정식 Firefox)를 따른다.
// 기존 playwright.forensics.config.mjs(Chromium 하나, SwiftShader WebGL2를 단언하는 FX-T5 ③)와 forensics-seed(FX-T1 ⑩ 전용)를 바꾸지 않으려고 따로 둔다.
import { defineConfig, devices } from '@playwright/test';
import { firefoxUse } from './lib/firefox.mjs';

export const PORT = 4307;
const VIEWPORT = { width: 1440, height: 900 };

export default defineConfig({
  testDir: './forensics',
  testMatch: /files\.spec\.mjs$/,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  // 시험마다 시나리오 파일을 엔진 안에서 만들고(인기 콘서트는 사건 약 60만 건) 같은 개발 서버를 쓴다. 엔진 셋을 겹쳐 돌리면 메모리가 몰려 하나씩 돈다.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // junit은 시험 ID 대조(tools/ci/trace-check.mjs --report)가 읽는다
  reporter: [['list'], ['json', { outputFile: 'reports/forensics-files.json' }], ['junit', { outputFile: 'reports/forensics-files.xml' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: VIEWPORT, launchOptions: { args: ['--enable-unsafe-swiftshader'] } },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: VIEWPORT } },
    { name: 'firefox', use: firefoxUse({ viewport: VIEWPORT }) },
  ],
  webServer: {
    command: `corepack pnpm --dir ../.. --filter @peaket/forensics exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // FX-T8 ⑧: 운영 화면(/operating.html)이 같은 출처로 replay-export를 부르게 해 page.route 대역이 받는다
    env: { VITE_OPS_API_ORIGIN: `http://127.0.0.1:${PORT}` },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
