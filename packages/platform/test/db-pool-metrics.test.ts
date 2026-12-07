// DB 풀 게이지(db_pool_connections_in_use·db_pool_connections_max{service})의 단위 시험(OPS-140-S4-M2, F-01-11-s4).
// 정본: docs/observability.md §5 '자원 누수 의심 신호'(DB 연결 수가 한도에 닿을 추세). 계획: docs/review/plans/F-01-11-s4.md §3.5·§5.4 M2.
// 연결을 맺지 않는 단위 시험이라 사용 중 연결은 0이다. 빌리고 돌려주는 값은 test-int/db-pool-metrics.int.test.ts가 실제 PostgreSQL로 본다.
// 게이지는 프로세스 하나에 하나라 시험마다 다른 service 이름을 쓴다.
import { describe, expect, test } from 'vitest';
import { PlatformMetrics, createDatabase, type Database } from '../src/index.js';

/** 연결하지 않는 주소(풀은 질의할 때만 연결한다) */
const NOWHERE = 'postgres://nobody:x@127.0.0.1:9/none';

/** 서비스 레지스트리 긁기 글에서 지표 하나의 service별 값 */
async function gauge(metrics: PlatformMetrics, name: string, service: string): Promise<number | undefined> {
  const text = await metrics.registry.metrics();
  const line = text.split('\n').find((l) => l.startsWith(`${name}{`) && l.includes(`service="${service}"`));
  if (line === undefined) return undefined;
  expect(line).toMatch(new RegExp(`^${name}\\{service="${service}"\\} \\S+$`));
  return Number(line.slice(line.lastIndexOf(' ') + 1));
}

describe('OPS-140-S4-M2 DB 풀 게이지(단위)', () => {
  test('OPS-140-S4-M2 ① 같은 service의 풀 둘은 상한이 합쳐지고, 다른 service는 따로이며, 닫은 풀은 빠진다', async () => {
    const svc = 'm2-unit-sum-svc';
    const other = 'm2-unit-other-svc';
    const a: Database = createDatabase({ url: NOWHERE, max: 3, service: svc });
    const b: Database = createDatabase({ url: NOWHERE, max: 4, service: svc });
    const c: Database = createDatabase({ url: NOWHERE, max: 5, service: other });
    const metrics = new PlatformMetrics(svc);
    try {
      expect(await gauge(metrics, 'db_pool_connections_max', svc)).toBe(7);
      expect(await gauge(metrics, 'db_pool_connections_in_use', svc)).toBe(0);
      expect(await gauge(metrics, 'db_pool_connections_max', other)).toBe(5);
      await a.close();
      expect(await gauge(metrics, 'db_pool_connections_max', svc)).toBe(4);
      await b.close();
      // 풀이 하나도 없으면 시계열이 없거나 0이다(합에서 빠진다)
      expect([undefined, 0]).toContain(await gauge(metrics, 'db_pool_connections_max', svc));
      expect(await gauge(metrics, 'db_pool_connections_max', other)).toBe(5);
    } finally {
      await Promise.allSettled([a.close(), b.close(), c.close()]);
    }
  });

  test('OPS-140-S4-M2 ② service를 주지 않으면 applicationName이 라벨이고 라벨은 service 하나뿐이다', async () => {
    const app = 'm2-unit-app-svc';
    const d = createDatabase({ url: NOWHERE, max: 6, applicationName: app });
    try {
      // gauge()가 라벨이 service 하나뿐인 줄인지 함께 본다
      expect(await gauge(new PlatformMetrics('m2-unit-any'), 'db_pool_connections_max', app)).toBe(6);
    } finally {
      await d.close();
    }
  });
});
