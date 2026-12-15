// INF-050-D1: 데모(D) 클라우드 계획의 남은 예산·예산 경보 50·80·100%·구성 선택(05-portfolio-scope §3.1).
// 정본: ADR-0410 결정 5, docs/planning/05-portfolio-scope.md §3.1·§5, docs/devops.md §11,
// 계획 docs/review/plans/INF-050-demo-2026-12-16.md. 실제 AWS·Docker를 부르지 않고 값의 산술과 규칙만 본다.
// 실행(저장소 뿌리): node --test tools/local/demo-cloud-plan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
// 새 이름은 구현 전 트리에 없다. 이름 가져오기로 파일 전체가 멈추지 않게 이름공간으로 읽는다.
import * as cloudPlan from './demo/cloud-plan.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEMO_MJS = join(REPO, 'tools', 'local', 'demo.mjs');
const AREAS = ['runtime', 'database', 'cache', 'messaging', 'analytics', 'ingress', 'observability', 'payment-notify'];
const readPlan = () => parseYaml(readFileSync(cloudPlan.CLOUD_PLAN_FILE, 'utf8'));
const infraKrwOf = (plan) => Math.ceil(plan.components.reduce((n, c) => n + Number(c.hourlyUsd ?? 0), 0) * Number(plan.fxKrwPerUsd) * Number(plan.ttlHours));
const isSortedSame = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

test('INF-050-D1 계획 파일에 남은 예산·예산 경보 50·80·100%·구성 선택 여덟 영역이 있고 검사 결과·CLI JSON이 남은 예산을 낸다', () => {
  assert.equal(typeof cloudPlan.remainingKrwOf, 'function', 'cloud-plan.mjs에 remainingKrwOf가 없다');
  assert.ok(Array.isArray(cloudPlan.REQUIRED_COMPOSITION_AREAS), 'cloud-plan.mjs에 REQUIRED_COMPOSITION_AREAS가 없다');
  assert.ok(isSortedSame(cloudPlan.REQUIRED_COMPOSITION_AREAS, AREAS), `REQUIRED_COMPOSITION_AREAS: ${JSON.stringify(cloudPlan.REQUIRED_COMPOSITION_AREAS)}`);
  assert.deepEqual(cloudPlan.REQUIRED_ALERT_THRESHOLDS, [50, 80, 100]);

  const plan = readPlan();
  assert.equal(plan.spentKrw, 0, '아직 켜지 않았으므로 쓴 돈은 0이어야 한다');
  assert.ok(plan.selection && typeof plan.selection === 'object' && !Array.isArray(plan.selection), 'cloud-plan.yaml에 selection 칸이 없다');
  assert.ok(isSortedSame(Object.keys(plan.selection), AREAS), `selection 영역: ${JSON.stringify(Object.keys(plan.selection))}`);
  for (const area of AREAS) {
    const entry = plan.selection[area];
    assert.ok(entry && typeof entry === 'object', `selection.${area}가 객체가 아니다`);
    assert.ok(typeof entry.choice === 'string' && entry.choice.trim() !== '', `selection.${area}.choice가 비었다`);
    assert.ok(typeof entry.label === 'string' && entry.label.trim() !== '', `selection.${area}.label이 비었다`);
  }
  const alerts = plan.budgetAlerts;
  assert.ok(alerts && typeof alerts === 'object', 'cloud-plan.yaml에 budgetAlerts 칸이 없다');
  assert.deepEqual(alerts.thresholdsPct, [50, 80, 100]);
  assert.equal(alerts.channel, 'email', '소유자 결정 2026-12-06은 이메일 예산 경보다');
  assert.equal(alerts.addressInRepo, false, '실제 예산 경보 주소는 저장소에 적지 않는다');
  assert.equal(alerts.terraformResource, 'aws_budgets_budget.demo');

  const r = cloudPlan.checkCloudPlan(plan);
  assert.equal(r.ok, true, r.problems.join('\n'));
  const infra = infraKrwOf(plan);
  assert.equal(r.infraKrw, infra);
  assert.equal(r.spentKrw, plan.spentKrw);
  assert.equal(r.remainingKrw, plan.budgetKrw - plan.spentKrw);
  assert.equal(r.remainingKrw, cloudPlan.remainingKrwOf(plan));
  assert.ok(r.estimatedKrw <= r.remainingKrw, `${r.estimatedKrw}원 > 남은 예산 ${r.remainingKrw}원`);

  const cli = spawnSync(process.execPath, [DEMO_MJS, 'cloud-plan', '--check', '--json'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(cli.status, 0, `cloud-plan --check 끝 코드 ${cli.status}: ${cli.stderr}`);
  const json = JSON.parse(cli.stdout);
  assert.equal(json.ok, true);
  assert.equal(json.spentKrw, plan.spentKrw);
  assert.equal(json.remainingKrw, plan.budgetKrw - plan.spentKrw);
  assert.equal(json.estimatedKrw, r.estimatedKrw);

  const human = spawnSync(process.execPath, [DEMO_MJS, 'cloud-plan', '--check'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /클라우드 계획이 맞다/);
  assert.match(human.stdout, /남은 예산/);
});

test('INF-050-D1 남은 예산(총 예산 - 쓴 돈)의 경계: 딱 같으면 통과, 1원 모자라면 실패, 음수·초과는 실패', () => {
  const plan = structuredClone(readPlan());
  const base = cloudPlan.checkCloudPlan(plan);
  assert.equal(base.ok, true, base.problems.join('\n'));

  // spentKrw=0일 때 총 예산이 추정 비용과 딱 같으면 통과(≤)
  const exact = cloudPlan.checkCloudPlan({ ...plan, spentKrw: 0, budgetKrw: base.estimatedKrw });
  assert.equal(exact.ok, true, `딱 같으면 통과여야 한다: ${exact.problems.join('\n')}`);
  assert.equal(exact.remainingKrw, base.estimatedKrw);

  const short = cloudPlan.checkCloudPlan({ ...plan, spentKrw: 0, budgetKrw: base.estimatedKrw - 1 });
  assert.equal(short.ok, false, '총 예산이 1원 모자라는데 통과했다');
  assert.equal(short.remainingKrw, base.estimatedKrw - 1);
  assert.ok(
    short.problems.some((p) => p.includes('남은 예산') && p.includes('예산') && p.includes('넘었다')),
    `문제 문구에 남은 예산·예산·넘었다가 없다: ${short.problems.join(' / ')}`,
  );

  // 이미 쓴 돈이 있으면 남은 예산은 총 예산에서 쓴 돈을 뺀 값이다
  const spentExact = cloudPlan.checkCloudPlan({ ...plan, spentKrw: 5_000, budgetKrw: base.estimatedKrw + 5_000 });
  assert.equal(spentExact.ok, true, spentExact.problems.join('\n'));
  assert.equal(spentExact.remainingKrw, base.estimatedKrw);
  const spentShort = cloudPlan.checkCloudPlan({ ...plan, spentKrw: 5_001, budgetKrw: base.estimatedKrw + 5_000 });
  assert.equal(spentShort.ok, false, '남은 예산이 1원 모자라는데 통과했다');
  assert.equal(spentShort.remainingKrw, base.estimatedKrw - 1);

  const negative = cloudPlan.checkCloudPlan({ ...plan, spentKrw: -1 });
  assert.equal(negative.ok, false, 'spentKrw가 음수인데 통과했다');
  assert.ok(negative.problems.some((p) => p.includes('spentKrw')), negative.problems.join('\n'));

  const over = cloudPlan.checkCloudPlan({ ...plan, spentKrw: plan.budgetKrw + 1 });
  assert.equal(over.ok, false, 'spentKrw가 총 예산보다 큰데 통과했다');
  assert.ok(over.problems.some((p) => p.includes('spentKrw')), over.problems.join('\n'));
});

test('INF-050-D1 예산 경보 50·80·100%·이메일·주소 저장소 밖 규칙을 어기면 각각 실패한다', () => {
  const base = readPlan();
  const ok = cloudPlan.checkCloudPlan(base);
  assert.equal(ok.ok, true, `기준 파일이 통과하지 않는다: ${ok.problems.join('\n')}`);
  const cases = [
    ['budgetAlerts 없음', (p) => delete p.budgetAlerts, ['budgetAlerts']],
    ['thresholdsPct 없음', (p) => delete p.budgetAlerts.thresholdsPct, ['budgetAlerts', 'thresholdsPct']],
    ['50 빠짐', (p) => (p.budgetAlerts.thresholdsPct = [80, 100]), ['budgetAlerts', 'thresholdsPct']],
    ['80 빠짐', (p) => (p.budgetAlerts.thresholdsPct = [50, 100]), ['budgetAlerts', 'thresholdsPct']],
    ['100 빠짐', (p) => (p.budgetAlerts.thresholdsPct = [50, 80]), ['budgetAlerts', 'thresholdsPct']],
    ['중복', (p) => (p.budgetAlerts.thresholdsPct = [50, 50, 100]), ['budgetAlerts', 'thresholdsPct']],
    ['네 개', (p) => (p.budgetAlerts.thresholdsPct = [50, 80, 90, 100]), ['budgetAlerts', 'thresholdsPct']],
    ['채널이 이메일이 아님', (p) => (p.budgetAlerts.channel = 'slack'), ['budgetAlerts', 'email']],
    ['addressInRepo 참', (p) => (p.budgetAlerts.addressInRepo = true), ['budgetAlerts', 'addressInRepo']],
    ['addressInRepo 없음', (p) => delete p.budgetAlerts.addressInRepo, ['budgetAlerts', 'addressInRepo']],
    ['terraformResource 다름', (p) => (p.budgetAlerts.terraformResource = 'aws_budgets_budget.other'), ['budgetAlerts', 'terraformResource']],
  ];
  for (const [label, mutate, words] of cases) {
    const plan = structuredClone(base);
    mutate(plan);
    const r = cloudPlan.checkCloudPlan(plan);
    assert.equal(r.ok, false, `${label}: 통과했다`);
    assert.ok(
      r.problems.some((p) => words.every((w) => p.includes(w))),
      `${label}: 문제 문구에 ${words.join('·')}가 없다: ${r.problems.join(' / ')}`,
    );
  }
});

test('INF-050-D1 구성 선택 여덟 영역을 어기면 해당 영역 이름을 담아 실패한다', () => {
  const base = readPlan();
  const ok = cloudPlan.checkCloudPlan(base);
  assert.equal(ok.ok, true, ok.problems.join('\n'));
  const cases = [
    ['selection 없음', (p) => delete p.selection, ['selection']],
    ['analytics 빠짐', (p) => delete p.selection.analytics, ['selection.analytics']],
    ['runtime choice 빔', (p) => (p.selection.runtime.choice = ' '), ['selection.runtime', 'choice']],
    ['payment-notify label 빔', (p) => (p.selection['payment-notify'].label = ''), ['selection.payment-notify', 'label']],
    ['database가 문자열', (p) => (p.selection.database = 'container-postgres'), ['selection.database']],
  ];
  for (const [label, mutate, words] of cases) {
    const plan = structuredClone(base);
    mutate(plan);
    const r = cloudPlan.checkCloudPlan(plan);
    assert.equal(r.ok, false, `${label}: 통과했다`);
    assert.ok(
      r.problems.some((p) => words.every((w) => p.includes(w))),
      `${label}: 문제 문구에 ${words.join('·')}가 없다: ${r.problems.join(' / ')}`,
    );
  }
});
