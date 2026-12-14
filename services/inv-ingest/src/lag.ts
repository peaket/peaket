// 조사 적재 지연 표본(F-04-10-partition, F0410P ①-2, LCH-240).
// 정본: docs/observability.md §8 허용 라벨, docs/features/forensic-replay.md 운영 확인 표, docs/verification.md V-T52 ⑬, ADR-0450.
// inv.inv_ingest_progress에는 (topic, partition)마다 가장 늦은 ingested_at이 있다. 게이지는 그 쌍마다 표본 하나를 내야
// 파티션 하나가 밀린 것을 같은 토픽의 다른 파티션 최댓값이 가리지 않는다.

/**
 * (topic, partition)마다 가장 늦게 쓴 시각을 읽는다.
 * DateTime64를 문자열로 받아 Date.parse하면 프로세스 시간대만큼 지연이 틀어진다. 밀리초 정수로 받는다.
 * partition은 Kafka 파티션 번호라 십진 문자열로 받아 경보 라벨로 그대로 쓴다(ADR-0450).
 */
export const INGEST_LAG_SQL = `SELECT topic, toString(partition) AS partition, toUnixTimestamp64Milli(max(ingested_at)) AS at_ms
           FROM inv.inv_ingest_progress GROUP BY topic, partition`;

export interface LagRow {
  topic: string;
  /** Kafka 파티션 번호. ClickHouse에서 `toString(partition)`으로 받은 십진 문자열이다 */
  partition: string;
  /** 가장 늦은 ingested_at의 밀리초 정수. ClickHouse가 문자열로 돌려줄 수 있어 Number로 바꾼다 */
  at_ms: string | number;
}

export interface LagSample {
  topic: string;
  partition: string;
  seconds: number;
}

/**
 * (topic, partition)마다 표본 하나를 만든다. 값은 그 쌍의 가장 늦은 ingested_at과 지금 시각의 차(초)다.
 * 표본 차례는 질의 행 차례를 따르며 계약이 아니다. 미래 시각(프로세스 시계가 앞선 경우)은 0으로 자른다.
 */
export function lagSamples(rows: readonly LagRow[], now: number): LagSample[] {
  // 같은 쌍이 두 번 오면 늦은 쪽을 쓴다(질의의 max(ingested_at)와 같은 뜻). 다른 쌍은 섞지 않는다.
  const latest = new Map<string, LagRow>();
  for (const row of rows) {
    const key = `${row.topic}\u0000${row.partition}`;
    const seen = latest.get(key);
    if (!seen || Number(row.at_ms) > Number(seen.at_ms)) latest.set(key, row);
  }
  const samples: LagSample[] = [];
  for (const row of latest.values()) {
    const at = Number(row.at_ms);
    // ClickHouse가 빈 값·깨진 값을 돌려주면 NaN 게이지를 만들지 않고 그 쌍을 건너뛴다.
    if (!Number.isFinite(at)) continue;
    samples.push({ topic: row.topic, partition: String(row.partition), seconds: Math.max(0, (now - at) / 1000) });
  }
  return samples;
}
