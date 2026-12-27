// 파트너 콘솔 알림함(PI-01~PI-11·PI-18, ADR-0509, SCR-062)을 실제 PostgreSQL 18과 운영과 같은 DB 역할로 본다.
// 계획 docs/review/plans/FEAT-partner-inbox-2026-12-22.md §2·§5·§6. 공용 계약 사례(test/partner-inbox-contract.ts)를 메모리와 똑같이 돌고,
// 메모리로 볼 수 없는 것을 더 본다: 트랜잭션 되돌림(양쪽), 동시 요청, 행 보안(RLS)·권한, 정비 작업, 운영 시작 파일(main.ts)의 발송기 조립.
// 실패는 표에 거는 시험용 트리거로 낸다(제품 코드를 가짜로 바꾸지 않는다). 가짜는 웹훅 전송·메일 대행·시계·identity 판정뿐이다.
import 'reflect-metadata';
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { CORE_MAINTENANCE_TASK_NAMES, coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { FakeMailTransport } from '../src/modules/notify/index.js';
import { OPTOUT_KEY } from '../test/fan-notify-support.js';
import { partnerInboxCases } from '../test/partner-inbox-contract.js';
import { DAY, type Driver, driverOf, EMAIL, INTERNAL_TOKEN, SEC, type Seeds, type Stage, START } from '../test/partner-inbox-support.js';
import { FakeIdentity, quiet, testMedia } from '../test/support.js';
import { buildDist, freePort, SERVICE_DIR } from './media-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { publishLayoutRow } from '../test/published-layout.js';
import { ensureSearchLogin, loginFor } from './roles.js';

const ROLES = ['core_app', 'core_partner', 'core_ops', 'core_notify', 'core_maintenance'] as const;
type Role = (typeof ROLES)[number];
const DENIED = '42501';

let pg: PostgresContainer | undefined;
let admin: Database;
const role = {} as Record<Role, Database>;
let stage: Stage;
let d: Driver;
const placeId = randomUUID();
const closing: (() => Promise<unknown>)[] = [];

const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await admin.pool.query(text, params)).rows as T[];

const seeds: Seeds = {
  placeId,
  seller: async (id, email) => {
    await q(
      `insert into promoter (id, legal_name, representative, address, phone, email, business_reg_no, mail_order_report_no, verified_at)
       values ($1, '해오름컴퍼니', '한하늘', '서울 마포구 1', '02-0000-0001', $2, '123-45-67890', '2026-서울-0001', '2026-10-01T00:00:00Z')`,
      [id, email],
    );
  },
  submitted: async (r, approvedAt) => {
    await q("insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_approved_at, sale_submitted_at) values ($1, $2, $3, $4, '콘서트', 'SUBMITTED', $5, $6)", [r.productionId, r.sellerId, placeId, r.title, approvedAt, new Date(START)]);
    await q("insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at) values ($1, $2, $3, '2027-01-20T11:00:00Z', '2027-02-24T10:00:00Z', '2027-02-24T12:00:00Z')", [r.eventId, r.productionId, r.sellerId]);
    await publishLayoutRow(admin, r.productionId);
  },
  resubmit: async (r, at) => {
    await q("update production set sale_review = 'SUBMITTED', sale_submitted_at = $2, rejection_reason = null where id = $1", [r.productionId, at]);
  },
  dead: async (endpointId, count, finishedAt) => {
    await q(
      `insert into webhook_delivery (id, endpoint_id, webhook_id, event_type, status, attempt_count, last_http_status, last_error, created_at, finished_at)
       select gen_random_uuid(), $1, gen_random_uuid()::text, 'order.confirmed', 'DEAD', 7, 500, 'http-500', $3, $3 from generate_series(1, $2::int)`,
      [endpointId, count, finishedAt],
    );
  },
  lastTry: async (endpointId, dueAt) => {
    const id = randomUUID();
    await q("insert into webhook_delivery (id, endpoint_id, webhook_id, event_type, status, attempt_count, next_attempt_at, created_at) values ($1, $2, $3, 'order.confirmed', 'RETRYING', 6, $4, $4)", [id, endpointId, randomUUID(), dueAt]);
    return id;
  },
};

const env = { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN };
/** 운영과 같은 역할의 연결로 조립한다. partner만 바꿔 끼울 수 있다(행 보안을 건너뛰는 연결) */
async function assemble(partner: Database, identity: FakeIdentity, clock = fakeClock({ now: START })): Promise<Stage> {
  const mail = new FakeMailTransport();
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ database: role.core_app, notifyDatabase: role.core_notify, partnerDatabase: partner, opsDatabase: role.core_ops, media: testMedia(), notify: { env, fanNotify: { mail, optOutKey: OPTOUT_KEY, lookup: async () => [{ address: '93.184.216.34', family: 4 }] } } }),
    env,
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  closing.push(() => svc.close());
  return { svc, identity, clock, mail, seeds };
}

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-partner-inbox-int-admin', max: 6 });
  await ensureOutboxPartitions(admin, systemClock);
  for (const name of ROLES) role[name] = await loginFor(admin, pg, `${name}_login`, name, 6);
  await q("insert into place (id, name, address, region, created_by) values ($1, '피켓홀', '서울 어딘가 1', '서울', $2)", [placeId, randomUUID()]);
  // 시험이 일부러 내는 실패
  await q("create function test_inbox_fail() returns trigger language plpgsql as $$ begin raise exception '시험이 일부러 낸 실패'; end $$");
  stage = await assemble(role.core_partner, new FakeIdentity());
  d = driverOf(stage);
}, 240_000);
afterAll(async () => {
  for (const close of closing.reverse()) await close().catch(() => undefined);
  await Promise.allSettled([...Object.values(role).map((x) => x.close()), admin?.close()]);
  pg?.stop();
});
beforeEach(() => {
  d.send.mockReset().mockResolvedValue({ status: 500 });
});

/** 실패 트리거를 건 채 run을 돌고 뗀다. commit이면 커밋하는 순간에 실패한다 */
async function broken<T>(o: { table: string; when: string; commit?: 'insert' | 'update' }, run: () => Promise<T>): Promise<T> {
  await q(
    o.commit
      ? `create constraint trigger test_broken after ${o.commit} on ${o.table} deferrable initially deferred for each row when (${o.when}) execute function test_inbox_fail()`
      : `create trigger test_broken before insert on ${o.table} for each row when (${o.when}) execute function test_inbox_fail()`,
  );
  try {
    return await run();
  } finally {
    await q(`drop trigger test_broken on ${o.table}`);
  }
}
/** 그 판매자의 알림함에 아무것도 넣지 못하게 한다(kind를 주면 그 종류만) */
const inboxDown = (sellerId: string, kind?: string) => ({ table: 'partner_inbox', when: `new.promoter_id = '${sellerId}'${kind ? ` and new.kind = '${kind}'` : ''}` });
const column = async (text: string, id: string): Promise<unknown> => Object.values((await q(text, [id]))[0]!)[0];
const reviewOf = (id: string) => column('select sale_review from production where id = $1', id);
const deliveryOf = (id: string) => column('select status from webhook_delivery where id = $1', id);

/** 그 역할로 그 판매자의 트랜잭션에서 돈다. 결과는 행 수나 거절된 SQLSTATE다. DB 오류가 아니면 그 글을 돌려 단언 차이에 드러낸다 */
async function as(name: Role, tenantId: string | null, text: string, params: unknown[] = []): Promise<number | string | null> {
  const c = await role[name].pool.connect();
  try {
    await c.query('begin');
    if (tenantId !== null) await c.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const n = (await c.query(text, params)).rowCount;
    await c.query('commit');
    return n;
  } catch (e) {
    await c.query('rollback');
    return (e as { code?: string }).code ?? `DB 오류 아님: ${String(e)}`;
  } finally {
    c.release();
  }
}
/** 알림 한 줄을 넣는 SQL(시험이 정한 칸 이름, 계획 §6) */
const INSERT_NOTICE = "insert into partner_inbox (id, promoter_id, logical_key, kind, vars, target_id, created_at) values ($1, $2, $3, 'WEBHOOK_DISABLED', '{}', null, $4)";
const notice = async (sellerId: string, createdAt = d.now()): Promise<string> => {
  const id = randomUUID();
  await q(INSERT_NOTICE, [id, sellerId, `test:${id}`, createdAt]);
  return id;
};
/** 읽음 한 줄을 넣는 SQL. 구현이 읽음 표에도 promoter_id를 두었으면 claim을 그 값으로 싣는다 */
async function readSql(notificationId: string, accountId: string, claim: string): Promise<[string, unknown[]]> {
  const own = await q("select 1 from information_schema.columns where table_name = 'partner_inbox_read' and column_name = 'promoter_id'");
  return own.length > 0
    ? ['insert into partner_inbox_read (notification_id, account_id, read_at, promoter_id) values ($1, $2, now(), $3)', [notificationId, accountId, claim]]
    : ['insert into partner_inbox_read (notification_id, account_id, read_at) values ($1, $2, now())', [notificationId, accountId]];
}

describe('파트너 알림함 공용 계약(실제 PostgreSQL)', () => {
  test.each(partnerInboxCases)('$name', async ({ run }) => {
    await run(d);
  }, 60_000);
});

describe('파트너 알림함은 일이 바뀌는 그 트랜잭션에 적힌다(ADR-0509 결정 2)', () => {
  test('PI-01 ④ 승인·반려가 커밋되지 못하면 알림도 없다 [ASVS v5.0.0-2.3.3]', async () => {
    const seller = await d.seller();
    const r = await d.submitted(seller);
    await broken({ table: 'production', when: `new.id = '${r.productionId}'`, commit: 'update' }, async () => {
      expect((await d.approve(r)).statusCode).toBe(500);
      expect((await d.reject(r, '사유')).statusCode).toBe(500);
    });
    expect(await reviewOf(r.productionId)).toBe('SUBMITTED');
    expect(await d.kinds(seller)).toEqual([]);
  });

  test('PI-01 ⑤ 알림을 적지 못하면 승인·반려도 되지 않는다', async () => {
    const seller = await d.seller();
    const r = await d.submitted(seller);
    await broken(inboxDown(seller), async () => {
      expect((await d.approve(r)).statusCode).toBeGreaterThanOrEqual(500);
      expect((await d.reject(r, '사유')).statusCode).toBeGreaterThanOrEqual(500);
    });
    expect(await reviewOf(r.productionId)).toBe('SUBMITTED');
    expect((await d.approve(r)).statusCode).toBe(200);
    expect(await d.kinds(seller)).toEqual(['SALE_REVIEW_APPROVED']);
  });

  test('PI-02 ⑤ 같은 사유의 반려 다섯이 함께 와도 알림은 한 줄이고, 함께 온 승인 다섯도 한 줄이다 [ASVS v5.0.0-2.3.4]', async () => {
    const seller = await d.seller();
    const r = await d.submitted(seller);
    const rejected = await Promise.all(Array.from({ length: 5 }, () => d.reject(r, '신고번호 누락')));
    expect(rejected.map((x) => x.statusCode)).toEqual([200, 200, 200, 200, 200]);
    expect(await d.kinds(seller)).toEqual(['SALE_REVIEW_REJECTED']);
    d.clock.advance(SEC);
    const approved = await Promise.all(Array.from({ length: 5 }, () => d.approve(r)));
    expect(approved.map((x) => x.statusCode).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await d.kinds(seller)).toEqual(['SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED']);
  });

  test('PI-03 ③ 판매자 정보 변경 결정과 알림은 함께 되거나 함께 안 되고, 함께 온 같은 결정은 한 줄이다', async () => {
    const seller = await d.seller();
    const id = await d.sellerChange(seller);
    const apply = () => d.decide(seller, id, { decision: 'APPLIED', reason: '대조했습니다' });
    const state = () => column('select status from seller_profile_change where id = $1', id);
    await broken(inboxDown(seller), async () => expect((await apply()).statusCode).toBeGreaterThanOrEqual(500));
    expect(await state()).toBe('IN_REVIEW');
    await broken({ table: 'seller_profile_change', when: `new.id = '${id}'`, commit: 'update' }, async () => expect((await apply()).statusCode).toBe(500));
    expect(await state()).toBe('IN_REVIEW');
    expect(await d.kinds(seller)).toEqual([]);
    expect((await Promise.all([apply(), apply(), apply()])).map((x) => x.statusCode)).toEqual([200, 200, 200]);
    expect(await d.kinds(seller)).toEqual(['SELLER_CHANGE_DECIDED']);
  });

  test('PI-04 ⑤ 알림을 적지 못하면 배달도 DEAD로 끝나지 않고, 임대가 끝난 뒤 다시 처리해 둘 다 남는다', async () => {
    const seller = await d.seller();
    const endpoint = await d.endpoint(seller);
    const delivery = await d.seeds.lastTry(endpoint, d.now());
    // 한 바퀴가 던지든 삼키든 구현이 고른다. 남은 상태만 본다
    await broken(inboxDown(seller), () => d.dispatch().catch(() => undefined));
    expect(await deliveryOf(delivery)).toBe('RETRYING');
    d.clock.advance(10 * 60 * SEC);
    await d.dispatch();
    expect(await deliveryOf(delivery)).toBe('DEAD');
    expect(await d.kinds(seller)).toEqual(['WEBHOOK_DELIVERY_FAILED']);
  });

  test('PI-05 ④ 꺼짐 알림을 적지 못하면 주소도 꺼지지 않는다', async () => {
    const seller = await d.seller();
    const endpoint = await d.endpoint(seller);
    await d.seeds.dead(endpoint, 49, d.now());
    await d.seeds.lastTry(endpoint, d.now());
    await broken(inboxDown(seller, 'WEBHOOK_DISABLED'), () => d.dispatch().catch(() => undefined));
    expect(await d.endpointState(seller, endpoint)).toMatchObject({ status: 'ACTIVE' });
    d.clock.advance(10 * 60 * SEC);
    await d.exhaust(endpoint);
    expect(await d.endpointState(seller, endpoint)).toMatchObject({ status: 'DISABLED', disabledReason: 'FAILING' });
    expect((await d.kinds(seller)).filter((k) => k === 'WEBHOOK_DISABLED')).toHaveLength(1);
  });

  test('PI-04 ⑥ PI-05 ⑤ 두 발송기가 같은 주소의 마지막 배달을 함께 끝내도 실패 알림 한 줄, 꺼짐 알림 한 줄이다 [ASVS v5.0.0-2.3.4]', async () => {
    const seller = await d.seller();
    const endpoint = await d.endpoint(seller);
    await d.seeds.dead(endpoint, 49, d.now());
    await d.seeds.lastTry(endpoint, d.now());
    await d.seeds.lastTry(endpoint, d.now());
    // 둘 다 보내기 시작한 뒤에야 답이 온다. 한 바퀴가 하나씩 집는다
    let arrived = 0;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    d.send.mockImplementation(async () => {
      arrived += 1;
      if (arrived === 2) open();
      await gate;
      return { status: 500 };
    });
    await Promise.all([d.dispatch(1), d.dispatch(1)]);
    expect(arrived).toBe(2);
    expect((await d.kinds(seller)).sort()).toEqual(['WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED']);
  });

  test('PI-05 ⑥ 보내는 사이 파트너가 스스로 끈 주소에는 꺼짐 알림이 없다', async () => {
    const seller = await d.seller();
    const endpoint = await d.endpoint(seller);
    await d.seeds.dead(endpoint, 49, d.now());
    d.send.mockImplementation(async () => {
      await d.switchEndpoint(seller, endpoint, 'DISABLED');
      return { status: 500 };
    });
    await d.exhaust(endpoint);
    expect(await d.endpointState(seller, endpoint)).toMatchObject({ status: 'DISABLED', disabledReason: null });
    expect(await d.kinds(seller)).toEqual(['WEBHOOK_DELIVERY_FAILED']);
  });

  test('PI-06 ③ 지급 연기의 메일 원장과 알림은 함께 남거나 함께 없고, 함께 온 열 요청에도 한 줄이다 [ASVS v5.0.0-2.3.3]', async () => {
    const seller = await d.seller();
    const noticeId = d.noticeId(seller);
    const ledger = () => q('select 1 from partner_notification where dedup_key = $1', [noticeId]);
    await broken(inboxDown(seller), async () => expect((await d.postpone(seller, noticeId)).statusCode).toBeGreaterThanOrEqual(500));
    expect(await ledger()).toHaveLength(0);
    await broken({ table: 'partner_notification', when: `new.promoter_id = '${seller}'`, commit: 'insert' }, async () => expect((await d.postpone(seller, noticeId)).statusCode).toBe(500));
    expect(await d.kinds(seller)).toEqual([]);
    const replies = await Promise.all(Array.from({ length: 10 }, () => d.postpone(seller, noticeId)));
    expect(replies.map((r) => r.statusCode)).toEqual(Array.from({ length: 10 }, () => 202));
    expect(await ledger()).toHaveLength(1);
    expect(await d.kinds(seller)).toEqual(['PAYOUT_POSTPONED']);
  });
});

describe('파트너 알림함 읽음의 동시 요청', () => {
  test('PI-09 ⑤ 같은 알림의 읽음 다섯이 함께 와도 모두 204이고 읽음은 한 줄이다 [ASVS v5.0.0-2.3.4]', async () => {
    const seller = await d.seller();
    const me = d.person(seller);
    const id = await notice(seller);
    const replies = await Promise.all([...Array.from({ length: 4 }, () => d.read(me, id)), d.readAll(me)]);
    expect(replies.map((r) => r.statusCode)).toEqual([204, 204, 204, 204, 204]);
    expect(await q('select 1 from partner_inbox_read where notification_id = $1', [id])).toHaveLength(1);
  });

  test('PI-09 ⑥ 모두 읽음이 끝나기 전에 생긴 알림은 읽지 않은 채로 남는다', async () => {
    const seller = await d.seller();
    const me = d.person(seller);
    const seen = await notice(seller);
    // 읽음 표의 쓰기를 붙잡아 '요청이 시작된 뒤'를 만든다
    const holder = await admin.pool.connect();
    let late = '';
    try {
      await holder.query('begin');
      await holder.query('lock table partner_inbox_read in share mode');
      const reply = d.readAll(me);
      await vi.waitFor(async () => expect(await q("select 1 from pg_locks where relation = 'partner_inbox_read'::regclass and not granted")).toHaveLength(1), { timeout: 10_000, interval: 50 });
      d.clock.advance(SEC);
      late = await notice(seller);
      await holder.query('commit');
      expect((await reply).statusCode).toBe(204);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }
    expect((await d.items(me)).map((i) => [i.notificationId, i.readAt === null])).toEqual([[late, true], [seen, false]]);
    expect(await d.count(me)).toEqual({ count: 1, capped: false });
  });
});

describe('파트너 알림함의 판매자 경계(DB)', () => {
  test('PI-10 ① 파트너 역할은 제 판매자의 알림만 읽고, 판매자를 걸지 않으면 하나도 읽지 못한다 [ASVS v5.0.0-8.2.2]', async () => {
    const [a, b] = [await d.seller(), await d.seller()];
    const mine = await notice(a);
    const theirs = await notice(b);
    const see = (tenant: string | null) => as('core_partner', tenant, 'select id from partner_inbox where id = any($1::uuid[])', [[mine, theirs]]);
    expect(await see(a)).toBe(1);
    expect(await see(null)).toBe(0);
    expect(await see(randomUUID())).toBe(0);
    expect(await as('core_partner', a, 'select id from partner_inbox where id = $1', [theirs])).toBe(0);
  });

  test('PI-10 ② 파트너 역할은 제 판매자의 알림도 넣거나 고치거나 지우지 못한다 [ASVS v5.0.0-8.4.1]', async () => {
    const a = await d.seller();
    const mine = await notice(a);
    expect(await as('core_partner', a, INSERT_NOTICE, [randomUUID(), a, 'forged', d.now()])).toBe(DENIED);
    for (const [col, value] of Object.entries({ vars: '{}', kind: 'OTHER', created_at: d.now(), target_id: null })) {
      expect({ col, got: await as('core_partner', a, `update partner_inbox set ${col} = $2 where id = $1`, [mine, value]) }).toEqual({ col, got: DENIED });
    }
    expect(await as('core_partner', a, 'delete from partner_inbox where id = $1', [mine])).toBe(DENIED);
  });

  test('PI-10 ③ 파트너 역할은 제 판매자의 알림에만 읽음을 넣고, 남의 읽음은 보지도 바꾸지도 못한다 [ASVS v5.0.0-8.2.2]', async () => {
    const [a, b] = [await d.seller(), await d.seller()];
    const mine = await notice(a);
    const theirs = await notice(b);
    expect(await as('core_partner', a, ...(await readSql(mine, randomUUID(), a)))).toBe(1);
    // 판매자 칸을 제 것으로 속이든 남의 것으로 적든 거절된다(행 보안 42501이나 외래 키 23503)
    for (const claim of [a, b]) expect(await as('core_partner', a, ...(await readSql(theirs, randomUUID(), claim)))).toMatch(/^(42501|23503)$/);
    expect(await as('core_partner', null, ...(await readSql(mine, randomUUID(), a)))).toBe(DENIED);
    expect(await q('select 1 from partner_inbox_read where notification_id = $1', [theirs])).toHaveLength(0);

    expect(await as('core_partner', b, ...(await readSql(theirs, randomUUID(), b)))).toBe(1);
    expect(await as('core_partner', a, 'select 1 from partner_inbox_read where notification_id = $1', [theirs])).toBe(0);
    for (const text of ["update partner_inbox_read set read_at = '2020-01-01T00:00:00Z' where notification_id = $1", 'delete from partner_inbox_read where notification_id = $1']) {
      expect([0, DENIED]).toContain(await as('core_partner', a, text, [theirs]));
    }
    expect(await q("select 1 from partner_inbox_read where notification_id = $1 and read_at > '2021-01-01T00:00:00Z'", [theirs])).toHaveLength(1);
  });

  test.each(['core_ops', 'core_notify'] as const)('PI-10 ④ %s 역할은 알림을 넣기만 하고, 읽거나 고치거나 지우지 못하며 읽음 표에 닿지 못한다 [ASVS v5.0.0-8.4.1]', async (name) => {
    const a = await d.seller();
    const mine = await notice(a);
    expect(await as(name, a, INSERT_NOTICE, [randomUUID(), a, `test:${randomUUID()}`, d.now()])).toBe(1);
    const got = {
      select: await as(name, a, 'select vars from partner_inbox where id = $1', [mine]),
      update: await as(name, a, "update partner_inbox set vars = '{}'"),
      delete: await as(name, a, 'delete from partner_inbox'),
      readSelect: await as(name, a, 'select 1 from partner_inbox_read'),
      readInsert: await as(name, a, ...(await readSql(mine, randomUUID(), a))),
      readUpdate: await as(name, a, 'update partner_inbox_read set read_at = now()'),
      readDelete: await as(name, a, 'delete from partner_inbox_read'),
    };
    expect(got).toEqual({ select: DENIED, update: DENIED, delete: DENIED, readSelect: DENIED, readInsert: DENIED, readUpdate: DENIED, readDelete: DENIED });
  });

  test('PI-10 ⑤ 팬 경로 역할은 알림도 읽음도 보지 못하고 쓰지 못한다 [ASVS v5.0.0-8.4.1]', async () => {
    const a = await d.seller();
    const mine = await notice(a);
    await q(...(await readSql(mine, randomUUID(), a)));
    // 권한이 없든 행 보안이 막든 한 줄도 보이지 않으면 된다
    for (const table of ['partner_inbox', 'partner_inbox_read']) expect([0, DENIED]).toContain(await as('core_app', a, `select 1 from ${table}`));
    expect(await as('core_app', a, INSERT_NOTICE, [randomUUID(), a, 'forged', d.now()])).toBe(DENIED);
    expect(await as('core_app', a, ...(await readSql(mine, randomUUID(), a)))).toBe(DENIED);
  });

  test('PI-10 ⑥ 행 보안이 걸리지 않는 연결이어도 네 경로는 세션의 판매자로만 읽고 적는다 [ASVS v5.0.0-8.2.2]', async () => {
    // 슈퍼유저 연결이라 행 보안이 없다. 앱의 판매자 조건만 남는다
    const bare = driverOf(await assemble(admin, new FakeIdentity(), stage.clock));
    const [a, b] = [await d.seller(), await d.seller()];
    const [mine, theirs] = [await notice(a), await notice(b)];
    const me = bare.person(a);
    expect((await bare.items(me)).map((i) => i.notificationId)).toEqual([mine]);
    expect(await bare.count(me)).toEqual({ count: 1, capped: false });
    expect((await bare.read(me, theirs)).statusCode).toBe(404);
    expect((await bare.readAll(me)).statusCode).toBe(204);
    expect(await bare.count(me)).toEqual({ count: 0, capped: false });
    expect(await q('select 1 from partner_inbox_read where notification_id = $1', [theirs])).toHaveLength(0);
  });

  test('PI-06 ④ 알림 줄의 어느 칸에도 이메일·전화·주소·웹훅 주소가 없다 [ASVS v5.0.0-14.2.6]', async () => {
    const seller = await d.seller();
    const r = await d.submitted(seller);
    await d.reject(r, '신고번호 누락');
    await d.approve(r);
    await d.decide(seller, await d.sellerChange(seller), { decision: 'APPLIED', reason: '내부메모-7f3a' });
    const endpoint = await d.endpoint(seller);
    await d.seeds.dead(endpoint, 49, d.now());
    await d.exhaust(endpoint);
    await d.postpone(seller, d.noticeId(seller));
    const rows = await q<{ kind: string; whole: string }>('select kind, partner_inbox::text as whole from partner_inbox where promoter_id = $1', [seller]);
    expect(rows.map((x) => x.kind).sort()).toEqual(['PAYOUT_POSTPONED', 'SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED']);
    for (const { kind, whole } of rows) for (const leaked of [EMAIL, '02-0000-0001', '02-1111-2222', '마포구', 'hook.haeoreum.example', 'whsec_', '내부메모']) expect(whole, `${kind}에 ${leaked}`).not.toContain(leaked);
  });
});

describe('파트너 알림함 정비 작업(core_maintenance)', () => {
  test('PI-18 90일이 지난 알림과 그 읽음을 묶음으로 나눠 모두 지우고, 90일이 안 된 것과 그 읽음은 남긴다 [ASVS v5.0.0-14.2.7]', async () => {
    const seller = await d.seller();
    const now = Date.now();
    const HOUR = 3_600 * SEC;
    const [old, edge, young] = [await notice(seller, new Date(now - 90 * DAY - HOUR)), await notice(seller, new Date(now - 90 * DAY + HOUR)), await notice(seller, new Date(now - 89 * DAY))];
    for (const id of [old, edge, young]) await q(...(await readSql(id, randomUUID(), seller)));
    // 한 묶음에 다 들어가지 않을 만큼 많아도 한 번 돌 때 끝까지 지운다
    await q("insert into partner_inbox (id, promoter_id, logical_key, kind, vars, target_id, created_at) select gen_random_uuid(), $1, 'bulk:' || n, 'WEBHOOK_DISABLED', '{}', null, $2 from generate_series(1, 12000) n", [seller, new Date(now - 100 * DAY)]);
    const task = coreMaintenanceTasks(role.core_maintenance, systemClock, {}).tasks.find((t) => t.name === 'partner-inbox-purge');
    expect(task, 'partner-inbox-purge 정비 일이 없다').toBeDefined();
    expect(CORE_MAINTENANCE_TASK_NAMES).toContain('partner-inbox-purge');
    // 지우는 문장마다 몇 줄을 지웠는지 적는다
    await q('create table test_inbox_deletes (n int not null)');
    await q("create function test_inbox_count() returns trigger language plpgsql security definer as $$ begin insert into test_inbox_deletes select count(*) from gone; return null; end $$");
    await q('create trigger test_inbox_count after delete on partner_inbox referencing old table as gone for each statement execute function test_inbox_count()');
    try {
      await task!.run(new AbortController().signal);
    } finally {
      await q('drop trigger test_inbox_count on partner_inbox');
    }
    const batches = (await q<{ n: number }>('select n from test_inbox_deletes')).map((x) => x.n);
    expect(batches.reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(12_001);
    expect(Math.max(...batches), '한 문장으로 다 지웠다(묶음이 아니다)').toBeLessThan(12_000);
    const left = await q<{ id: string }>('select id from partner_inbox where promoter_id = $1 order by created_at', [seller]);
    expect(left.map((x) => x.id)).toEqual([edge, young]);
    const reads = await q<{ notification_id: string }>('select notification_id from partner_inbox_read where notification_id = any($1::uuid[])', [[old, edge, young]]);
    expect(reads.map((x) => x.notification_id).sort()).toEqual([edge, young].sort());
  }, 60_000);
});

describe('운영 시작 파일의 조립', () => {
  let child: ChildProcess | undefined;
  let dir: string;
  let output = '';
  let exited: Promise<void>;
  let port: number;
  let managementPort: number;
  /** 기다리는 조건이 되기 전에 프로세스가 끝나면 그 출력으로 바로 실패한다 */
  const alive = <T>(work: Promise<T>): Promise<T> => Promise.race([work, exited.then(() => Promise.reject(new Error(`dist/main.js가 끝났다: ${output.slice(-1_000)}`)))]);
  /** 떠 있는 프로세스의 지표 가운데 그 종류의 새 알림 수. 아직 내지 않았으면 undefined */
  const created = async (kind: string): Promise<number | undefined> => {
    const text = await (await fetch(`http://127.0.0.1:${managementPort}/metrics`)).text();
    const line = text.split('\n').find((l) => l.startsWith('partner_inbox_created_total{') && l.includes(`kind="${kind}"`));
    return line === undefined ? undefined : Number(line.split(' ').at(-1));
  };
  const kindsOf = async (sellerId: string) => (await q<{ kind: string }>('select kind from partner_inbox where promoter_id = $1', [sellerId])).map((x) => x.kind);

  beforeAll(async () => {
    buildDist();
    dir = await mkdtemp(join(tmpdir(), 'peaket-partner-inbox-'));
    [port, managementPort] = [await freePort(), await freePort()];
    const base: Record<string, string> = {};
    for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) base[k] = process.env[k]!;
    const url = (name: Role) => pg!.urlFor(`${name}_login`, 'peaket-test');
    child = spawn(process.execPath, ['dist/main.js'], {
      cwd: SERVICE_DIR,
      env: {
        ...base,
        PEAKET_ENV: 'local',
        PORT: String(port),
        PEAKET_MANAGEMENT_PORT: String(managementPort),
        PEAKET_GRPC_PORT: '0',
        PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN,
        // 메일 발송기는 이 시험의 대상이 아니다
        PEAKET_NOTIFY_WORKER: 'off',
        PEAKET_DATABASE_URL: url('core_app'),
        PEAKET_PARTNER_DATABASE_URL: url('core_partner'),
        PEAKET_OPS_DATABASE_URL: url('core_ops'),
        PEAKET_NOTIFY_DATABASE_URL: url('core_notify'),
        PEAKET_SEARCH_DATABASE_URL: await ensureSearchLogin(admin, pg!),
        PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:1',
        PEAKET_IMAGE_GRPC_URL: '127.0.0.1:1',
        PEAKET_SEATMAP_GRPC_URL: '127.0.0.1:1',
        PEAKET_IMAGE_BASE_URL: 'http://127.0.0.1:1',
        PEAKET_IMAGE_STORE_DIR: dir,
        PEAKET_PUBLIC_FILE_DIR: join(dir, 'public-files'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (x) => (output += String(x)));
    child.stderr!.on('data', (x) => (output += String(x)));
    exited = new Promise<void>((resolve) => child!.once('exit', () => resolve()));
    await alive(vi.waitFor(() => expect(output).toContain('업무 gRPC 포트를 열었다'), { timeout: 120_000, interval: 250 }));
  }, 300_000);
  afterAll(async () => {
    child?.kill();
    await exited;
    await rm(dir, { recursive: true, force: true });
  });

  test('PI-04 ⑦ dist/main.js가 켠 웹훅 발송기도 DEAD와 함께 알림을 적고, 겹친 두 건에 지표는 1이다', async () => {
    const seller = await d.seller();
    const endpoint = await d.endpoint(seller);
    // 받는 이름은 예약된 .example이라 풀리지 않는다. 실제 전송기가 연결 실패로 끝난다
    const deliveries = [await d.seeds.lastTry(endpoint, new Date()), await d.seeds.lastTry(endpoint, new Date())];
    await alive(vi.waitFor(async () => expect([await Promise.all(deliveries.map(deliveryOf)), output.slice(-500)]).toEqual([['DEAD', 'DEAD'], expect.anything()]), { timeout: 60_000, interval: 250 }));
    expect(await kindsOf(seller)).toEqual(['WEBHOOK_DELIVERY_FAILED']);
    expect(await created('WEBHOOK_DELIVERY_FAILED')).toBe(1);
  }, 300_000);

  test('PI-06 ⑤ partner_inbox_created_total은 새로 생긴 알림만 세고, 같은 noticeId가 다시 온 것은 세지 않는다', async () => {
    const seller = await d.seller();
    const noticeId = d.noticeId(seller);
    const post = async () => {
      const r = await fetch(`http://127.0.0.1:${port}/internal/v1/notify/partner-events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-peaket-internal-token': INTERNAL_TOKEN },
        body: JSON.stringify({ noticeId, type: 'PAYOUT_POSTPONED', promoterId: seller, payoutDate: '2026-12-24' }),
      });
      return [r.status, await r.json()];
    };
    expect(await alive(post())).toEqual([202, { created: 1, duplicate: 0 }]);
    expect(await alive(post())).toEqual([202, { created: 0, duplicate: 1 }]);
    expect(await kindsOf(seller)).toEqual(['PAYOUT_POSTPONED']);
    expect(await created('PAYOUT_POSTPONED')).toBe(1);
  }, 60_000);
});
