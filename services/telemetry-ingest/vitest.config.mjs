// telemetry-ingest 단위 시험(V-T56 ②③④). 공용 패키지는 소스로 읽는다(빌드 없이 시험, packages/platform과 같은 방식).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testReport } from '../../packages/config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@peaket\/platform$/, replacement: src('../../packages/platform/src/index.ts') }, { find: /^@peaket\/platform\/named-problem$/, replacement: src('../../packages/platform/src/named-problem.ts') },
      { find: /^@peaket\/contracts\/asyncapi$/, replacement: src('../../packages/contracts/src/gen/asyncapi/model/index.ts') },
    ],
  },
  test: {
    ...testReport(),
    environment: 'node',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    // 다른 서비스와 같은 30초. 공용 플랫폼 모듈의 변환·적재는 여기 들지 않는다(test/support.ts가 파일 위에서 가져온다)
    testTimeout: 30_000,
  },
});
