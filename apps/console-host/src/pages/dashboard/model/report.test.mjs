// 공연 리포트와 결정 기록의 이름표·판정·양식 규칙(docs/features/analytics.md §6.4·§8.2·§10.3).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/api/live/live.test.resolve.mjs', import.meta.url);
const { effectOf, emptyDraft, inputOf, problemsOf } = await import('./decision-draft.ts');
const { conditionText, metricLabel, metricValueText, ruleLabel } = await import('./report-text.ts');
const { baselineText, byVerdict, deferText, latestDone, verdictOf, verdictSummary, versionsOf } = await import('./report-view.ts');

const dbt = (file) => readFileSync(new URL(`../../../../../../data/models/metrics/${file}`, import.meta.url), 'utf8');
const UNKNOWN = '이름을 모르는';

test('SCR-029 지표 사전과 결정 규칙의 모든 이름에 한국어 이름표가 있다', () => {
  const metrics = [...dbt('metrics.yml').matchAll(/- \{ num: \d+, name: (\w+), label: (?:"([^"]+)"|([^,]+)),/g)].map((m) => ({ name: m[1], label: m[2] ?? m[3] }));
  assert.ok(metrics.length > 35, `지표 사전을 읽지 못했다(${metrics.length}개)`);
  for (const { name, label } of metrics) {
    const shown = metricLabel(name);
    assert.equal(shown.includes(UNKNOWN), false, `${name} 이름표가 없다`);
    // 단위는 값에 붙여 보이므로 이름표에서는 괄호 속 단위를 뺀다
    assert.ok(label.startsWith(shown) || shown.startsWith(label), `${name}: 사전은 '${label}', 화면은 '${shown}'`);
  }
  const rules = [...dbt('rules.yml').matchAll(/- \{ id: (\w+), metric: (\w+)/g)].map((m) => m[1]);
  assert.equal(rules.length, 18);
  for (const rule of rules) assert.equal(ruleLabel(rule).includes(UNKNOWN), false, `${rule} 이름표가 없다`);
});

test('SCR-029 값과 조건은 지표의 단위로 적고, 모르는 이름의 코드를 보이지 않는다', () => {
  assert.equal(metricValueText('admission_to_purchase_rate', 0.208), '20.8%');
  assert.equal(metricValueText('sold_out_minutes', 25), '25분');
  assert.equal(metricValueText('sales_amount', 1234567), '1,234,567원');
  assert.equal(metricValueText('cs_count', undefined), '—');
  assert.equal(conditionText('admission_to_purchase_rate', '< 0.83'), '83% 미만');
  assert.equal(conditionText('cost_per_1000', '> 1.3 × 같은 규모 중앙값'), '같은 규모 중앙값의 1.3배 초과');
  assert.equal(conditionText('limit_exhaust_rate', '> 0 (같은 규모 3사분위)'), '같은 규모 3사분위 초과');
  assert.equal(conditionText('cs_count', undefined), null);
  assert.equal(metricLabel('secret_code').includes('secret_code'), false);
});

test('SCR-029 경계는 걸림도 안 걸림도 아니고, 표는 살필 것부터 보인다', () => {
  const checks = [
    { rule: 'a', verdict: 'NOT_TRIGGERED' },
    { rule: 'b', verdict: 'DEFERRED', deferReason: 'SAMPLE_TOO_SMALL' },
    { rule: 'c', verdict: 'NOT_TRIGGERED', borderline: true },
    { rule: 'd', verdict: 'TRIGGERED' },
  ];
  assert.deepEqual(checks.map(verdictOf), ['clear', 'deferred', 'borderline', 'triggered']);
  assert.deepEqual(byVerdict(checks).map((c) => c.rule), ['d', 'c', 'b', 'a']);
  assert.equal(verdictSummary(checks), '걸림 1 · 경계 1 · 안 걸림 1 · 판정 보류 1');
  assert.equal(deferText(checks[1]), '표본이 모자랍니다');
  assert.equal(deferText({ verdict: 'DEFERRED' }), '견줄 같은 규모 공연이 모자랍니다');
});

test('SCR-029 기준선은 같은 규모 공연 수에 따라 없음·범위·가운데 값으로 보인다', () => {
  const metric = { name: 'hold_expiry_rate', baselineMin: 0.1, baselineMax: 0.2, baselineMedian: 0.15, baselineQ1: 0.12, baselineQ3: 0.18 };
  assert.equal(baselineText({ ...metric, baselineCount: 2 }), '기준선 없음(같은 규모 공연 3회 미만)');
  assert.equal(baselineText({ ...metric, baselineCount: 9 }), '기준선 10%~20%(9회, 근거 약함)');
  assert.equal(baselineText({ ...metric, baselineCount: 10 }), '기준선 가운데 값 15%, 보통 12%~18%(10회)');
  assert.equal(baselineText({ name: 'cs_count' }), '기준선 없음');
});

test('SCR-029 판 목록은 R0~R3 차례이고 처음에는 나온 것 가운데 가장 뒤의 판을 연다', () => {
  const versions = versionsOf([{ stage: 'R2', status: 'PENDING' }, { stage: 'R1', status: 'DONE' }, { stage: 'R0', status: 'DONE' }, { stage: 'R3', status: 'DELAYED' }]);
  assert.deepEqual(versions.map((v) => [v.stage, v.status]), [['R0', 'done'], ['R1', 'done'], ['R2', 'pending'], ['R3', 'delayed']]);
  assert.equal(latestDone(versions), 'R1');
  assert.deepEqual(versionsOf([]), []);
  assert.equal(latestDone([]), null);
});

const REPORT = {
  ruleChecks: [
    { rule: 'admission_to_purchase_rate', verdict: 'TRIGGERED', metric: 'admission_to_purchase_rate', threshold: '< 0.83' },
    { rule: 'hold_expiry_rate', verdict: 'DEFERRED', metric: 'hold_expiry_rate', threshold: '> 0.3' },
  ],
};

test('F-04-21 결정 양식은 걸린 규칙만 계기로 두고, 기대 효과를 그 규칙의 반대쪽으로 채운다', () => {
  const draft = emptyDraft(REPORT);
  assert.equal(draft.rule, 'admission_to_purchase_rate');
  assert.deepEqual([draft.metric, draft.direction, draft.goal], ['admission_to_purchase_rate', '>=', '83']);
  assert.deepEqual(effectOf({ metric: 'sold_out_minutes', threshold: '> 22' }), { metric: 'sold_out_minutes', direction: '<=', goal: '22' });
});

test('F-04-21 결정 양식은 필수 칸을 모두 보고, 목표를 서버가 견줄 수 있는 글(비율은 0~1)로 보낸다', () => {
  const draft = emptyDraft(REPORT);
  assert.deepEqual(Object.keys(problemsOf(draft)).sort(), ['decision', 'revertCondition', 'summary']);
  const filled = { ...draft, summary: ' 전환율이 낮다 ', decision: '목표를 낮춘다', revertCondition: '매진이 22분을 넘으면', goal: '60.5' };
  assert.deepEqual(problemsOf(filled), {});
  assert.deepEqual(problemsOf({ ...filled, goal: '육십', checkAfterEvents: '0' }), { goal: '목표 값을 숫자로 적어 주세요', checkAfterEvents: '확인할 회차 수를 1 이상으로 적어 주세요' });
  assert.deepEqual(inputOf(filled, 'ev', 'R1'), {
    eventId: 'ev',
    triggerRule: 'admission_to_purchase_rate',
    triggerStage: 'R1',
    kind: 'OPERATING_DEFAULT',
    evidenceStrength: 'WEAK',
    summary: '전환율이 낮다',
    decision: '목표를 낮춘다',
    expectedEffect: { metric: 'admission_to_purchase_rate', target: '>=0.605', checkAfterEvents: 2 },
    revertCondition: '매진이 22분을 넘으면',
  });
});
