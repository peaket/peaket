// 자동 감축 기록의 끝에서 끝(C-T79 ⑨, ADR-0572): admission-ctrl의 보내는 줄 → 실제 Kafka(KRaft) → ops-svc 소비자 → 실제 PostgreSQL 18의 명령 표·사건.
// 보내는 쪽은 진짜 AutoActionEvents, 받는 쪽은 main.ts와 같은 조립(startOpsConsumers)이다. 컨테이너는 afterAll에서 지운다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import { createKafkaProducer } from '@peaket/platform/stream-worker';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AutoActionEvents, autoActionMessages } from '../../admission-ctrl/src/modules/leader/application/auto-action-events.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { CS_CASES_REQUESTED_TOPIC, OPS_COMMAND_EVENTS_TOPIC, startOpsConsumers, type OpsConsumers } from '../src/consumers/index.js';
import { ReceiveCaseRequested } from '../src/modules/cases/index.js';
import type { HandleCommandEvent } from '../src/modules/commands/index.js';
import { testCalendar } from '../test/cs-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type KafkaContainer, startKafka } from './kafka.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-25T03:00:00.000Z');
const clock = fakeClock({ now: NOW });
let pgc: PostgresContainer | undefined;
let kafka: KafkaContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let consumers: OpsConsumers | undefined;

beforeAll(async () => {
  [pgc, kafka] = await Promise.all([startPostgres(), startKafka()]);
  await migrateOps(pgc.url);
  await kafka.createTopic(CS_CASES_REQUESTED_TOPIC, 1);
  await kafka.createTopic(OPS_COMMAND_EVENTS_TOPIC, 1);
  admin = new pg.Client({ connectionString: pgc.url });
  await admin.connect();
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-auto-action-it' });
  let handler: HandleCommandEvent | undefined;
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ database: db, calendar: testCalendar(), background: false, onCommandEvent: (h) => (handler = h) }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  consumers = startOpsConsumers({ env: 'ci', brokers: kafka.brokers, clientId: 'ops-svc-ci-it-0', database: db, handler: handler!, cases: svc.app.get(ReceiveCaseRequested), clock, startAt: 'earliest', commitEveryMs: 100 });
  await consumers.started;
}, 240_000);

afterAll(async () => {
  await consumers?.stop().catch(() => undefined);
  await svc?.close();
  await db?.close();
  await admin?.end().catch(() => undefined);
  kafka?.stop();
  pgc?.stop();
});

describe('C-T79 자동 감축이 관제 기록에 남는다', () => {
  test('C-T79 ⑨ 감축 하나가 행위자 SYSTEM의 명령 1로 ACKED까지 남고, 같은 감축을 두 번 보내도 하나이며, 보류된 사건이 없다', async () => {
    const eventId = randomUUID();
    const applied = { eventId, generation: 7, atMs: NOW, decrease: { reason: 'aimd' as const, from: 6000, to: 4200 } };
    const m = autoActionMessages(applied);
    if (typeof m === 'string') throw new Error(m);
    const commandId = m[0]!.key;
    const results: string[] = [];
    const events = new AutoActionEvents({ make: () => createKafkaProducer({ kind: 'default', brokers: kafka!.brokers, clientId: 'admission-ctrl-ci-it-0' }), onResult: (r) => results.push(r) });
    events.offer(applied);
    events.offer(applied);
    await expect.poll(() => results, { timeout: 30_000, interval: 100 }).toEqual(['sent', 'sent']);
    await expect
      .poll(async () => (await admin.query<{ type: string; state: string; params: unknown }>('select type, state, params from ops_command where id = $1', [commandId])).rows, { timeout: 30_000, interval: 200 })
      .toEqual([{ type: 'ADMISSION_TARGET', state: 'ACKED', params: { eventId, target: 4200, fromTarget: 6000 } }]);
    // 마지막 사건 뒤에 한 건을 더 보내 앞의 네 건이 모두 처리된 것을 안다(같은 파티션, 차례대로)
    const last = { ...applied, atMs: NOW + 40_000, decrease: { reason: 'seat_store' as const, from: 4200, to: 2100 } };
    const lastMessages = autoActionMessages(last);
    if (typeof lastMessages === 'string') throw new Error(lastMessages);
    events.offer(last);
    await expect.poll(async () => (await admin.query<{ state: string }>('select state from ops_command where id = $1', [lastMessages[0]!.key])).rows, { timeout: 30_000, interval: 200 }).toEqual([{ state: 'ACKED' }]);
    await events.close(5_000);
    expect((await admin.query<{ type: string; actor_role: string }>('select type, actor_role from command_event where command_id = $1 order by seq', [commandId])).rows[0]).toEqual({ type: 'DISPATCHED', actor_role: 'system' });
    expect((await admin.query('select 1 from ops_command')).rowCount).toBe(2);
    expect((await admin.query('select 1 from held_event')).rowCount).toBe(0);
  }, 120_000);
});
