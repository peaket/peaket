// 마감 커버리지(docs/features/analytics.md §7 '커버리지', docs/streaming.md §6, A-T17). 회차의 사건이 든 (토픽, 파티션)마다 Kafka 위치에 빈 구간이 있는지 본다.
// 위치는 적재 작업자가 실은 줄·거절한 줄·건너뛴 줄을 모두 적는 bronze.brz_offset에서 센다. 끝 위치만 견주면 중간에 빠진 묶음을 놓친다.
// - 구간의 시작: 그 회차의 첫 사건 바로 앞에 실린 위치(첫 묶음이 빠진 것도 잡는다). 더 앞이 없으면 첫 사건이다.
// - 구간의 끝: 지금까지 실린 가장 뒤 위치. 아직 오지 않은 꼬리는 여기서 보이지 않는다(적재 지연 경보의 몫이다).
// - 채울 수 없는 구간: 바로 뒤 위치가 실린 지 7일(Kafka 보관)이 지났으면 원본도 7일이 지나 다시 적재할 수 없다. 이런 구간만 남으면 마감하고 리포트에 실패로 적는다(ADR-0576).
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
  /** Kafka 보관 기간이 지나 다시 적재할 수 없다 */
  readonly unfillable: boolean;
}

/** 회차 사건을 담는 브론즈 표(위치 칸이 있는 것). brz_setting_changed는 압축 토픽이라 뺀다 */
const UNION = `SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_order_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_payment_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_seat_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_event_sale WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_purchase_session WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_ticket_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_settlement_event WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_queue_entry WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_hold_attempt WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY
  UNION ALL SELECT kafka_topic AS topic, kafka_partition AS partition, kafka_offset AS o, loaded_at FROM bronze.brz_trust_verdict WHERE event_id = {e:String} AND loaded_at >= now() - INTERVAL 80 DAY`;
const KEPT = 'loaded_at >= now() - INTERVAL 80 DAY';
const AT = 'topic = {topic:String} AND partition = {partition:UInt32}';

/** 회차에 닿는 빈 구간(파티션마다 앞의 100개까지). 비어 있으면 빠짐이 없다 */
export async function coverageGaps(ch: ClickHouse, eventId: string): Promise<CoverageGap[]> {
  const partitions = await ch.query<{ topic: string; partition: number; first: string; last: string; seen: string }>(
    `SELECT topic, partition, toString(min(o)) AS first, toString(max(o)) AS last, toString(toUnixTimestamp64Milli(max(loaded_at))) AS seen FROM (${UNION}) GROUP BY topic, partition ORDER BY topic, partition`,
    { e: eventId },
  );
  const gaps: CoverageGap[] = [];
  for (const p of partitions) {
    const params = { topic: p.topic, partition: Number(p.partition), first: p.first, last: p.last, seen: p.seen };
    // 빈 구간의 원본은 바로 뒤 위치보다 먼저 쓰였다. 뒤 위치가 실린 때가 7일보다 앞이면 원본도 그렇다(늦게 다시 실은 위치면 그만큼 늦게 채울 수 없다고 본다)
    // 아직 채울 수 있는 구간을 앞에 둔다: 100개에서 잘려도 보류할 까닭이 빠지지 않는다
    // 사건은 실렸는데 위치 기록이 없는 끝(묶음을 쓰는 중에 멈춤)도 빈 구간이다: 회차의 마지막 사건 다음을 구간 끝으로 친다
    const rows = await ch.query<{ a: string; b: string; unfillable: number }>(
      `WITH (SELECT max(offset) FROM bronze.brz_offset WHERE ${AT} AND offset < {first:UInt64} AND ${KEPT}) AS prev,
            (SELECT count() FROM bronze.brz_offset WHERE ${AT} AND offset < {first:UInt64} AND ${KEPT}) AS before,
            (SELECT max(offset) FROM bronze.brz_offset WHERE ${AT}) AS tail
       SELECT toString(o + 1) AS a, toString(n - 1) AS b, toUInt8(next_ms < toUnixTimestamp64Milli(now64(3) - INTERVAL 7 DAY)) AS unfillable FROM (
         SELECT o, leadInFrame(o) OVER next_row AS n, leadInFrame(ms) OVER next_row AS next_ms FROM (
           SELECT toInt64(offset) AS o, min(toUnixTimestamp64Milli(loaded_at)) AS ms FROM bronze.brz_offset WHERE ${AT} AND offset >= if(before > 0, prev, {first:UInt64}) GROUP BY offset
           UNION ALL SELECT toInt64({last:UInt64}) + 1, toInt64({seen:String}) WHERE tail <= {last:UInt64}
           UNION ALL SELECT toInt64({first:UInt64}) - 1, toInt64(0) WHERE before = 0
         ) WINDOW next_row AS (ORDER BY o ROWS BETWEEN CURRENT ROW AND 1 FOLLOWING)
       ) WHERE n > o + 1 ORDER BY unfillable, o LIMIT 100`,
      params,
    );
    gaps.push(...rows.map((r) => ({ topic: p.topic, partition: Number(p.partition), from: r.a, to: r.b, unfillable: Number(r.unfillable) === 1 })));
  }
  return gaps;
}

/** 실행 기록에 남길 까닭. 다시 적재할 사람이 토픽·파티션·구간을 바로 본다(RB-34) */
export function heldReason(gaps: readonly CoverageGap[]): string {
  return `마감 보류: 적재에 빈 구간 ${gaps.length}개(${shownRanges(gaps)}). 다시 적재하면 다음 실행이 이어 간다`;
}

function shownRanges(gaps: readonly CoverageGap[]): string {
  const shown = gaps.slice(0, SHOWN).map((g) => `${g.topic}/${g.partition} ${g.from}~${g.to}`);
  return `${shown.join(', ')}${gaps.length > SHOWN ? ' …' : ''}`;
}

/** 판매 사건(trade.*)에서 세는 지표. 어느 회차의 어떤 사건이 빠졌는지 알 수 없으므로 모두 판정을 보류한다 */
export const SALES_METRICS: readonly string[] = [
  'sold_seats', 'sales_amount', 'sale_rate_60m', 'sale_rate_eve', 'sold_out_minutes', 'tier_sold_out_gap', 'hold_expiry_rate',
  'admission_to_purchase_rate', 'stage_conversion', 'payment_failure_share', 'pg_approval_rate', 'refunds', 'tickets_issued',
];
/** 텔레메트리(대기 기록·홀드 시도·봇 판정)에서 세는 지표 */
export const TELEMETRY_METRICS: readonly string[] = [
  'entries', 'admissions', 'wait_error_p90', 'turn_no_confirm_rate', 'hold_conflict_rate', 'bot_traffic_rate', 'bot_order_share_low', 'demand_forecast_error',
];

export interface CoverageFailure {
  /** 판정을 보류할 지표 코드 */
  readonly affects: string[];
  readonly count: number;
  /** 리포트에 싣는 빈 구간(토픽·파티션·위치만. 개인정보 없음) */
  readonly ranges: string;
}

/** 채울 수 없는 빈 구간을 리포트의 커버리지 실패로 옮긴다 */
export function coverageFailure(gaps: readonly CoverageGap[]): CoverageFailure {
  const telemetry = gaps.some((g) => g.topic.startsWith('telemetry.'));
  const sales = gaps.some((g) => !g.topic.startsWith('telemetry.'));
  return { affects: [...(sales ? SALES_METRICS : []), ...(telemetry ? TELEMETRY_METRICS : [])], count: gaps.length, ranges: shownRanges(gaps) };
}
