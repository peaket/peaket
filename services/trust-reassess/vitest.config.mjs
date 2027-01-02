// trust-reassess 단위 시험. 실제 Kafka·Valkey·ClickHouse는 test-int가 본다.
// 공용 패키지는 빌드본(dist) 대신 원본(ts)을 상대 경로로 읽는다(패키지를 먼저 빌드하지 않아도 시험이 돈다).
// defineConfig를 쓰지 않는다: 이 설정은 별칭·시험 보고서 도우미와 시험 값 몇 개뿐이라 타입 도움 없이도 읽힌다.
import { fileURLToPath } from 'node:url';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default {
  resolve: {
    alias: [
      { find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') }, { find: /^@peaket\/platform\/named-problem$/, replacement: src('../../packages/platform/src/named-problem.ts') },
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
