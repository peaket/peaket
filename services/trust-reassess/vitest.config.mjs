// trust-reassess 단위 시험. 실제 Kafka·Valkey·ClickHouse는 test-int가 본다.
// 패키지(node_modules)가 아직 없으므로 시험은 @peaket/platform·@peaket/contracts 원본을 상대 경로로 읽는다.
// defineConfig를 쓰지 않는다: 이 시험 커밋에는 아직 작업 공간 패키지가 없어 'vitest/config'를 풀 수 없다.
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
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    testTimeout: 30_000,
  },
};
