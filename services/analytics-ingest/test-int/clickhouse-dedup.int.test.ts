// 다시 보낸 묶음과 같은 때 온 새 묶음이 사라지지 않는지 실제 ClickHouse로 본다(docs/streaming.md §2.4·§4.4, OPS-200, FIX-ch-dedup-loss-2026-12-15 T3).
// 작업자가 쓰고 커밋하기 전에 강제 종료되면 다음 작업자가 같은 묶음을 다시 보내고, 그사이 다른 파티션의 새 묶음도 온다. 그 모양을 되풀이한다.
// 잃는 것은 확률이라(합쳐지는 때가 맞아야 한다) 한 번으로는 드러나지 않는다. 표와 클라이언트는 실제 것이다(브론즈 이전 파일, ClickHouseHttp).
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ClickHouseHttp } from '../src/clickhouse.js';
import { migrateRt } from '../src/migrate.js';
import { CH_PASSWORD, CH_USER, startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const BRONZE = fileURLToPath(new URL('../../../data/clickhouse/bronze', import.meta.url));
const ROUNDS = 120;
/** 다시 보내는 묶음의 파티션 하나와, 함께 처음 보내는 묶음의 파티션 셋 */
const RESENT = 0;
const FRESH = [1, 2, 3];

let ch: ClickHouseContainer;

beforeAll(async () => {
  ch = await startClickHouse();
  await migrateRt((sql) => ch.query(sql), BRONZE, 'single');
}, 300_000);

afterAll(() => ch?.stop(), 120_000);

test(`OPS-200 FIX-ch T3 한 대짜리에서 묶음 하나를 다시 보내며 다른 파티션의 새 묶음 셋을 함께 보내기를 ${ROUNDS}번 되풀이해도 모든 파티션의 행이 정확히 하나씩 있다`, async () => {
  const client = new ClickHouseHttp({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD, topology: 'single' });
  // 회마다 토픽 이름을 달리해 앞 회의 표시와 겹치지 않게 한다. 묶음은 파티션마다 오프셋 0 한 행이다
  const send = (topic: string, partition: number) => client.insert('bronze.brz_offset', [{ topic, partition, offset: '0', outcome: 'LOADED', reason: '' }], `${topic}:${partition}:0:0`);
  const topics = Array.from({ length: ROUNDS }, (_, i) => `dedup-${i}`);
  for (const topic of topics) {
    await send(topic, RESENT);
    await Promise.all([RESENT, ...FRESH].map((partition) => send(topic, partition)));
  }

  const rows = await ch.rows<{ topic: string; partition: number; c: string }>(`SELECT topic, partition, count() c FROM bronze.brz_offset GROUP BY topic, partition`);
  const count = new Map(rows.map((r) => [`${r.topic}#${r.partition}`, Number(r.c)]));
  const sent = topics.flatMap((topic) => [RESENT, ...FRESH].map((partition) => `${topic}#${partition}`));
  const lost = sent.filter((p) => !count.has(p));
  const doubled = sent.filter((p) => (count.get(p) ?? 0) > 1);
  const roundsOf = (ps: string[]) => new Set(ps.map((p) => p.split('#')[0])).size;
  const found = `${ROUNDS}번 가운데 잃은 것 ${roundsOf(lost)}번(${lost.length}묶음), 겹친 것 ${roundsOf(doubled)}번(${doubled.length}묶음)`;
  console.log(`[OPS-200 FIX-ch T3] ${found}`);
  expect({ lost, doubled }, found).toEqual({ lost: [], doubled: [] });
  expect(count.size).toBe(ROUNDS * (1 + FRESH.length));
}, 120_000);
