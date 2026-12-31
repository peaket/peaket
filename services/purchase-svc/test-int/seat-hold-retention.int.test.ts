// V-T32 홀드 원장(seat_hold)의 보존 기한(판매 종료 뒤 90일, docs/data.md §6)을 실제 PostgreSQL 18에서 서비스 역할로 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock, uuidLowerBound, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { kst, urlOf } from '../../../packages/platform/test-int/partition-stage.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleSeatHoldRetention, seatHoldPurgeTask } from '../src/modules/inventory/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
let container: PostgresContainer | undefined;
let s: ServiceStage;
let app: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'purchase', migrate: migratePurchase });
  app = createDatabase({ url: urlOf(s.ownerUrl, new URL(s.ownerUrl).pathname.slice(1), s.logins.app), applicationName: 'seat-hold-retention-it', max: 2 });
}, 300_000);
afterAll(async () => {
  await app?.close();
  await s?.close();
  container?.stop();
});

test('V-T32 홀드 원장 ① 판매가 끝난 지 90일이 지난 회차의 홀드만 지운다. 보전 표시가 걸린 주문의 홀드와 판매 종료를 모르는 회차는 남기고, 지운 회차마다 파기 기록 하나를 남긴다', async () => {
  const clock = fakeClock({ now: kst(s.today, '04:30:00') });
  // 마이그레이션은 이번 달부터의 파티션만 만든다. 120일 앞에 만든 회차가 들어갈 자리를 따로 붙인다
  const createdMs = clock.now() - 120 * DAY;
  await s.admin.query(`create table seat_hold_old partition of seat_hold for values from ('${uuidLowerBound(createdMs - DAY)}') to ('${uuidLowerBound(createdMs + DAY)}')`);
  const newEvent = () => uuidv7(fakeClock({ now: createdMs }));
  const [due, recent, unknown] = [newEvent(), newEvent(), newEvent()];
  const hold = async (eventId: string): Promise<string> => {
    const holdId = randomUUID();
    await s.admin.query(
      `insert into seat_hold (event_id, seat_id, account_id, fencing_token, status, held_at, expires_at, hold_id) values ($1, $2, $3, 1, 'RELEASED', now(), now(), $4)`,
      [eventId, randomUUID(), randomUUID(), holdId],
    );
    return holdId;
  };
  await hold(due);
  await hold(due);
  const keptHold = await hold(due);
  const left = [keptHold, await hold(recent), await hold(unknown)];
  const orderId = randomUUID();
  await s.admin.query('begin');
  await s.admin.query(
    `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, buyer_name, buyer_phone, idempotency_key, consent_version, seat_assignment, hold_id, purchase_session_id, created_at)
     values ($1, $2, $3, 'CREATED', 1000, 1, 'fmt', 'fmt', $4, 'v1', 'PICK', $5, 'fmt', now())`,
    [orderId, randomUUID(), due, randomUUID(), keptHold],
  );
  await s.admin.query(`insert into order_event (order_id, seq, to_status, cause, actor, occurred_at) values ($1, 1, 'CREATED', 'fmt', 'system:fmt', now())`, [orderId]);
  await s.admin.query('commit');
  await s.admin.query("insert into retention.order_hold (order_id, reason, held_at) values ($1, 'DISPUTE', now())", [orderId]);

  const saleEnds: Record<string, number> = { [due]: clock.now() - 91 * DAY, [recent]: clock.now() - 89 * DAY };
  // type-escape: 정비는 판매 종료만 읽는다 V-T32
  const seatMap = { config: async (eventId: string) => (saleEnds[eventId] === undefined ? undefined : ({ saleEndsAtMs: saleEnds[eventId] } as never)) };
  const warned: object[] = [];
  const task = seatHoldPurgeTask({ store: new DrizzleSeatHoldRetention(app, clock), seatMap, clock, logger: { warn: (o) => warned.push(o) } });
  expect(await task.run()).toEqual({ events: 1, deleted: 2, unknown: 1 });
  expect(warned).toEqual([{ kind: 'seat-hold-purge', eventId: unknown }]);
  // 다음 날 다시 돌려도 남길 홀드는 그대로고 기록도 늘지 않는다
  expect(await task.run()).toEqual({ events: 0, deleted: 0, unknown: 1 });
  expect((await s.admin.query<{ id: string }>('select hold_id::text as id from seat_hold')).rows.map((r) => r.id).sort()).toEqual([...left].sort());
  const records = (await s.admin.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased'")).rows.map((r) => JSON.parse(r.payload.toString('utf8')) as { target: string; refs: string[] });
  expect(records.map((r) => [r.target, r.refs])).toEqual([['seat-hold', [due]]]);
});
