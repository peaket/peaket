// ops-svc 단위 시험. 실제 PostgreSQL·Kafka·gRPC는 heavy gate의 test-int가 본다.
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
      testTimeout: 30_000,
    },
  }),
  { root: src('.') },
);
