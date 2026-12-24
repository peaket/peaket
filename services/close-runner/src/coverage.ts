// 마감 커버리지(docs/features/analytics.md §7 '커버리지', docs/streaming.md §6, A-T17). 회차의 사건이 든 (토픽, 파티션)마다 Kafka 위치에 빈 구간이 있는지 본다.
// 위치는 적재 작업자가 실은 줄·거절한 줄·건너뛴 줄을 모두 적는 bronze.brz_offset에서 센다. 끝 위치만 견주면 중간에 빠진 묶음을 놓친다.
// - 구간의 시작: 그 회차의 첫 사건 바로 앞에 실린 위치(첫 묶음이 빠진 것도 잡는다). 더 앞이 없으면 첫 사건이다.
// - 구간의 끝: 지금까지 실린 가장 뒤 위치. 아직 오지 않은 꼬리는 여기서 보이지 않는다(적재 지연 경보의 몫이다).
// - 압축 토픽 control.settings는 옛 값이 지워져 빈 구간으로 보이므로 뺀다(brz_setting_changed).
import type { ClickHouse } from './clickhouse.js';

// 80 DAY: 브론즈와 위치 표는 적재 뒤 90일에 따로따로 지워진다. 한쪽만 먼저 지워진 것을 빈 구간으로 보지 않게 80일 [가정] 안에 실린 것만 본다(runner.ts CARRY_DAYS와 같은 값)
/** 까닭 글에 적는 빈 구간 수 */
const SHOWN = 5;

export interface CoverageGap {
  readonly topic: string;
  readonly partition: number;
  readonly from: string;
  readonly to: string;
}

/** 회차 사건을 담는 브론즈 표(위치 칸이 있는 것). brz_setting_changed는 압축 토픽이라 뺀다 */
const UNION = `SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_order_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_payment_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_seat_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_event_sale WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_purchase_session WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_ticket_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_settlement_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_queue_entry WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_hold_attempt WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o FROM bronze.brz_trust_verdict WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY`;
const KEPT = 'loaded_at >= now() - INTERVAL 80 DAY';
const AT = 'topic = {topic:String} AND partition = {partition:UInt32}';

/** 회차에 닿는 빈 구간(파티션마다 앞의 100개까지). 비어 있으면 빠짐이 없다 */
export async function coverageGaps(ch: ClickHouse, eventId: string): Promise<CoverageGap[]> {
  const partitions = await ch.query<{ topic: string; partition: number; first: string; last: string }>(
    `SELECT topic, partition, toString(min(o)) AS first, toString(max(o)) AS last FROM (${UNION}) GROUP BY topic, partition ORDER BY topic, partition`,
    { e: eventId },
  );
  const gaps: CoverageGap[] = [];
  for (const p of partitions) {
    const params = { topic: p.topic, partition: Number(p.partition), first: p.first, last: p.last };
    // 사건은 실렸는데 위치 기록이 없는 끝(묶음을 쓰는 중에 멈춤)도 빈 구간이다: 회차의 마지막 사건 다음을 구간 끝으로 친다
    const rows = await ch.query<{ a: string; b: string }>(
      `WITH (SELECT max(offset) FROM bronze.brz_offset WHERE ${AT} AND offset < {first:UInt64} AND ${KEPT}) AS prev,
            (SELECT count() FROM bronze.brz_offset WHERE ${AT} AND offset < {first:UInt64} AND ${KEPT}) AS before,
            (SELECT max(offset) FROM bronze.brz_offset WHERE ${AT}) AS tail
       SELECT toString(o + 1) AS a, toString(n - 1) AS b FROM (
         SELECT o, leadInFrame(o) OVER (ORDER BY o ROWS BETWEEN CURRENT ROW AND 1 FOLLOWING) AS n FROM (
           SELECT DISTINCT toInt64(offset) AS o FROM bronze.brz_offset WHERE ${AT} AND offset >= if(before > 0, prev, {first:UInt64})
           UNION DISTINCT SELECT toInt64({last:UInt64}) + 1 WHERE tail <= {last:UInt64}
           UNION DISTINCT SELECT toInt64({first:UInt64}) - 1 WHERE before = 0
         )
       ) WHERE n > o + 1 ORDER BY o LIMIT 100`,
      params,
    );
    gaps.push(...rows.map((r) => ({ topic: p.topic, partition: Number(p.partition), from: r.a, to: r.b })));
  }
  return gaps;
}

/** 실행 기록에 남길 까닭. 다시 적재할 사람이 토픽·파티션·구간을 바로 본다(RB-34) */
export function heldReason(gaps: readonly CoverageGap[]): string {
  const shown = gaps.slice(0, SHOWN).map((g) => `${g.topic}/${g.partition} ${g.from}~${g.to}`);
  return `마감 보류: 적재에 빈 구간 ${gaps.length}개(${shown.join(', ')}${gaps.length > SHOWN ? ' …' : ''}). 다시 적재하면 다음 실행이 이어 간다`;
}
