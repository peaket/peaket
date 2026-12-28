// 로컬 ClickHouse 도구의 순수 부분 시험(dev-clickhouse.mjs). 컨테이너와 DB는 띄우지 않는다.
// 정본: docs/streaming.md §4.1(판매 좌석은 좌석마다 마지막 상태가 SOLD인 수, 판매 금액은 승인 − 입금 되돌림).
import assert from 'node:assert/strict';
import test from 'node:test';
import { clickhouseRunArgs, fillPasswords, saleEvents } from './dev-clickhouse.mjs';

const NOW = Date.parse('2026-12-28T11:00:00Z');
const seat = (ref) => ({ source: 'SEAT', event_id: 'e1', ref, tier_id: 'S', section_id: 'S1', amount: 0, occurred_at: new Date('2026-12-28T10:00:00Z') });
const payment = { source: 'PAYMENT', event_id: 'e1', ref: 'p1', tier_id: '', section_id: '', amount: 66_000, occurred_at: new Date('2026-12-28T10:01:00Z') };
const brief = (events) => events.map(({ source, type, seat_id, section_id, amount, occurred_at }) => ({ source, type, seat_id, section_id, amount, occurred_at }));

test('F-04-1 로컬 판매 옮기기 ① 새로 팔린 좌석과 승인된 결제만 싣고, 이미 아는 판매는 다시 싣지 않는다', () => {
  assert.deepEqual(brief(saleEvents([seat('a')], [seat('a'), seat('b'), payment], NOW)), [
    { source: 'SEAT', type: 'SOLD', seat_id: 'b', section_id: 'S1', amount: 0, occurred_at: '1798452000.000' },
    { source: 'PAYMENT', type: 'APPROVED', seat_id: 'p1', section_id: '', amount: 66_000, occurred_at: '1798452060.000' },
  ]);
});

test('F-04-1 로컬 판매 옮기기 ② DB에서 사라진 판매는 되돌리고, 되돌린 결제는 같은 금액을 싣는다', () => {
  assert.deepEqual(brief(saleEvents([seat('a'), payment], [], NOW)), [
    { source: 'SEAT', type: 'RETURNED', seat_id: 'a', section_id: 'S1', amount: 0, occurred_at: '1798455600.000' },
    { source: 'PAYMENT', type: 'DEPOSIT_REVERSED', seat_id: 'p1', section_id: '', amount: 66_000, occurred_at: '1798455600.000' },
  ]);
});

test('F-04-1 로컬 판매 옮기기 ③ 같은 좌석 ID라도 회차가 다르면 다른 판매다', () => {
  const other = { ...seat('a'), event_id: 'e2' };
  assert.deepEqual(saleEvents([seat('a')], [seat('a'), other], NOW).map((e) => [e.event_id, e.type]), [['e2', 'SOLD']]);
});

test('F-04-1 로컬 사용자 SQL의 비밀번호 자리를 모두 채우고 따옴표를 막는다', () => {
  const sql = "CREATE USER a IDENTIFIED BY '${PEAKET_ANALYTICS_AN_RT_READER_PASSWORD}'; CREATE USER b IDENTIFIED BY '${PEAKET_ANALYTICS_RT_WRITER_PASSWORD}'";
  assert.equal(fillPasswords(sql, "$&'x"), "CREATE USER a IDENTIFIED BY '$&\\'x'; CREATE USER b IDENTIFIED BY '$&\\'x'");
});

test('F-04-1 로컬 ClickHouse는 이 PC에만 열고 메모리 상한과 이름 붙은 볼륨을 둔다', () => {
  const args = clickhouseRunArgs({ port: 58123, password: 'p' });
  const valueOf = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(valueOf('-p'), '127.0.0.1:58123:8123');
  assert.equal(valueOf('--memory'), '1536m');
  assert.equal(valueOf('-v'), 'peaket-dev-clickhouse-data:/var/lib/clickhouse');
});
