// 실측(PC) 측정(F-06-9-load L2, N-T32 ㉑). pnpm sim [이름]. CI에서 돌지 않는다. Docker 엔진이 있어야 하고, 다른 측정·시험과 함께 돌리지 않는다
// (notify §4.10.4 '부하 시험 무대' ②). services/queue-svc/vitest.sim.config.mjs와 같은 꼴이다.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') }, { find: /^@peaket\/platform\/named-problem$/, replacement: src('../../packages/platform/src/named-problem.ts') },
      { find: /^@peaket\/platform\/stream-worker$/, replacement: src('../../packages/platform/src/stream-worker.ts') },
    ],
  },
  test: {
    // CI가 PEAKET_TEST_REPORT를 주면 JSON 보고서도 남긴다(ASVS 태그 리포트, BOT-162)
    ...testReport(),
    environment: 'node',
    include: ['test-sim/**/*.sim.test.ts'],
    passWithNoTests: false,
    fileParallelism: false,
    // 기본값. 15분 부하 시험은 자기 시간 한도(앞 여유 + 부하 + 비우기)를 따로 둔다
    testTimeout: 600_000,
    hookTimeout: 300_000,
  },
});
