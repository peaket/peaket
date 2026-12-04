// ci-node.yml node 잡의 통합 단계 가림 없애기(CIFIX-3 계획 2.2, docs/devops.md §3.1 ci-node.yml 행).
// 통합 시험 단계에 `if`가 없으면 앞 통합 단계(예 platform D-T34)의 실패에 뒤 서비스 통합 단계가 모두 건너뛴다(PR #79 실행 47230887887).
// 그래서 타입 검사·단위 시험·빌드 단계(id: turbo) 뒤부터 ASVS 보고 단계 앞까지의 모든 `run` 단계가
// "취소되지 않았고 turbo 단계가 통과했으면" 앞 단계 실패와 상관없이 돌고, 실패는 그대로 잡 실패로 남는지(continue-on-error 없음) 본다.
// 시험 담당(claude-lane1-CIFIX3-test)이 구현 전에 썼다(ADR-0372).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GUARD = "${{ !cancelled() && steps.turbo.outcome == 'success' }}";

function nodeSteps() {
  const doc = parse(readFileSync(join(ROOT, '.github/workflows/ci-node.yml'), 'utf8'));
  const steps = doc?.jobs?.node?.steps;
  assert.ok(Array.isArray(steps) && steps.length > 0, 'ci-node.yml에 node 잡 단계가 없다');
  return steps;
}

/** turbo 단계(타입 검사·단위 시험·빌드)의 자리, ASVS 보고 단계의 자리, 그 사이의 모든 단계(`run`·`uses` 모두, 시험 리뷰 TRC3-03) */
function slice() {
  const steps = nodeSteps();
  const turbo = steps.findIndex((s) => typeof s.run === 'string' && /turbo run typecheck test build/.test(s.run));
  assert.ok(turbo >= 0, 'node 잡에 turbo run typecheck test build 단계가 없다');
  const asvs = steps.findIndex((s) => typeof s.run === 'string' && s.run.includes('tools/ci/asvs-report.mjs'));
  assert.ok(asvs > turbo, 'node 잡에 turbo 단계 뒤 ASVS 보고 단계가 없다');
  const between = steps.slice(turbo + 1, asvs);
  return { steps, turbo: steps[turbo], between };
}

const label = (s) => (typeof s.run === 'string' ? s.run.split('\n')[0].trim() : `uses: ${s.uses ?? s.name ?? '?'}`);

test('CIFIX3 ① ⓐ ci-node node 잡의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: turbo 단계에 id: turbo가 있다', () => {
  const { turbo } = slice();
  assert.equal(turbo.id, 'turbo', `turbo run typecheck test build 단계의 id가 turbo가 아니다(지금 ${JSON.stringify(turbo.id)})`);
});

test('CIFIX3 ① ⓑ ci-node node 잡의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: turbo 뒤 ASVS 앞 단계마다 정확한 if가 있다', () => {
  const { between } = slice();
  const missing = between.filter((s) => s.if !== GUARD).map((s) => `${label(s)} (if: ${JSON.stringify(s.if ?? null)})`);
  assert.deepEqual(missing, [], `if: ${GUARD}가 없거나 다른 단계`);
});

test('CIFIX3 ① ⓒ ci-node node 잡의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: 그 단계들은 continue-on-error로 실패를 삼키지 않는다', () => {
  const { between } = slice();
  const swallowing = between.filter((s) => Object.hasOwn(s, 'continue-on-error')).map(label);
  assert.deepEqual(swallowing, [], 'continue-on-error가 달린 단계(실패가 잡 실패로 남아야 한다)');
});

test('CIFIX3 ① ⓓ ci-node node 잡의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: 자른 범위가 비지 않고 통합·린트 단계를 모두 품는다', () => {
  const { steps, between } = slice();
  // 빈 목록이면 ⓑⓒ가 조용히 통과한다. 범위가 린트·보고 도움 시험·통합 단계를 실제로 품는지 본다
  assert.ok(between.length > 0, 'turbo 단계와 ASVS 보고 단계 사이에 단계가 없다');
  const runs = between.filter((s) => typeof s.run === 'string').map((s) => s.run);
  assert.ok(runs.some((r) => /^pnpm lint\s*$/.test(r.trim())), '범위에 pnpm lint 단계가 없다');
  assert.ok(runs.some((r) => r.includes('packages/config/vitest/report.test.mjs')), '범위에 report.test.mjs 단계가 없다');
  assert.ok(runs.some((r) => r.includes('turbo run build --filter=')), '범위에 서비스 의존 빌드 단계가 없다');
  const allInt = steps.filter((s) => typeof s.run === 'string' && /test:integration/.test(s.run)).length;
  const inRange = runs.filter((r) => /test:integration/.test(r)).length;
  assert.ok(allInt > 0, 'node 잡에 test:integration 단계가 없다');
  assert.equal(inRange, allInt, '범위 밖에 test:integration 단계가 있다(turbo 앞이거나 ASVS 뒤)');
});
