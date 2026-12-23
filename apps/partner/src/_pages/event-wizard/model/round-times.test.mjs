// 회차 시각 자동 채움과 판매 종료 계산(SCR-021 2단계, ADR-0507 결정 1·2, 계획 WI-13·WI-14).
// 값은 datetime-local 글자(한국 시각)다. 기기 시간대가 달라도 같아야 한다.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { blankRound } from './form.ts';
import { fillRoundTimes, nextTimeBasis, saleEndOf } from './round-times.ts';

const TZ = process.env.TZ;
afterEach(() => {
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

const START = '2026-12-24T19:00';
const round = (o = {}) => ({ ...blankRound('r1'), startsAt: START, ...o });
const times = (r) => [r.endsAt, r.entryOpensAt];

test('WI-13 ① 비어 있는 종료 예정은 시작 + 러닝타임, 입장 시작은 60분 전으로 채우고 나머지 칸과 받은 값은 그대로다', () => {
  const before = round({ lobbyMinutes: 20, reentryAllowed: true });
  const copy = structuredClone(before);
  const after = fillRoundTimes(before, { startsAt: '', runningMinutes: '120' }, '120');
  assert.deepEqual(after, { ...copy, endsAt: '2026-12-24T21:00', entryOpensAt: '2026-12-24T18:00' });
  assert.deepEqual(before, copy);
});

test('WI-13 ② 자정·해를 넘기면 날짜도 바뀐다', () => {
  const at = (startsAt, minutes) => times(fillRoundTimes(round({ startsAt }), { startsAt: '', runningMinutes: minutes }, minutes));
  assert.deepEqual(at('2026-12-24T23:30', '90'), ['2026-12-25T01:00', '2026-12-24T22:30']);
  assert.deepEqual(at('2026-12-25T00:30', '90'), ['2026-12-25T02:00', '2026-12-24T23:30']);
  assert.deepEqual(at('2026-12-31T23:00', '60'), ['2027-01-01T00:00', '2026-12-31T22:00']);
  assert.deepEqual(at('2027-01-01T00:00', '1440'), ['2027-01-02T00:00', '2026-12-31T23:00']);
});

test('WI-13 ③ 사람이 고친 칸은 공연 시작이 바뀌어도 덮지 않고, 손대지 않은 칸만 따라간다', () => {
  const prev = { startsAt: START, runningMinutes: '120' };
  const moved = (o) => times(fillRoundTimes(round({ startsAt: '2026-12-25T20:00', ...o }), prev, '120'));
  // 자동 값(21:00·18:00)과 1분만 달라도 사람이 고친 값이다
  assert.deepEqual(moved({ endsAt: '2026-12-24T21:01', entryOpensAt: '2026-12-24T17:59' }), ['2026-12-24T21:01', '2026-12-24T17:59']);
  assert.deepEqual(moved({ endsAt: '2026-12-24T21:01', entryOpensAt: '2026-12-24T18:00' }), ['2026-12-24T21:01', '2026-12-25T19:00']);
  assert.deepEqual(moved({ endsAt: '2026-12-24T21:00', entryOpensAt: '2026-12-24T17:59' }), ['2026-12-25T22:00', '2026-12-24T17:59']);
  assert.deepEqual(moved({ endsAt: '2026-12-24T21:00', entryOpensAt: '2026-12-24T18:00' }), ['2026-12-25T22:00', '2026-12-25T19:00']);
});

test('WI-13 ④ 러닝타임이 바뀌면 손대지 않은 종료 예정만 따라간다', () => {
  const prev = { startsAt: START, runningMinutes: '120' };
  const auto = round({ endsAt: '2026-12-24T21:00', entryOpensAt: '2026-12-24T18:00' });
  assert.deepEqual(times(fillRoundTimes(auto, prev, '150')), ['2026-12-24T21:30', '2026-12-24T18:00']);
  const edited = round({ endsAt: '2026-12-24T21:10', entryOpensAt: '2026-12-24T18:00' });
  assert.deepEqual(times(fillRoundTimes(edited, prev, '150')), ['2026-12-24T21:10', '2026-12-24T18:00']);
});

test('WI-13 ⑤ 공연 시작이 바르지 않으면 두 칸을, 러닝타임이 바르지 않으면 종료 예정만 그대로 둔다', () => {
  const auto = { endsAt: '2026-12-24T21:00', entryOpensAt: '2026-12-24T18:00' };
  const prev = { startsAt: START, runningMinutes: '120' };
  assert.deepEqual(times(fillRoundTimes(round({ startsAt: '', ...auto }), prev, '120')), ['2026-12-24T21:00', '2026-12-24T18:00']);
  assert.deepEqual(times(fillRoundTimes(round({ startsAt: '' }), prev, '120')), ['', '']);
  for (const bad of ['', '0', '1.5', '-5', '1441', '두 시간']) {
    assert.deepEqual(times(fillRoundTimes(round({ startsAt: '2026-12-25T20:00', ...auto }), prev, bad)), ['2026-12-24T21:00', '2026-12-25T19:00'], `러닝타임 '${bad}'`);
    assert.deepEqual(times(fillRoundTimes(round(), { startsAt: '', runningMinutes: bad }, bad)), ['', '2026-12-24T18:00'], `러닝타임 '${bad}', 빈 칸`);
  }
});

test('WI-13 ⑥ 공연 시작보다 먼저 적은 칸은 자동 값이 아니므로 덮지 않는다', () => {
  const r = round({ endsAt: '2026-12-24T22:00', entryOpensAt: '2026-12-24T17:00' });
  assert.deepEqual(times(fillRoundTimes(r, { startsAt: '', runningMinutes: '120' }, '120')), ['2026-12-24T22:00', '2026-12-24T17:00']);
});

test('WI-14 ① 판매 종료는 공연 시작 24시간 전이고, 구할 수 없으면 빈 글이다', () => {
  assert.equal(saleEndOf(START), '2026-12-23T19:00');
  assert.equal(saleEndOf('2027-01-01T00:00'), '2026-12-31T00:00');
  assert.equal(saleEndOf('2028-03-01T12:30'), '2028-02-29T12:30');
  for (const bad of ['', '2026-12-24', '언젠가']) assert.equal(saleEndOf(bad), '', bad);
});

test('WI-13 ⑦_WI-14 ② 서머타임이 있는 기기 시간대에서도 한국 시각으로 센다', () => {
  process.env.TZ = 'America/New_York';
  // 뉴욕은 2026-11-01 02:00에 한 시간을 되돌린다. 기기 시각으로 세면 한 시간 어긋난다
  assert.equal(new Date('2026-11-01T12:00').getTimezoneOffset(), 300, '시험 전제: 시간대가 바뀌었다');
  assert.equal(saleEndOf('2026-11-01T12:00'), '2026-10-31T12:00');
  const r = fillRoundTimes(round({ startsAt: '2026-11-01T01:30' }), { startsAt: '', runningMinutes: '120' }, '120');
  assert.deepEqual(times(r), ['2026-11-01T03:30', '2026-11-01T00:30']);
});

test('WI-13 ⑨ 기준은 바른 값만 바꾸고, 칸마다 따로 바꾼다', () => {
  const basis = { startsAt: START, runningMinutes: '120' };
  const copy = { ...basis };
  assert.deepEqual(nextTimeBasis(basis, '2026-12-25T20:00', '150'), { startsAt: '2026-12-25T20:00', runningMinutes: '150' });
  for (const bad of ['', '2026-12-25', '언젠가']) assert.deepEqual(nextTimeBasis(basis, bad, '150'), { startsAt: START, runningMinutes: '150' }, `시작 '${bad}'`);
  for (const bad of ['', '0', '1.5', '-5', '1441', '두 시간']) assert.deepEqual(nextTimeBasis(basis, '2026-12-25T20:00', bad), { startsAt: '2026-12-25T20:00', runningMinutes: '120' }, `러닝타임 '${bad}'`);
  for (const edge of ['1', '1440']) assert.equal(nextTimeBasis(basis, START, edge).runningMinutes, edge);
  assert.deepEqual(basis, copy);
});

/** 화면이 하는 대로 값을 차례로 넣는다: 공연 시작이나 러닝타임이 바뀔 때만 채우고, 채운 뒤 기준을 바꾼다 */
function type(start, steps) {
  let basis = { startsAt: '', runningMinutes: '' };
  let r = blankRound('r1');
  for (const step of [start, ...steps]) {
    const { runningMinutes = basis.runningMinutes, ...cells } = step;
    r = { ...r, ...cells };
    if ('startsAt' in step || 'runningMinutes' in step) r = fillRoundTimes(r, basis, runningMinutes);
    basis = nextTimeBasis(basis, r.startsAt, runningMinutes);
  }
  return times(r);
}
const FIRST = { startsAt: START, runningMinutes: '120' };

test('WI-13 ⑩ 공연 시작이나 러닝타임을 지웠다 다시 적어도 손대지 않은 칸은 따라간다', () => {
  assert.deepEqual(type(FIRST, [{ startsAt: '' }, { startsAt: '2026-12-25T20:00' }]), ['2026-12-25T22:00', '2026-12-25T19:00']);
  assert.deepEqual(type(FIRST, [{ runningMinutes: '' }, { runningMinutes: '1' }, { runningMinutes: '15' }, { runningMinutes: '150' }]), ['2026-12-24T21:30', '2026-12-24T18:00']);
});

test('WI-13 ⑪ 지웠다 다시 적어도 사람이 고친 칸은 덮지 않는다', () => {
  assert.deepEqual(type(FIRST, [{ endsAt: '2026-12-24T21:10' }, { startsAt: '' }, { startsAt: '2026-12-25T20:00' }]), ['2026-12-24T21:10', '2026-12-25T19:00']);
});

test('WI-13 ⑯ 사람이 지운 칸은 비어 있다가, 공연 시작이나 러닝타임이 바뀔 때 새 자동 값으로 찬다', () => {
  assert.deepEqual(type(FIRST, [{ endsAt: '' }, { entryOpensAt: '' }, { openAt: '2026-12-01T20:00' }]), ['', '']);
  assert.deepEqual(type(FIRST, [{ endsAt: '' }, { entryOpensAt: '' }, { startsAt: '2026-12-25T20:00' }]), ['2026-12-25T22:00', '2026-12-25T19:00']);
  assert.deepEqual(type(FIRST, [{ endsAt: '' }, { runningMinutes: '150' }]), ['2026-12-24T21:30', '2026-12-24T18:00']);
});
