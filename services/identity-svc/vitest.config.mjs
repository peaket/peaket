// 단위 시험(Vitest). 공용 패키지는 원본으로 잇는다(빌드 없이 시험, packages/platform과 같은 방식).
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
        // OTel SDK 시작(추적 시험, test/outbound-trace.test.ts)도 원본으로 잇는다
        { find: /^@peaket\/platform\/telemetry$/, replacement: src('../../packages/platform/src/telemetry.ts') },
      ],
    },
    test: {
      // CI가 PEAKET_TEST_REPORT를 주면 JSON 보고서도 남긴다(ASVS 태그 리포트, BOT-162)
      ...testReport(),
      environment: 'node',
      include: ['test/**/*.test.ts'],
      passWithNoTests: false,
    },
  }),
  { root: src('.') },
);
