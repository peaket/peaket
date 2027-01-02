// 단위 시험(Vitest). 공용 패키지는 원본으로 잇는다(빌드 없이 시험, packages/platform과 같은 방식).
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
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
      // CI가 PEAKET_TEST_REPORT를 주면 JSON 보고서도 남긴다(ASVS 태그 리포트, BOT-162)
      ...testReport(),
      environment: 'node',
      include: ['test/**/*.test.ts'],
      // 다른 서비스와 같은 30초: CI 부하에서 앱 첫 부팅·http.inject가 Vitest 기본 5,000ms를 넘는 반복 흔들림이 있었다(FIX-mergetrain-2026-12-09).
      // 재시도·고정 대기가 아니라 상한만 올린다. 30초를 계속 넘는 시험은 진짜 느린 시험이라 통과로 뭉개지 않고 조사한다.
      testTimeout: 30_000,
      // F-04-15 마이그레이션 시험(migration-0056·0060)은 node:test로 쓴 고정 시험이라 Vitest 밖에서 `node --test`로 돈다(package.json test).
      exclude: [...configDefaults.exclude, 'test/migration-*.test.ts'],
      passWithNoTests: false,
    },
  }),
  { root: src('.') },
);
