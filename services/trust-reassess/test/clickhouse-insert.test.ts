// 묶음 저장 요청의 ClickHouse 설정(docs/streaming.md §4.4, OPS-200, FIX-ch-dedup-loss-2026-12-15 T1·T2).
// 한 대짜리(single)에서 모아 쓰기(async_insert=1)를 하면 다시 보낸 묶음과 합쳐진 새 묶음이 통째로 버려진다. 그래서 복제 표(cluster)만 모아 쓴다.
// 실제 ClickHouse에서 잃지 않는지는 services/analytics-ingest/test-int/clickhouse-dedup.int.test.ts가 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { ClickHouseHttp, type ClickHouseOptions } from '../src/clickhouse.js';
import { loadTrustReassessConfig } from '../src/main.js';

const TOKEN = 'trade.orders:0:7:7';

/** 묶음 하나를 싣고, 나간 요청마다 주소에 실린 설정을 그대로 돌려준다 */
async function sentSettings(o: Pick<ClickHouseOptions, 'topology'>): Promise<Record<string, string>[]> {
  const sent: Record<string, string>[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    sent.push(Object.fromEntries(new URL(String(input)).searchParams));
    return new Response('', { status: 200 });
  };
  const ch = new ClickHouseHttp({ baseUrl: 'http://clickhouse.test:8123', user: 'u', password: 'p', fetch, ...o });
  await ch.insert('trust.behavior_raw', [{ event_id: 'ev-1', pid: 'p-1' }], TOKEN);
  return sent;
}

/** async_insert 말고는 구성과 상관없이 같다(§4.4: 디스크에 쓴 뒤 답한다, 같은 표시면 거른다) */
const COMMON = {
  query: 'INSERT INTO trust.behavior_raw FORMAT JSONEachRow',
  wait_for_async_insert: '1',
  insert_deduplicate: '1',
  async_insert_deduplicate: '1',
  insert_deduplication_token: TOKEN,
  date_time_input_format: 'best_effort',
};

describe('OPS-200 FIX-ch T1 저장 요청의 설정', () => {
  test('OPS-200 FIX-ch T1 ① 복제 표(cluster)면 모아 쓰고(async_insert=1) 중복 거르기 설정과 표시를 보낸다', async () => {
    expect(await sentSettings({ topology: 'cluster' })).toEqual([{ ...COMMON, async_insert: '1' }]);
  });

  test('OPS-200 FIX-ch T1 ② 한 대짜리(single)면 바로 쓰고(async_insert=0) 중복 거르기 설정과 표시는 그대로다', async () => {
    expect(await sentSettings({ topology: 'single' })).toEqual([{ ...COMMON, async_insert: '0' }]);
  });

  test('OPS-200 FIX-ch T1 ③ 구성을 주지 않으면 잃지 않는 쪽(async_insert=0)이고 중복 거르기 설정과 표시는 그대로다', async () => {
    expect(await sentSettings({})).toEqual([{ ...COMMON, async_insert: '0' }]);
  });
});

/**
 * 시작 파일이 작업자에게 넘기는 클라이언트의 생성 인자 글. 시작 파일은 값을 주입할 길이 없어 원본 글을 읽는다.
 * 이전(migrate) 같은 다른 클라이언트에만 넘긴 것을 맞다고 보지 않게 startTrustReassess의 clickhouse 칸에서 거슬러 찾는다.
 */
function workerClientArgs(): string {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');
  const start = main.split('startTrustReassess({')[1] ?? '';
  const client = /\bclickhouse: (new ClickHouseHttp\(\{[^}]*\}\)|\w+),/.exec(start)?.[1] ?? '';
  if (client.startsWith('new ')) return client;
  return new RegExp(`const ${client} = (new ClickHouseHttp\\(\\{[^}]*\\}\\))`).exec(main)?.[1] ?? '작업자 클라이언트를 만드는 자리를 찾지 못했다';
}

test('OPS-200 FIX-ch T2 ① 시작 파일이 작업자의 클라이언트에 설정의 topology를 넘긴다(빠지면 운영이 바로 쓰기로 바뀐다)', () => {
  // 값 바로 뒤가 쉼표나 닫는 괄호여야 한다. 조건식 같은 바뀐 값은 받지 않는다(RV-02)
  expect(workerClientArgs()).toMatch(/^new ClickHouseHttp\(\{.*\btopology: c\.topology\s*[,}].*\)$/s);
});

// 운영 배포 값에는 이 환경 변수가 없어 기본값이 쓰기 방식을 정한다(RV-01)
test('OPS-200 FIX-ch T2 ② 환경 변수 PEAKET_TRUST_CLICKHOUSE_TOPOLOGY가 없으면 설정의 topology는 cluster다', () => {
  const config = loadTrustReassessConfig({
    PEAKET_ENV: 'prod',
    PEAKET_TELEMETRY_KAFKA_BROKERS: 'telemetry.test:9092',
    PEAKET_SCHEMA_REGISTRY_URL: 'http://registry.test',
    PEAKET_SCHEMA_IDS_FILE: '/etc/peaket/schema-ids.json',
    PEAKET_TRUST_REDIS_URL: 'redis://trust.test:6379',
    PEAKET_TRUST_CLICKHOUSE_URL: 'http://clickhouse.test:8123',
  });
  expect(config.topology).toBe('cluster');
});
