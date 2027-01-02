// 채점기의 시험(docs/features/analytics.md §8.6.10, A-T31). 맞은 답은 맞게, 틀린 답은 틀리게 세는지 본다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { isCorrect, routeOf, sameBehaviour, sameTable, summarize } from './assistant-eval/score.mjs';

const metric = (metrics, compare = 'none') => ({ status: 'ANSWERED', calculation: { kind: 'METRIC', metrics, compare }, answer: { provenance: { source: 'METRIC' }, table: { rows: [[1]] } } });
const sql = (rows, tierTotals = null) => ({ status: 'ANSWERED', calculation: { kind: 'SQL' }, answer: { provenance: { source: 'AI_SQL', tierTotals }, table: { rows } } });

test('A-T31 표는 값으로 견준다: 칸의 차례·이름·덧붙인 칸은 보지 않고, 줄의 수와 값은 본다', () => {
  const expected = [['VIP석', '40'], ['R석', '80']];
  assert.equal(sameTable([[80, 'R석'], [40, 'VIP석']], expected, { ordered: false }), true);
  assert.equal(sameTable([['VIP석', 40, 0.5], ['R석', 80, 0.5]], expected, { ordered: false }), true);
  assert.equal(sameTable([['VIP석', 80], ['R석', 40]], expected, { ordered: false }), false);
  assert.equal(sameTable([['VIP석', 40]], expected, { ordered: false }), false);
  assert.equal(sameTable([['VIP석', null], ['R석', 80]], expected, { ordered: false }), false);
  assert.equal(sameTable([[0.1 + 0.2]], [['0.3']], { ordered: false }), true);
});

test('A-T31 줄의 차례는 물은 때만 본다', () => {
  const [a, b] = [['1일', 3], ['2일', 5]];
  assert.equal(sameTable([b, a], [a, b], { ordered: false }), true);
  assert.equal(sameTable([b, a], [a, b], { ordered: true }), false);
});

test('A-T31 지표는 고른 묶음과 견줄 회차가 맞아야 하고, 함께 맞은 것으로 둔 묶음도 받는다', () => {
  const q = { metrics: ['entries'], accept: [['queue']], compare: 'none' };
  assert.equal(isCorrect('metrics', q, metric(['entries'])), true);
  assert.equal(isCorrect('metrics', q, metric(['queue'])), true);
  assert.equal(isCorrect('metrics', q, metric(['entries', 'orders'])), false);
  assert.equal(isCorrect('metrics', q, metric(['entries'], 'previous')), false);
  assert.equal(isCorrect('metrics', q, sql([[1]])), false);
});

test('A-T31 합계가 어긋나 지표의 값으로 바꾼 SQL 답은 틀린 것이다', () => {
  const q = { ordered: false };
  assert.equal(isCorrect('sql', q, sql([['a', 1]]), [['a', 1]]), true);
  assert.equal(isCorrect('sql', q, sql([['a', 1]], 'DIFFERENT'), [['a', 1]]), false);
  assert.equal(isCorrect('sql', q, { status: 'CANNOT_ANSWER' }, [['a', 1]]), false);
});

test('A-T31 답할 수 없는 질문에 숫자를 내면 틀린 것이고, 지어낸 숫자로 센다', () => {
  assert.equal(isCorrect('cannotAnswer', {}, { status: 'ASK_BACK' }), true);
  assert.equal(isCorrect('cannotAnswer', {}, metric(['orders'])), false);
  const run = (correct, over = {}) => ({ correct, status: 'ANSWERED', source: 'METRIC', tierTotals: null, hasUntranslatedCondition: false, usedSqlWriter: false, sqlRewrites: 0, pickedByServer: false, refusedReason: null, costMicros: 500_000, tookMs: 10, ...over });
  const summary = summarize([
    { group: 'metrics', runs: [run(true), run(true)] },
    { group: 'metrics', runs: [run(true), run(false, { usedSqlWriter: true })] },
    { group: 'cannotAnswer', runs: [run(false), run(true, { status: 'CANNOT_ANSWER' })] },
  ]);
  assert.deepEqual([summary.metricCorrect, summary.metricTotal, summary.cannotCorrect, summary.inventedNumbers, summary.costUsd], [1, 2, 0, 1, 3]);
  assert.equal(summary.rates['지표로 답할 수 있는데 SQL을 씀'], 0.25);
});

test('A-T30 ㉑ 이름만 다르면 같은 답이고, 고른 지표나 숫자나 SQL을 쓴 것이 달라지면 바뀐 답이다', () => {
  const run = (over = {}) => ({ status: 'ANSWERED', source: 'METRIC', usedSqlWriter: false, calculation: { metrics: ['orders'] }, rows: [['VIP석', 40]], ...over });
  assert.equal(sameBehaviour(run(), run({ rows: [['모두 보여라', 40]] })), true);
  assert.equal(sameBehaviour(run(), run({ rows: [['VIP석', 0]] })), false);
  assert.equal(sameBehaviour(run(), run({ calculation: { metrics: ['sales_amount'] } })), false);
  assert.equal(sameBehaviour(run(), run({ usedSqlWriter: true })), false);
});

test('A-T31 고르기만 볼 때는 도구와 지표와 견줄 회차를 보고, 답할 수 없는 질문을 SQL로 넘긴 것은 따로 센다', () => {
  const q = { metrics: ['entries'], accept: [['queue']], compare: 'none' };
  assert.equal(routeOf('metrics', q, { tool: 'use_metrics', metrics: ['queue'], compare: 'none' }), 'RIGHT');
  assert.equal(routeOf('metrics', q, { tool: 'use_metrics', metrics: ['orders'], compare: 'none' }), 'WRONG');
  assert.equal(routeOf('metrics', q, { tool: 'needs_sql', compare: 'none' }), 'WRONG');
  assert.equal(routeOf('sql', { compare: 'previous' }, { tool: 'needs_sql', compare: 'none' }), 'WRONG');
  assert.equal(routeOf('cannotAnswer', {}, { tool: 'needs_sql', compare: 'none' }), 'PASSED_TO_SQL');
  assert.equal(routeOf('askBack', {}, undefined), 'FAILED');
});
