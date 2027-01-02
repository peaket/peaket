// unit·contract tests (Vitest). 공용 패키지는 소스로 읽는다(빌드 없이 시험, packages/platform과 같은 방식).
// 실행: pnpm --filter @peaket/ticket-svc test. test/**/*.test.ts만 고르고, 시험이 하나도 없으면 실패한다.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { withIsolation } from '../../packages/config/vitest/isolation.mjs';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

// 위험한 시험 파일만 격리하고 나머지는 불러온 모듈을 함께 쓴다(ADR-0454)
export default withIsolation(
  defineConfig({
    resolve: {
      alias: [
        { find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') }, { find: /^@peaket\/platform\/named-problem$/, replacement: src('../../packages/platform/src/named-problem.ts') },
        { find: /^@peaket\/platform\/stream-worker$/, replacement: src('../../packages/platform/src/stream-worker.ts') },
      ],
    },
    test: {
      ...testReport(),
      environment: 'node',
      include: ['test/**/*.test.ts'],
      passWithNoTests: false,
    },
  }),
  { root: src('.') },
);
