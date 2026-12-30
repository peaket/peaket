// SCR-027 [공연 결과]의 수요·떠난 단계·판매 속도(FR-068, analytics §8.4, A-T12, ADR-0667·0705).
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { comparedPaceChartOf, demandOf, elapsedText, stageRowsOf, tierPaceChartOf } = await import('./event-result.ts');
const { pastRoundsOf, settlementRoundsOf } = await import('./rounds.ts');

test('A-T12 F-07-17 원한 사람은 좌석 하나에 몇 명인지까지 보이고, 셀 수 없으면 비운다', () => {
  assert.deepEqual(demandOf({ wantedPeople: 11_482, seatCount: 2_400 }), { people: '11,482명', seats: '2,400석', perSeat: '4.8명' });
  assert.equal(demandOf({ seatCount: 2_400 }), null);
  assert.equal(demandOf({ wantedPeople: 10, seatCount: 0 }), null);
});

test('A-T12 F-07-19 떠난 단계는 바로 앞과 견주고, 셀 수 없는 단계의 앞뒤는 비율을 비운다', () => {
  const rows = stageRowsOf([{ stage: 'WANTED', count: 200 }, { stage: 'ADMITTED', count: 150 }, { stage: 'FIRST_HOLD' }, { stage: 'PAYMENT_ACCEPTED', count: 40 }, { stage: 'BRAND_NEW', count: 50 }]);
  assert.deepEqual(rows.map((r) => [r.label, r.count, r.kept, r.left]), [
    ['원한 사람', '200', '—', '—'],
    ['입장', '150', '75%', '50'],
    ['좌석 잡기', '셀 수 없습니다', '—', '—'],
    ['결제', '40', '—', '—'],
    // 모르는 단계의 이름을 그대로 보이지 않고, 앞보다 많아도 떠난 수는 음수가 되지 않는다
    ['그 밖', '50', '125%', '0'],
  ]);
});

const R = { tier: 'R', tierName: 'R석', seatCount: 100, points: [{ minuteTo: 10, soldSeats: 50 }, { minuteTo: 30, soldSeats: 100 }] };
const S = { tier: 'S', seatCount: 100, points: [{ minuteTo: 20, soldSeats: 10 }] };

test('A-T12 F-07-17 판매 속도는 0에서 시작하고, 새로 판 것이 없는 칸은 앞의 값을 잇는다', () => {
  const chart = tierPaceChartOf([R, S, { tier: 'X', points: [] }]);
  assert.deepEqual(chart.labels, ['0분', '10분', '20분', '30분']);
  assert.deepEqual(chart.series.map((s) => [s.label, s.tone, s.data]), [['R석', 'primary', [0, 50, 50, 100]], ['S', 'success', [0, 0, 10, 10]]]);
});

test('A-T12 F-07-17 지난 회차와는 등급이 아니라 회차 전체의 비율로 겹친다', () => {
  const chart = comparedPaceChartOf([R, S], [{ tier: 'VIP', seatCount: 1_000, points: [{ minuteTo: 60, soldSeats: 250 }] }]);
  assert.deepEqual(chart.labels, ['0분', '10분', '20분', '30분', '1시간']);
  assert.deepEqual(chart.series.map((s) => [s.label, s.data]), [['이 회차', [0, 25, 30, 55, 55]], ['지난 회차', [0, 0, 0, 0, 25]]]);
});

test('A-T12 F-07-17 오픈 뒤 흐른 시간은 날과 시간으로 읽는다', () => {
  assert.deepEqual([50, 60, 90, 1_440, 1_500].map(elapsedText), ['50분', '1시간', '1시간 30분', '1일', '1일 1시간']);
});

const event = (eventId, over = {}) => ({ eventId, openAt: '2026-12-28T11:00:00.000Z', startsAt: '2027-01-15T09:00:00.000Z', endsAt: '2027-01-15T11:00:00.000Z', status: 'SCHEDULED', saleStatus: 'ON_SALE', pending: false, ...over });

test('A-T12 F-07-17 오픈 결과는 한국 날짜로 판매를 시작한 다음 날 10시부터 묻는다', () => {
  const fromAt = (openAt, now) => settlementRoundsOf({ events: [event('e', { openAt })], saleReview: 'APPROVED', hasApprovalHistory: true }, Date.parse(now))[0].resultFrom;
  assert.equal(fromAt('2026-12-28T11:00:00.000Z', '2026-12-29T00:59:59.000Z'), '2026-12-29T01:00:00.000Z');
  assert.equal(fromAt('2026-12-28T11:00:00.000Z', '2026-12-29T01:00:00.000Z'), null);
  // 한국 시각 0시 30분에 연 회차는 UTC로는 하루 앞이다
  assert.equal(fromAt('2026-12-28T15:30:00.000Z', '2026-12-29T03:00:00.000Z'), '2026-12-30T01:00:00.000Z');
});

test('A-T12 F-07-17 겹쳐 볼 회차에는 지금 회차와 결과가 아직 없는 회차, 취소된 회차가 없다', () => {
  const events = [event('now'), event('old', { startsAt: '2026-11-01T09:00:00.000Z', openAt: '2026-10-01T09:00:00.000Z' }), event('recent', { startsAt: '2026-12-01T09:00:00.000Z', openAt: '2026-11-01T09:00:00.000Z' }), event('tomorrow', { openAt: '2026-12-30T09:00:00.000Z' }), event('gone', { status: 'CANCELLED' }), event('waiting', { pending: true })];
  assert.deepEqual(pastRoundsOf(events, 'now', Date.parse('2026-12-30T10:00:00.000Z')).map((e) => e.eventId), ['recent', 'old']);
});
