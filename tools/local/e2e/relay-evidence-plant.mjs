// V-T27의 세는 SQL을 저울에 달아 보는 정해진 추: 답을 아는 작은 도착 기록(F089T-5 ①, 계획 docs/review/plans/F-08-9-tools-2026-12-14.md §5.2).
// 유실·뒤집힘·이름 다름·다시 옴을 정한 수만큼 심는다. 세는 식(loadtest/runner/relay-evidence.mjs)은 쓰지 않고 심은 수를 그대로 답으로 준다.
// relay-takeover.e2e.mjs가 실제 PostgreSQL에 넣는다.

const PARTITIONS = 3;
/** 소비자가 한 번에 받는 묶음. 묶음 안의 행은 받은 시각이 같다(그래서 받은 시각으로 줄을 세우면 안의 뒤집힘이 가려진다) */
const BATCH = 50;
const T0 = Date.UTC(2026, 11, 15, 0, 0, 0);
const partitionOf = (key) => [...key].reduce((a, c) => a + c.codePointAt(0), 0) % PARTITIONS;
const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;

/** 같은 키가 잇따라 나오는 두 자리(그 사이에 같은 키가 없다). sameBatch면 같은 묶음 안, 아니면 다른 묶음 */
function neighbours(rows, sameBatch, used) {
  const last = new Map();
  for (const r of rows) {
    const prev = last.get(r.key);
    last.set(r.key, r);
    if (!prev || used.has(prev.n) || used.has(r.n)) continue;
    if ((Math.floor(prev.n / BATCH) === Math.floor(r.n / BATCH)) === sameBatch) return [prev, r];
  }
  throw new Error(`같은 키가 ${sameBatch ? '같은' : '다른'} 묶음에 잇따라 나오는 자리가 없다(쓰는 식의 키 반복을 본다)`);
}

/**
 * 도착 기록과 답. planted가 거짓이면 아무것도 심지 않는다
 * @param {{ relayRow: (n: number) => { id: string, key: string, seq: number, eventKey: string }, rows?: number, planted?: boolean }} o
 * @returns {{ insertSql: string, after: string, want: Record<string, number>, splitKeySql: string }}
 */
export function plantEvidence({ relayRow, rows = 1_000, planted = true }) {
  const sent = Array.from({ length: rows }, (_, i) => ({ n: i + 1, ...relayRow(i + 1) }));
  const used = new Set();
  const take = (list) => (list.forEach((r) => used.add(r.n)), list);
  const at = (n) => T0 + Math.floor(n / BATCH) * 1_000;
  // 자리(쓴 차례)마다 어느 행이 도착했나
  const slots = sent.map((r) => ({ at: at(r.n), row: r }));
  const missing = [];
  const again = [];
  if (planted) {
    for (const sameBatch of [true, false]) {
      const [a, b] = take(neighbours(sent, sameBatch, used));
      [slots[a.n - 1].row, slots[b.n - 1].row] = [b, a];
    }
    // 뒤집은 키와 겹치지 않게 다른 키에서 고른다(빠진 행이 뒤집힘을 지우거나 만들지 않게)
    const turned = new Set(sent.filter((r) => used.has(r.n)).map((r) => r.key));
    const free = sent.filter((r) => !turned.has(r.key));
    missing.push(...take([free[3], free[Math.floor(free.length / 2)], free.at(-2)]));
    // 다시 온 다섯: 모두 앞쪽의 옛 행이고 그 뒤에 같은 키의 새 행이 이미 왔다. 첫 자리만 보지 않으면 순서 뒤집힘으로 잘못 센다
    again.push(...take(free.filter((r) => !used.has(r.n)).slice(5, 10)));
  }
  const end = at(rows) + 10_000;
  const stream = slots.filter((s) => !missing.includes(s.row)).map((s) => ({ ...s, eventKey: s.row.eventKey }));
  again.forEach((row, i) => stream.push({ at: end + (i < 3 ? 0 : 60_000), row, eventKey: i === 0 ? `${row.eventKey}-renamed` : row.eventKey }));
  // 하나는 세 번 왔다: 다시 온 '사건'은 다섯이고 다시 온 '도착'은 여섯이다
  if (planted) stream.push({ at: end, row: again[1], eventKey: again[1].eventKey });
  const offsets = Array(PARTITIONS).fill(0);
  const values = stream.map(({ at: ms, row, eventKey }) => {
    const p = partitionOf(row.key);
    return `(${p}, ${offsets[p]++}, ${quote(row.id)}, ${quote(row.key)}, ${row.seq}, ${quote(eventKey)}, ${ms}, to_timestamp(${ms / 1_000}))`;
  });
  const columns = '(partition, kafka_offset, id, key, seq, event_key, kafka_ms, received_at)';
  const split = sent.find((r) => !missing.includes(r));
  const other = (partitionOf(split.key) + 1) % PARTITIONS;
  return {
    insertSql: `insert into f089_received ${columns} values\n${values.join(',\n')};`,
    after: new Date(end + 30_000).toISOString(),
    want: planted ? { missing: 3, order: 2, eventKey: 1, duplicates: 5, duplicatesAfter: 2, keyPartitions: 0 } : { missing: 0, order: 0, eventKey: 0, duplicates: 0, duplicatesAfter: 0, keyPartitions: 0 },
    // 같은 키가 다른 파티션에도 온 경우(차례를 견줄 수 없는 실행이다)
    splitKeySql: `insert into f089_received ${columns} values (${other}, 1000000, ${quote(split.id)}, ${quote(split.key)}, ${split.seq}, ${quote(split.eventKey)}, ${end}, to_timestamp(${end / 1_000}));`,
  };
}
