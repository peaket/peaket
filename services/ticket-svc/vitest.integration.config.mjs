// ticket-svc 통합 시험(실제 PostgreSQL 18). Docker 엔진이 없으면 실패한다(건너뛰지 않는다).
// 실행: pnpm --filter @peaket/ticket-svc test:integration. test-int/**/*.int.test.ts를 고르고, 시험 하나가 30초·훅이 120초까지 기다린다.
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
    ...testReport(),
    environment: 'node',
    include: ['test-int/**/*.int.test.ts'],
    // 서비스 연결을 슈퍼유저가 아니라 앱 역할로 돌린다(BAS-060 FAG ⑦). 아직 못 도는 파일은 app-role-pending.ts에 까닭과 함께 있다
    setupFiles: [src('../../packages/platform/test-int/app-role.setup.ts')],
    passWithNoTests: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
