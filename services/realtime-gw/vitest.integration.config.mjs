// realtime-gw 통합 시험(실제 Valkey 컨테이너와 WebSocket 클라이언트, BUILD_ORDER HOT-090). Docker 엔진이 없으면 실패한다(건너뛰지 않는다).
// 실행: pnpm --filter @peaket/realtime-gw test:integration
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [{ find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') }, { find: /^@peaket\/platform\/named-problem$/, replacement: src('../../packages/platform/src/named-problem.ts') }],
  },
  test: {
    ...testReport(),
    environment: 'node',
    include: ['test-int/**/*.int.test.ts'],
    passWithNoTests: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
