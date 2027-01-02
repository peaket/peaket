// 단위 시험(Vitest). 공용 패키지·결제 모듈·시뮬레이터는 원본으로 잇는다(빌드 없이 시험, packages/platform과 같은 방식).
// 실행: pnpm --filter @peaket/v0-monolith test [파일]. Docker·DB 없이 돈다.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') }, { find: /^@peaket\/platform\/named-problem$/, replacement: src('../../packages/platform/src/named-problem.ts') },
      { find: /^@peaket\/payment-svc\/payment$/, replacement: src('../payment-svc/src/modules/payment/index.ts') },
      { find: /^@peaket\/pg-simulator$/, replacement: src('../pg-simulator/src/index.ts') },
    ],
  },
  test: {
    // CI가 PEAKET_TEST_REPORT를 주면 JSON 보고서도 남긴다(ASVS 태그 리포트, BOT-162)
    ...testReport(),
    environment: 'node',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
  },
});
