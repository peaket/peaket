// 단위 시험(Vitest 하나, docs/frontend.md §5.17). 브라우저 모듈 API를 서버 node 환경으로 본다.
// 공용 서버 패키지의 순수 하위 경로는 소스를 바로 읽는다(서비스 시험과 같은 방식, 빌드 dist에 기대지 않게).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { testReport } from '../config/vitest/report.mjs';

const src = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@peaket\/platform\/pii-text$/, replacement: src('../../packages/platform/src/pii-text.ts') },
      { find: /^@peaket\/platform\/browser-event$/, replacement: src('../../packages/platform/src/browser-event.ts') },
      { find: /^@peaket\/platform\/sentry-dsn$/, replacement: src('../../packages/platform/src/sentry-dsn.ts') },
    ],
  },
  test: { ...testReport(), environment: 'node', include: ['test/**/*.test.ts'], passWithNoTests: false },
});
