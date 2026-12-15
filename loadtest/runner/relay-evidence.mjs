// F-08-9-tools-2026-12-14(HOT-480, V-T27·V-T28): 받은 도착을 모두 남기고 세는 증거 표·세는 SQL·보낸 행 식.
// 정본: docs/verification.md §2.5 '구성'(주입은 결과로 확인한다, 받은 것을 모두 남기고 센다)·V-T27·V-T28.
// 계획: docs/review/plans/F-08-9-tools-2026-12-14.md §2 T2·T3, §5.2 F089T-5 ①.
// 다시 온 도착도 f089_received에 Kafka 파티션·오프셋과 함께 행으로 남긴다. 순서는 ID마다 처음 온 자리의
// 파티션·오프셋 차례로 본다. 받은 표는 재는 DB(v1)와 다른 증거 DB(peaket-local PostgreSQL)에 둔다.

/** 같은 키가 몇 행마다 반복되는가(같은 키의 순서를 볼 수 있게) */
const KEY_PERIOD = 10;

/**
 * n번째 보낸 행(1부터). 쓰는 쪽과 증거 DB가 같은 식을 쓰도록 결정적인 문자열만 만든다.
 * id는 UUID 꼴의 고정 문자열이고, key는 10개 키를 돌며, seq는 키마다 1부터 늘어난다.
 * @param {number} n
 * @returns {{ id: string, key: string, seq: number, eventKey: string }}
 */
export function relayRow(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`보낸 행 번호는 1 이상 정수다: ${n}`);
  if (n > 999_999_999_999) throw new RangeError(`보낸 행 번호가 너무 크다: ${n}`);
  const keyIndex = (n - 1) % KEY_PERIOD;
  const id = `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  return {
    id,
    key: `k-${keyIndex}`,
    seq: Math.floor((n - 1) / KEY_PERIOD) + 1,
    eventKey: `evt-${n}`,
  };
}

/**
 * 증거 DB의 f089_sent를 n = 1..rows 식으로 채우는 SQL(세미콜론 없이). relayRow와 같은 id·key·seq를 만든다.
 * @param {number} rows
 */
export function sentRowsSql(rows) {
  if (!Number.isSafeInteger(rows) || rows < 0) throw new RangeError(`보낸 행 수는 0 이상 정수다: ${rows}`);
  return `insert into f089_sent (id, key, seq, event_key)
select '00000000-0000-7000-8000-' || lpad(i::text, 12, '0'),
       'k-' || ((i - 1) % ${KEY_PERIOD}),
       (((i - 1) / ${KEY_PERIOD}) + 1)::bigint,
       'evt-' || i
from generate_series(1, ${rows}) as g(i)`;
}

/** 증거 표 둘(받은 표는 다시 온 도착도 행으로 남기고 기본 키는 파티션·오프셋이다) */
export const RELAY_EVIDENCE_DDL = `
create table f089_sent (
  id text primary key,
  key text not null,
  seq bigint not null,
  event_key text not null
);
create table f089_received (
  partition integer not null,
  kafka_offset bigint not null,
  id text not null,
  key text not null,
  seq bigint not null,
  event_key text not null,
  kafka_ms bigint not null,
  received_at timestamp with time zone not null,
  primary key (partition, kafka_offset)
);
create index f089_received_id_idx on f089_received (id);
`;

/**
 * 측정 경로의 DB 증거 SQL(안티조인·스트리밍 집계만 쓴다. 행 배열을 만들지 않는다).
 * - missing: 보낸 행 가운데 한 번도 오지 않은 ID 수
 * - order: ID마다 처음 온 자리만 남기고 파티션·오프셋 차례로 늘어선 키 seq의 뒤집힘 수
 * - eventKey: 같은 ID가 서로 다른 event_key로 온 경우의 ID 수
 * - duplicates: 두 번 이상 온 ID 수
 * - duplicatesAfter: 두 번 이상 온 ID 가운데 $1 시각 뒤에 다시 온 ID 수
 * - keyPartitions: 두 파티션 이상에 나타난 키 수(0이어야 한다)
 * - hotKeys: 보낸 표에서 한 키가 가장 많이 반복된 횟수
 * - payment: 같은 실행의 결제 p99 표
 */
export const RELAY_EVIDENCE_SQL = Object.freeze({
  missing: `select count(*)::bigint as n
    from f089_sent s left join f089_received r on r.id = s.id
    where r.id is null`,
  order: `with firsts as (
      select distinct on (id) key, seq, partition, kafka_offset
      from f089_received
      order by id, partition, kafka_offset
    )
    select count(*)::bigint as n from (
      select seq, lag(seq) over (partition by key order by partition, kafka_offset) as prev
      from firsts
    ) t where prev is not null and seq < prev`,
  eventKey: `select count(*)::bigint as n from (
      select id from f089_received group by id having count(distinct event_key) > 1
    ) t`,
  duplicates: `select count(*)::bigint as n from (
      select id from f089_received group by id having count(*) > 1
    ) t`,
  duplicatesAfter: `select count(*)::bigint as n from (
      select id from f089_received group by id having count(*) > 1 and max(received_at) > $1
    ) t`,
  keyPartitions: `select count(*)::bigint as n from (
      select key from f089_received group by key having count(distinct partition) > 1
    ) t`,
  hotKeys: `select max(c)::bigint as n from (
      select key, count(*) as c from f089_sent group by key
    ) t`,
  payment: `select percentile_cont(0.99) within group (order by p99_ms) as p99
    from f089_payment_p99 where window in ('main', 'broker-restart')`,
});

/**
 * 묶음마다 예정 시각과 커밋 시각(ms)을 받아 늦은 묶음 비율을 본다.
 * 예정보다 1초 넘게 늦은 묶음이 1%를 넘으면 고르지 않은 부하다(total이 0이면 보지 않는다).
 * @param {Array<{ plannedMs: number, committedMs: number }>} batches
 */
export function loadPace(batches) {
  if (!Array.isArray(batches) || batches.length === 0) return { ok: false, total: 0, late: 0 };
  let late = 0;
  let invalid = false;
  for (const b of batches) {
    if (!b || typeof b.plannedMs !== 'number' || typeof b.committedMs !== 'number' || !Number.isFinite(b.plannedMs) || !Number.isFinite(b.committedMs)) {
      invalid = true;
      continue;
    }
    if (b.committedMs - b.plannedMs > 1_000) late += 1;
  }
  const total = batches.length;
  return { ok: !invalid && late / total <= 0.01, total, late };
}
