// 실시간 집계 저장소(ClickHouse)와 대기열 저장소(Valkey)에 두는 더미. 둘 다 로컬 컨테이너 안의 명령으로만 닿는다.
// - ClickHouse: 대시보드의 판매 현황(rt-sales) 위젯이 읽는 판매·대기·좌석 잡기 집계. 회차마다 이미 있으면 넣지 않는다.
//   로컬 서버를 다시 켜면 대기 집계(queue_aggregate)는 제품 도구가 비운다. 그때는 이 스크립트를 다시 돌리면 채워진다.
// - Valkey: 팬 조회의 대기 참여 이력(q:fan:{계정}:entries·index, queue-svc redis-fan-queue-history와 같은 꼴). 30일 뒤 저절로 지워진다.
import { execFileSync, spawnSync } from 'node:child_process';
import { HOUR, MIN, between, isLoopbackPublish, iso, literal, uid } from './lib.mjs';

const CLICKHOUSE = 'peaket-dev-clickhouse';
const VALKEY = 'peaket-dev-valkey';
const RT_TABLES = ['sale_event', 'queue_aggregate', 'hold_attempt'];
const RT_EVENTS = ['dalmuri', 'byeolmuri-fest', 'dodam-kids', 'dalbit-folk'];

function assertLocal(container, port) {
  if (!isLoopbackPublish(execFileSync('docker', ['port', container, port], { encoding: 'utf8' }))) throw new Error(`${container}가 이 PC 안에서만 열린 저장소가 아니다`);
}
function clickhouse(sql, input = '') {
  const r = spawnSync('docker', ['exec', '-i', CLICKHOUSE, 'clickhouse-client', '-q', sql], { input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ClickHouse: ${(r.stderr ?? '').trim().split('\n')[0]}`);
  return r.stdout.trim();
}
const valkey = (...args) => execFileSync('docker', ['exec', VALKEY, 'valkey-cli', ...args], { encoding: 'utf8' }).trim();
/** ClickHouse가 읽는 UTC 시각 글자 */
const at = (ms, millis = true) => iso(ms).slice(0, millis ? 23 : 19).replace('T', ' ');

function rtRows(w, event) {
  const orders = w.orders.filter((o) => o.event === event && o.sold);
  const sale = [];
  let offset = 0;
  const push = (key, source, type, ms, extra = {}) => sale.push({ event_id: event.id, event_key: uid('rt-sale', key), source, type, seat_id: '', tier_id: '', section_id: '', amount: 0, first_in_stage: false, occurred_at: at(ms), kafka_partition: 0, kafka_offset: (offset += 1), ...extra });
  for (const o of orders) {
    for (const x of o.items) {
      const seat = { seat_id: x.seatId, tier_id: x.tier, section_id: x.section };
      push(`${x.ticketId}-sold`, 'SEAT', 'SOLD', o.createdAt + 24_000, seat);
      if (x.cancelled) push(`${x.ticketId}-returned`, 'SEAT', 'RETURNED', o.createdAt + 6 * HOUR, seat);
      push(`${x.ticketId}-issued`, 'TICKET', 'ISSUED', o.createdAt + 50_000, seat);
    }
    push(`${o.id}-accepted`, 'ORDER', 'ACCEPTED', o.createdAt + 16_000, { first_in_stage: true });
    push(`${o.id}-paid`, 'PAYMENT', 'APPROVED', o.createdAt + 32_000, { amount: o.amount });
    push(`${o.id}-approved`, 'ORDER', 'APPROVED', o.createdAt + 32_000, { first_in_stage: true });
    push(`${o.id}-confirmed`, 'ORDER', 'CONFIRMED', o.createdAt + 40_000, { first_in_stage: true });
  }
  const minutes = 90;
  const queue = Array.from({ length: minutes }, (_, i) => {
    const entries = Math.max(2, Math.round(320 * Math.exp(-i / 14)) + between(`rt-queue-${event.key}-${i}`, 0, 9));
    return { event_id: event.id, event_key: uid('rt-queue', `${event.key}-${i}`), pod: 'console-dummy', second: at(event.openAt + i * MIN, false), entries, admissions: Math.min(entries, 60), removed: entries > 60 ? Math.round((entries - 60) * 0.2) : 0 };
  });
  const holds = Array.from({ length: orders.length * 4 }, (_, i) => ({ event_id: event.id, event_key: uid('rt-hold', `${event.key}-${i}`), result: i % 5 === 4 ? 'TAKEN' : 'HELD', tier_id: i % 6 === 0 ? 'VIP' : 'R', first_held_in_session: i % 2 === 0, occurred_at: at(event.openAt + (i * 47 + 20) * 1000) }));
  return { sale_event: sale, queue_aggregate: queue, hold_attempt: holds };
}

const rtEvents = (w) => RT_EVENTS.map((key) => w.eventOf.get(key));
export function writeRealtimeTables(w) {
  assertLocal(CLICKHOUSE, '8123/tcp');
  const ids = rtEvents(w).map((e) => literal(e.id)).join(', ');
  let added = 0;
  for (const name of RT_TABLES) {
    const existing = new Set(clickhouse(`select distinct event_id from rt.${name} where event_id in (${ids})`).split('\n'));
    const rows = rtEvents(w).filter((e) => !existing.has(e.id)).flatMap((e) => rtRows(w, e)[name]);
    if (rows.length === 0) continue;
    clickhouse(`insert into rt.${name} (${Object.keys(rows[0]).join(', ')}) format JSONEachRow`, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
    added += rows.length;
  }
  return added;
}
export function cleanRealtimeTables(w) {
  assertLocal(CLICKHOUSE, '8123/tcp');
  for (const name of RT_TABLES) clickhouse(`delete from rt.${name} where event_id in (${rtEvents(w).map((e) => literal(e.id)).join(', ')})`);
  // 회차별 판매 대상 좌석 수는 로컬 서버가 20초마다 core에서 옮겨 온다
  clickhouse(`delete from bronze.brz_ref_seat_map where event_id in (${w.events.map((e) => literal(e.id)).join(', ')})`);
}

const WRITE = `local added = 0
for _, r in ipairs(cjson.decode(ARGV[1])) do
  local entries, index = 'q:fan:{' .. r.account .. '}:entries', 'q:fan:{' .. r.account .. '}:index'
  if redis.call('HSETNX', entries, r.event, r.value) == 1 then
    redis.call('ZADD', index, r.at, r.event); redis.call('EXPIRE', entries, 2592000); redis.call('EXPIRE', index, 2592000); added = added + 1
  end
end
return added`;
const queueHistory = (w) =>
  w.fans.filter((f) => f.status === 'ACTIVE').flatMap((f) =>
    ['byeolmuri-fest', 'dodam-kids', 'dalbit-folk'].filter((_, i) => (f.n + i) % 3 !== 0).map((key, i) => {
      const event = w.eventOf.get(key);
      const enteredAtMs = event.openAt + between(`queue-${f.key}-${key}`, 1, 40) * MIN;
      const left = (f.n + i) % 5 === 0;
      return { account: f.id, event: event.id, at: String(enteredAtMs), value: JSON.stringify({ eventId: event.id, status: left ? 'LEFT' : 'ADMITTED', enteredAtMs, endedAtMs: enteredAtMs + between(`queue-out-${f.key}-${key}`, 3, 25) * MIN }) };
    }),
  );
export function writeQueueHistory(w) {
  assertLocal(VALKEY, '6379/tcp');
  return Number(valkey('EVAL', WRITE, '0', JSON.stringify(queueHistory(w))));
}
export function cleanQueueHistory(w) {
  assertLocal(VALKEY, '6379/tcp');
  valkey('DEL', ...w.fans.flatMap((f) => [`q:fan:{${f.id}}:entries`, `q:fan:{${f.id}}:index`]));
}
