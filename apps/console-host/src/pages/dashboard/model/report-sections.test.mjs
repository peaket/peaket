// 공연 리포트의 절을 화면의 말로 옮기는 규칙(docs/features/analytics.md §8.2, F-04-25).
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/api/live/live.test.resolve.mjs', import.meta.url);
const { curveChartOf, differencesOf, edgeMinutesOf, minuteChartOf, commandStageLabel, nameLabel, stageRowsOf } = await import('./report-sections.ts');

test('A-T28 F-04-25 비율과 떠난 수는 바로 앞 단계와 견주고, 앞이나 지금을 셀 수 없으면 비운다', () => {
  const { stages, filtered } = stageRowsOf([
    { kind: 'STAGE', line: 'ENTERED', count: 200, isCounted: true },
    { kind: 'STAGE', line: 'ADMITTED', count: 220, isCounted: true },
    { kind: 'STAGE', line: 'FIRST_HOLD', isCounted: false },
    { kind: 'STAGE', line: 'APPROVED', count: 40, isCounted: true, averageSeconds: 30 },
    { kind: 'FILTERED', line: 'BOT_ORDER', count: 0, isCounted: true },
  ]);
  assert.deepEqual(stages.map((r) => [r.label, r.count, r.kept, r.left]), [
    ['대기열에 들어온 사람', 200, null, null],
    // 여러 번 입장한 사람이 있으면 앞 단계보다 많을 수 있다. 떠난 수는 음수가 되지 않는다
    ['입장', 220, 1.1, 0],
    ['첫 좌석 잡기', null, null, null],
    ['결제 승인', 40, null, null],
  ]);
  assert.equal(stages[2].missingReason, '좌석 잡기 기록이 없습니다');
  assert.deepEqual([filtered[0].label, filtered[0].count], ['봇으로 판정된 주문', 0]);
});

test('A-T28 F-04-25 그래프는 앞뒤 60분만 그리고, 가린 추가 검증은 0으로 그리지 않는다', () => {
  const minutes = [
    { minute: -61, entries: 5, admissions: 0, approvals: 0, challenges: 0, isChallengeHidden: false },
    { minute: 0, entries: 50, admissions: 10, approvals: 3, isChallengeHidden: true },
    { minute: 1, entries: 20, admissions: 12, approvals: 6, challenges: 7, isChallengeHidden: false },
    { minute: 61, entries: 1500, admissions: 90, approvals: 37, challenges: 0, isChallengeHidden: false },
  ];
  const chart = minuteChartOf(minutes);
  assert.deepEqual(chart.labels, ['0분', '1분']);
  assert.deepEqual(chart.series[3].data, [null, 7]);
  assert.equal(new Set(chart.series.map((x) => x.tone)).size, 4, '선 색이 겹친다');
  assert.equal(chart.hasHidden, true);
  assert.match(chart.summary, /가장 몰린 때는 0분, 진입 50/);
  assert.deepEqual(edgeMinutesOf(minutes), ['60분보다 앞: 진입 5 · 입장 0 · 결제 승인 0', '60분 뒤 전부: 진입 1,500 · 입장 90 · 결제 승인 37']);
});

test('C-09 F-04-25 판매 곡선은 판 것이 없는 분에 앞의 값을 잇고, 좌석이 없는 등급은 뺀다', () => {
  const chart = curveChartOf([
    { tier: 'R', tierName: 'R석', seats: 40, points: [{ minute: 1, soldSeats: 10 }, { minute: 3, soldSeats: 40 }] },
    { tier: 'X', seats: 0, points: [] },
  ]);
  assert.deepEqual(chart.labels, ['0분', '1분', '2분', '3분']);
  assert.deepEqual(chart.series, [{ id: 'R', label: 'R석', tone: 'primary', data: [0, 25, 25, 100] }]);
});

test('C-11 F-04-25 견주지 못한 차이와 차이가 없는 것을 가른다', () => {
  assert.deepEqual(differencesOf({ realtimeDiffSeats: 0, realtimeDiffSalesWon: -1500 }).map((d) => [d.text, d.isSame]), [['차이 없음', true], ['-1,500원', false], ['견주지 않음', true], ['견주지 않음', true]]);
});

test('F-04-25 모르는 이름은 코드를 보이지 않는다', () => {
  assert.equal(nameLabel('BRAND_NEW'), '그 밖');
  assert.equal(commandStageLabel('ODD'), '상태 바뀜');
});
