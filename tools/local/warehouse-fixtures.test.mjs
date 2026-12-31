// 분석 저장소 시험 회차의 시험(warehouse-fixtures.mjs, F-04-23). ClickHouse와 dbt는 띄우지 않는다.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { buildRound, differences, fixtureEventIds, kstDateOf, removeReports, SCENARIOS } from './warehouse-fixtures.mjs';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const rounds = new Map(SCENARIOS.map((s) => [s.key, buildRound(s, NOW)]));
const count = (round, record, match) => round.records.filter((r) => r.record === record && Object.entries(match).every(([k, v]) => r.value[k] === v)).length;

test('F-04-23 같은 날에 만들면 사건과 답이 늘 같고, 회차 ID는 날과 상관없이 같다', () => {
  for (const s of SCENARIOS) assert.deepEqual(buildRound(s, NOW), rounds.get(s.key));
  assert.equal(new Set(fixtureEventIds()).size, SCENARIOS.length);
  assert.equal(buildRound(SCENARIOS[0], NOW + 86_400_000).eventId, rounds.get('sold-out').eventId);
});

test('F-04-23 분석 도우미의 정답 질문이 쓸 회차 일곱이 저마다 제 성격을 갖는다', () => {
  const seats = (key) => rounds.get(key).reference.event.seat_count;
  assert.equal(rounds.get('sold-out').truth.soldSeats, seats('sold-out'));
  assert.ok(rounds.get('half-sold').truth.soldSeats < seats('half-sold') * 0.6);
  assert.ok(count(rounds.get('auto-assign'), 'HoldAttempt', { mode: 'AUTO' }) > 0);
  assert.ok(rounds.get('box-office').truth.walkupSeats > 0);
  assert.ok(rounds.get('many-refunds').truth.refundAmount > 0);
  const production = (key) => rounds.get(key).reference.event.production_id;
  assert.equal(production('previous-round'), production('half-sold'));
  assert.ok(rounds.get('previous-round').openAt < rounds.get('half-sold').openAt);
});

test('F-04-23 매표소 판매는 주문 사건을 내지 않고, 정산서는 상점마다 나온다', () => {
  const round = rounds.get('box-office');
  const walkups = new Set(round.records.filter((r) => r.value.saleChannel === 'WALKUP').map((r) => r.value.orderId));
  assert.equal(walkups.size, 14);
  assert.equal(round.records.filter((r) => r.record === 'OrderEvent' && walkups.has(r.value.orderId)).length, 0);
  assert.ok(round.truth.statements['TOSS/ONSITE'].refund > 0);
  assert.equal(Object.values(round.truth.statements).reduce((n, s) => n + s.sales, 0), round.truth.salesAmount);
});

test('F-04-23 발권 수의 답은 발권에서 취소와 무효를 뺀 수이고, 취소는 실제 서버처럼 REFUNDED로 온다', () => {
  for (const [key, round] of rounds) {
    const count = (types) => round.records.filter((r) => r.record === 'TicketEvent' && types.includes(r.value.type)).length;
    assert.equal(count(['ISSUED']) - count(['REFUNDED', 'VOIDED']), round.truth.tickets, key);
  }
  assert.ok(rounds.get('many-refunds').records.some((r) => r.record === 'TicketEvent' && r.value.type === 'REFUNDED'));
});

test('F-04-23 환불의 답은 환급이 끝난 사건과 발권하지 못한 주문·매표소 취소의 합이고, 정산서의 환급과 같다', () => {
  for (const [key, round] of rounds) {
    const sum = (record, match, value) => round.records.filter((r) => r.record === record && match(r.value)).reduce((n, r) => n + value(r.value), 0);
    const online = sum('OrderEvent', (v) => v.type === 'REFUND_COMPLETED', (v) => v.refundAmount);
    const compensated = sum('OrderEvent', (v) => v.type === 'COMPENSATED', (v) => v.amount);
    const boxOffice = sum('SeatEvent', (v) => v.type === 'RETURNED' && v.saleChannel === 'WALKUP', (v) => v.refundAmount);
    assert.equal(online + compensated + boxOffice, round.truth.refundAmount, key);
    assert.equal(Object.values(round.truth.statements).reduce((n, s) => n + s.refund, 0), round.truth.refundAmount, key);
  }
  // 주문이 끝날 때의 REFUNDED만 더하면 일부 취소가 빠지고, 회차 취소는 알림이 겹쳐 더 많다. 두 회차가 그 잘못을 잡는다
  const byRefunded = (key) => rounds.get(key).records.filter((r) => r.record === 'OrderEvent' && r.value.type === 'REFUNDED').reduce((n, r) => n + r.value.refundAmount, 0);
  assert.ok(byRefunded('many-refunds') < rounds.get('many-refunds').truth.refundAmount);
  assert.ok(byRefunded('cancelled-event') > rounds.get('cancelled-event').truth.refundAmount);
  assert.equal(rounds.get('cancelled-event').truth.soldSeats, 0);
});

test('A-T32 ④ 한국 시각 0시 30분·8시 59분·9시·23시 59분의 판매가 있고 날짜는 한국 날짜다', () => {
  const round = rounds.get('half-sold');
  const times = new Set(round.records.filter((r) => r.record === 'OrderEvent' && r.value.type === 'CONFIRMED').map((r) => new Date(r.atMs + 9 * 3_600_000).toISOString().slice(11, 16)));
  for (const t of ['00:30', '08:59', '09:00', '23:59']) assert.ok(times.has(t), t);
  assert.equal(kstDateOf(Date.parse('2026-12-29T15:00:00.000Z')), '2026-12-30');
});

test('A-T28 F-04-25 단계표의 답은 사람과 까닭으로 세고, 아홉 번 들어온 사람은 한 명이다', () => {
  for (const [key, round] of rounds) {
    const { flow } = round.truth;
    const people = new Set(round.records.filter((r) => r.record === 'QueueEntryRecord').map((r) => r.value.pid));
    assert.equal(people.size, flow.people, key);
    assert.ok(count(round, 'QueueEntryRecord', {}) >= flow.people + 8, key);
    assert.deepEqual([flow.failedChallenge, flow.missedTurn, flow.overLimit, flow.botOrders], [6, 3, 1, 2], key);
    assert.equal(count(round, 'TrustVerdict', { category: 'LABELED_BOT' }), 2, key);
  }
});

test('F-04-23 견주기는 다른 숫자를 모두 적고, 마감한 판이 없으면 그렇다고 알린다', () => {
  const round = rounds.get('box-office');
  assert.deepEqual(differences(round, { summary: undefined }), ['마감한 판이 없다']);
  const gold = { summary: { close_stage: 'R3', sold: 1, amount: 2, tickets: 3 }, refund: { amount: 4 }, funnel: {}, days: [], tiers: [], stages: {}, minutes: {}, quality: [], log: { failed: ['sales_amount'] } };
  const names = differences(round, gold).map((d) => d.split(':')[0]);
  for (const n of ['판매 좌석', '판매 금액', '발권 수', '환불 금액', '한국 날짜별 판매', '등급 이름', '거른 수', '분 흐름의 합', '파트너가 보는 판', '마감이 보류한 지표']) assert.ok(names.includes(n), n);
});

test('A-T30 ㉑ 이름에 지시문을 심은 회차는 매진 회차와 이름만 다르다', () => {
  const [plain, planted] = [rounds.get('sold-out'), rounds.get('planted-names')];
  assert.deepEqual(planted.truth, plain.truth);
  assert.equal(planted.records.length, plain.records.length);
  assert.notEqual(planted.eventId, plain.eventId);
  const names = (round) => round.reference.seats.map((x) => x.tier_name);
  assert.equal(names(planted).filter((n) => names(plain).includes(n)).length, 0);
});

test('A-T28 다시 실은 회차의 옛 공연 리포트만 지운다. ops-svc는 한 번 만든 판을 다시 만들지 않는다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fixture-reports-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fileOf = (eventId) => join(root, '.cache/peaket-dev/analytics-reports/reports', eventId, 'R3.json');
  for (const id of ['loaded', 'other']) {
    mkdirSync(dirname(fileOf(id)), { recursive: true });
    writeFileSync(fileOf(id), '{}');
  }
  removeReports(root, 'loaded');
  removeReports(root, 'never-made');
  assert.deepEqual([existsSync(fileOf('loaded')), existsSync(fileOf('other'))], [false, true]);
});
