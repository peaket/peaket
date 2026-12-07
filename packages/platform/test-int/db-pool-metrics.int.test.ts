// DB 풀 게이지의 실제 PostgreSQL 시험(OPS-140-S4-M2 통합, F-01-11-s4).
// 정본: docs/observability.md §5 '자원 누수 의심 신호'(DB 연결 수). 계획: docs/review/plans/F-01-11-s4.md §3.5·§5.4 M2.
// 연결 둘을 빌리면 사용 중 2, 돌려주면 0, 상한은 풀 max의 합이다. 값은 서비스 레지스트리 긁기 글로 본다.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PlatformMetrics, createDatabase, type Database } from '../src/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pgc: PostgresContainer;
const opened: Database[] = [];

beforeAll(async () => {
  pgc = await startPostgres();
}, 120_000);

afterAll(async () => {
  await Promise.allSettled(opened.map((d) => d.close()));
  pgc?.stop();
});

async function gauge(metrics: PlatformMetrics, name: string, service: string): Promise<number | undefined> {
  const line = (await metrics.registry.metrics()).split('\n').find((l) => l.startsWith(`${name}{service="${service}"} `));
  return line === undefined ? undefined : Number(line.slice(line.lastIndexOf(' ') + 1));
}

describe('OPS-140-S4-M2 DB 풀 게이지(PostgreSQL)', () => {
  test('OPS-140-S4-M2 ③ 연결 둘을 빌리면 사용 중 2, 돌려주면 0이고 상한은 풀 max의 합이다', async () => {
    const svc = 'm2-int-svc';
    const a = createDatabase({ url: pgc.url, max: 3, service: svc });
    const b = createDatabase({ url: pgc.url, max: 4, service: svc });
    opened.push(a, b);
    const metrics = new PlatformMetrics(svc);
    expect(await gauge(metrics, 'db_pool_connections_in_use', svc)).toBe(0);
    expect(await gauge(metrics, 'db_pool_connections_max', svc)).toBe(7);
    // 서로 다른 풀에서 하나씩 빌린다(합쳐지는지 본다)
    const c1 = await a.pool.connect();
    const c2 = await b.pool.connect();
    try {
      await c1.query('select 1');
      await c2.query('select 1');
      expect(await gauge(metrics, 'db_pool_connections_in_use', svc)).toBe(2);
      expect(await gauge(metrics, 'db_pool_connections_max', svc)).toBe(7);
    } finally {
      c1.release();
      c2.release();
    }
    // 돌려준 연결은 쉬는 연결(idle)이 되어 사용 중이 아니다
    expect(await gauge(metrics, 'db_pool_connections_in_use', svc)).toBe(0);
    // 한 풀에서 셋을 빌리면 3(돌려주지 않은 연결이 쌓이는 모양)
    const held = await Promise.all([a.pool.connect(), a.pool.connect(), a.pool.connect()]);
    try {
      expect(await gauge(metrics, 'db_pool_connections_in_use', svc)).toBe(3);
    } finally {
      for (const c of held) c.release();
    }
    expect(await gauge(metrics, 'db_pool_connections_in_use', svc)).toBe(0);
  });
});
