// ci-node.yml의 통합 단계 가림 없애기(CIFIX-3 계획 2.2, docs/devops.md §3.1 ci-node.yml 행).
// 통합 시험 단계에 `if`가 없으면 앞 통합 단계(예 platform D-T34)의 실패에 뒤 서비스 통합 단계가 모두 건너뛴다(PR #79 실행 47230887887).
// 그래서 앞이 되는 단계(node 잡은 타입 검사·단위 시험·빌드 id: turbo, integration 잡은 설치 id: install) 뒤의 모든 검사 단계가
// "취소되지 않았고 그 단계가 통과했으면" 앞 검사의 실패와 상관없이 돌고, 실패는 그대로 잡 실패로 남는지(continue-on-error 없음) 본다.
// 시험 담당(claude-lane1-CIFIX3-test)이 구현 전에 썼다(ADR-0372). FIX-ci-split(ADR-0453 결정 2)에서 통합 시험이 integration 잡의 네 무리로
// 옮겨 가, 같은 뜻을 두 잡에서 본다(시험 담당 ci-split-test). 무리 나눔 자체는 ci-split.test.mjs CIS ①이 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NODE_GUARD = "${{ !cancelled() && steps.turbo.outcome == 'success' }}";
const GROUP_GUARD = /^\$\{\{ !cancelled\(\) && steps\.install\.outcome == 'success' && matrix\.group == '[a-z]' \}\}$/;

const runOf = (s) => (typeof s.run === 'string' ? s.run : '');
const label = (s) => (runOf(s) ? runOf(s).split('\n')[0].trim() : `uses: ${s.uses ?? s.name ?? '?'}`);

function stepsOf(name) {
  const doc = parse(readFileSync(join(ROOT, '.github/workflows/ci-node.yml'), 'utf8'));
  const steps = doc?.jobs?.[name]?.steps;
  assert.ok(Array.isArray(steps) && steps.length > 0, `ci-node.yml에 ${name} 잡 단계가 없다`);
  return steps;
}
/** 검사가 끝나고 보고서를 모으거나 올리는 첫 단계의 자리. 그 앞까지의 모든 단계(`run`·`uses` 모두, 시험 리뷰 TRC3-03)를 본다 */
function reportAt(steps, from, name) {
  const at = steps.findIndex((s, i) => i > from && (/^actions\/upload-artifact@/.test(s.uses ?? '') || (/test-report/.test(runOf(s)) && !/test:integration/.test(runOf(s)))));
  assert.ok(at > from, `${name} 잡에 검사 단계 뒤 보고서 단계가 없다`);
  return at;
}
/** node 잡: turbo 단계(타입 검사·단위 시험·빌드)와 그 뒤 보고서 단계 앞까지 */
function nodeSlice() {
  const steps = stepsOf('node');
  const turbo = steps.findIndex((s) => /turbo run typecheck test build/.test(runOf(s)));
  assert.ok(turbo >= 0, 'node 잡에 turbo run typecheck test build 단계가 없다');
  return { turbo: steps[turbo], between: steps.slice(turbo + 1, reportAt(steps, turbo, 'node')) };
}
/** integration 잡: 첫 의존 빌드·통합 시험 단계부터 보고서 단계 앞까지 */
function integrationSlice() {
  const steps = stepsOf('integration');
  const first = steps.findIndex((s) => /test:integration|turbo run build/.test(runOf(s)));
  assert.ok(first >= 0, 'integration 잡에 의존 빌드·통합 시험 단계가 없다');
  return { steps, first, between: steps.slice(first, reportAt(steps, first, 'integration')) };
}

test('CIFIX3 ① ⓐ ci-node의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: 조건이 보는 단계에 id(node 잡 turbo, integration 잡 install)가 있다', () => {
  const { turbo } = nodeSlice();
  assert.equal(turbo.id, 'turbo', `turbo run typecheck test build 단계의 id가 turbo가 아니다(지금 ${JSON.stringify(turbo.id)})`);
  const { steps, first } = integrationSlice();
  const install = steps.findIndex((s) => /^pnpm install --frozen-lockfile\s*$/.test(runOf(s)));
  assert.ok(install >= 0 && install < first, 'integration 잡의 설치 단계가 의존 빌드·통합 시험보다 앞에 없다');
  assert.equal(steps[install].id, 'install', `integration 잡 설치 단계의 id가 install이 아니다(지금 ${JSON.stringify(steps[install].id)})`);
});

test('CIFIX3 ① ⓑ ci-node의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: 보고서 앞 단계마다 정확한 if가 있다', () => {
  const show = (s) => `${label(s)} (if: ${JSON.stringify(s.if ?? null)})`;
  assert.deepEqual(nodeSlice().between.filter((s) => s.if !== NODE_GUARD).map(show), [], `node 잡: if: ${NODE_GUARD}가 없거나 다른 단계`);
  assert.deepEqual(integrationSlice().between.filter((s) => !GROUP_GUARD.test(String(s.if ?? ''))).map(show), [], `integration 잡: if가 ${GROUP_GUARD}에 맞지 않는 단계`);
});

test('CIFIX3 ① ⓒ ci-node의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: 그 단계들은 continue-on-error로 실패를 삼키지 않는다', () => {
  const swallowing = [...nodeSlice().between, ...integrationSlice().between].filter((s) => Object.hasOwn(s, 'continue-on-error')).map(label);
  assert.deepEqual(swallowing, [], 'continue-on-error가 달린 단계(실패가 잡 실패로 남아야 한다)');
});

test('CIFIX3 ① ⓓ ci-node의 통합 단계는 앞 통합 단계 실패에 가려지지 않는다: 자른 범위가 비지 않고 통합·린트 단계를 모두 품는다', () => {
  // 빈 목록이면 ⓑⓒ가 조용히 통과한다. 범위가 린트·보고 도움 시험·의존 빌드·통합 단계를 실제로 품는지 본다
  const node = nodeSlice().between.map(runOf);
  assert.ok(node.some((r) => /^pnpm lint\s*$/.test(r.trim())), 'node 범위에 pnpm lint 단계가 없다');
  assert.ok(node.some((r) => r.includes('packages/config/vitest/report.test.mjs')), 'node 범위에 report.test.mjs 단계가 없다');
  const { steps, between } = integrationSlice();
  const count = (list, re) => list.filter((s) => re.test(runOf(s))).length;
  for (const [what, re] of [['서비스 의존 빌드', /turbo run build --filter=/], ['test:integration', /test:integration/]]) {
    assert.ok(count(steps, re) > 0, `integration 잡에 ${what} 단계가 없다`);
    assert.equal(count(between, re), count(steps, re), `integration 범위 밖에 ${what} 단계가 있다(보고서 단계 뒤)`);
  }
});
