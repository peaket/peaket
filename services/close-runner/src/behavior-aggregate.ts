// 행동의 장기 집계(docs/data.md §6 '사용자 행동 신호 원시 데이터', open-items 96번, ADR-0004). 원시 신호는 30일, 실버는 90일 뒤 사라진다.
// 하루(한국 날짜)마다 회차 × 시간 × 구역의 조회·홀드·구매 수만 세어 Parquet 파일 하나로 S3에 둔다. 1년 뒤 지우기는 버킷의 수명 주기 규칙이 한다.
// - 사람·기기·여정을 가리키는 칸은 읽지도 쓰지도 않는다. 5건 [가정] 미만인 칸은 싣지 않는다(파트너 리포트의 작은 칸 규칙과 같은 수).
// - 파일이 있으면 그날은 끝난 것이다. 실패한 날은 다음 실행이 다시 하고, 최근 7일 [가정]의 빠진 날도 채운다.
import { createHash } from 'node:crypto';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { ParquetSource } from './clickhouse.js';

const DAY_MS = 24 * 60 * 60_000;
const KST_MS = 9 * 60 * 60_000;
/** 늦게 실리는 사건과 새벽의 매일 쌓기를 기다린다: 다음 날 오전 6시(한국 시각) [가정]부터 센다 */
const READY_AFTER_MS = 6 * 60 * 60_000;
const CATCH_UP_DAYS = 7;
const MIN_CELL = 5;

/** 조회는 화면에서 온 신호의 수라 구역이 없다. 홀드는 잡은 시도, 구매는 확정된 좌석 수다 */
export const BEHAVIOR_AGGREGATE_SQL = `
select event_id, kind, section_id, toUInt8(toHour(at, 'Asia/Seoul')) as hour, toUInt64(count()) as n
from (
    select event_id, 'VIEW' as kind, '' as section_id, min(ts) as at
    from trust.behavior_raw where ts >= {from:DateTime64(3, 'UTC')} and ts < {to:DateTime64(3, 'UTC')} group by event_id, event_key
    union all
    select event_id, 'HOLD' as kind, section_id, occurred_at as at
    from silver.slv_hold_attempt where result = 'HELD' and occurred_at >= {from:DateTime64(3, 'UTC')} and occurred_at < {to:DateTime64(3, 'UTC')}
    union all
    select event_id, 'PURCHASE' as kind, item.3 as section_id, occurred_at as at
    from silver.slv_order array join items as item where type = 'CONFIRMED' and occurred_at >= {from:DateTime64(3, 'UTC')} and occurred_at < {to:DateTime64(3, 'UTC')}
)
group by event_id, kind, section_id, hour
having n >= ${MIN_CELL}
order by event_id, kind, section_id, hour`;

export interface AggregateStore {
  has(key: string): Promise<boolean>;
  put(key: string, body: Uint8Array): Promise<void>;
}

/** 셀 수 있는 날(한국 날짜)을 오래된 것부터 */
export function aggregateDays(now: Date): string[] {
  const lastReady = Math.floor((now.getTime() + KST_MS - READY_AFTER_MS) / DAY_MS) - 1;
  return Array.from({ length: CATCH_UP_DAYS }, (_, i) => new Date((lastReady - (CATCH_UP_DAYS - 1) + i) * DAY_MS).toISOString().slice(0, 10));
}

const clickHouseTime = (ms: number): string => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');

/** 아직 파일이 없는 날을 채우고 쓴 날을 돌려준다 */
export async function writeBehaviorAggregates(d: { ch: ParquetSource; store: AggregateStore; now: Date }): Promise<string[]> {
  const written: string[] = [];
  for (const day of aggregateDays(d.now)) {
    const key = `behavior-aggregate/dt=${day}/part-0.parquet`;
    if (await d.store.has(key)) continue;
    const from = Date.parse(`${day}T00:00:00+09:00`);
    await d.store.put(key, await d.ch.parquet(BEHAVIOR_AGGREGATE_SQL, { from: clickHouseTime(from), to: clickHouseTime(from + DAY_MS) }));
    written.push(day);
  }
  return written;
}

const isMissing = (e: unknown): boolean => (e as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === 404;

export function s3AggregateStore(o: { bucket: string; region?: string; endpoint?: string }): AggregateStore {
  const client = new S3Client({
    region: o.region ?? 'ap-northeast-2',
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 2_000, requestTimeout: 15_000, throwOnRequestTimeout: true },
    ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
  });
  return {
    async has(key) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: o.bucket, Key: key }));
        return true;
      } catch (e) {
        if (isMissing(e)) return false;
        throw e;
      }
    },
    async put(key, body) {
      await client.send(new PutObjectCommand({ Bucket: o.bucket, Key: key, Body: body, ContentType: 'application/vnd.apache.parquet', ChecksumSHA256: createHash('sha256').update(body).digest('base64') }));
    },
  };
}
