// edge-flag-writer 단위 시험. 실제 AWS 없이 흉내 저장소(test/fake-kvs.ts, node:http)로 규칙·차례·마감을 본다.
import { defineConfig } from 'vitest/config';
import { testReport } from '../../packages/config/vitest/report.mjs';

export default defineConfig({
  test: {
    ...testReport(),
    environment: 'node',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    testTimeout: 30_000,
  },
});
