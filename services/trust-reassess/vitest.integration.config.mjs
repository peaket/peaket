// trust-reassess 통합 시험(실제 Kafka·Valkey·ClickHouse 컨테이너). 작성만 하고 이 시험 커밋에서는 실행하지 않는다.
// Docker 게이트를 잡은 뒤 `pnpm --filter @peaket/trust-reassess test:integration`으로 돌린다.
import { fileURLToPath } from 'node:url';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default {
  resolve: {
    alias: [
      { find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') },
      { find: /^@peaket\/platform\/stream-worker$/, replacement: src('../../packages/platform/src/stream-worker.ts') },
      { find: /^@peaket\/platform\/avro$/, replacement: src('../../packages/platform/src/avro-entry.ts') },
      { find: /^@peaket\/contracts\/avro$/, replacement: src('../../packages/contracts/src/gen/avro/index.ts') },
      { find: /^@peaket\/contracts\/asyncapi$/, replacement: src('../../packages/contracts/src/gen/asyncapi/model/index.ts') },
    ],
  },
  test: {
    ...testReport(),
    environment: 'node',
    include: ['test-int/**/*.int.test.ts'],
    passWithNoTests: false,
    testTimeout: 120_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
};
