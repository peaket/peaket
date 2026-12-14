// F0112L ⑦의 빌드·서버·CI 잇기: 프로젝트가 빠지거나 빌드 단계가 없으면 브라우저 시험이 0개로 조용히 통과한다(FIX-sentry-lazy-2026-12-14, INF-010)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('F0112L ⑦ 예산 설정에 error-sdk 프로젝트와 DSN을 넣은 스캐너 빌드의 서버(4124)가 있다', () => {
  const config = read('../playwright.budgets.config.mjs');
  assert.match(config, /name:\s*'error-sdk'/, 'error-sdk 프로젝트가 없다');
  assert.match(config, /error-sdk\\\.spec\\\.mjs/, 'error-sdk 프로젝트가 시험 파일을 고르지 않는다');
  for (const file of ['../playwright.budgets.config.mjs', '../seed-css/serve-all.mjs']) {
    assert.match(read(file), /4124|ERROR_SDK/, `${file}: DSN을 넣은 빌드의 서버가 없다`);
  }
});

test('F0112L ⑦ CI budgets 잡이 예산 검사 앞에서 DSN을 넣은 스캐너 빌드를 만든다', () => {
  const ci = read('../../../.github/workflows/ci-web.yml');
  const job = /\n {2}budgets:\n([\s\S]*?)(?=\n {2}[\w-]+:\n)/.exec(ci)?.[1] ?? '';
  const build = job.indexOf('node budgets/build-error-sdk.mjs');
  const run = job.indexOf('pnpm run budgets');
  assert.ok(build > 0, 'budgets 잡에 build-error-sdk.mjs 단계가 없다');
  assert.ok(run > build, '예산 검사보다 뒤에 빌드한다');
});

test('F0112L ⑦ DSN을 넣은 빌드는 운영 산출 폴더를 덮지 않고 저장소에 남지 않는다', () => {
  const build = read('./build-error-sdk.mjs');
  assert.match(build, /dist-error-sdk/);
  assert.match(build, /VITE_PEAKET_SENTRY_DSN/);
  assert.match(build, /VITE_PEAKET_ENV['"]?\s*:\s*['"]ci['"]/, '평문·가짜 DSN을 받는 환경(ci)이 아니다');
  assert.match(read('../../../.gitignore'), /^dist-error-sdk\/$/m, '.gitignore에 산출 폴더가 없다');
  assert.match(read('../../../eslint.config.mjs'), /dist-error-sdk/, '빌드한 파일까지 뿌리 린트가 본다');
});
