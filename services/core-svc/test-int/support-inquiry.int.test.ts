// FR-069 core-svc support 문의 표·저장소 통합 시험(실제 PostgreSQL 18).
// 0061이 표·검사·인덱스·core_app 권한을 만들고, DrizzleInquiryStore가 문의·기록·Outbox를 한 트랜잭션에 쓰는지 본다.
import { createDatabase, systemClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { caseRequestFor, closeInquiry, firstInquiryMessage, inquiryMessage, inquiryPurgeAtMs, inquiryRetentionYears, newInquiry } from '../src/modules/support/index.js';
import { DrizzleInquiryStore } from '../src/modules/support/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

let container: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let store: DrizzleInquiryStore;
const NOW = Date.now();

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'core-svc-inquiry-int', max: 2 });
  appDb = await loginFor(admin, container, 'core_app_login', 'core_app', 2);
  partnerDb = await loginFor(admin, container, 'core_partner_login', 'core_partner', 2);
  store = new DrizzleInquiryStore(appDb, systemClock);
});
afterAll(async () => {
  await partnerDb?.close();
  await appDb?.close();
  await admin?.close();
  container?.stop();
});

const q = (sql: string, params: unknown[] = []) => admin.pool.query(sql, params);
const rows = async (sql: string, params: unknown[] = []) => (await q(sql, params)).rows as Record<string, unknown>[];
const rejects = async (p: Promise<unknown>, code: string) => {
  const err = (await p.then(
    () => undefined,
    (e: unknown) => e,
  )) as { code?: string } | undefined;
  expect(err, '거절되어야 한다').toBeDefined();
  expect(err!.code).toBe(code);
};

describe('0061 문의 표(실제 PostgreSQL)', () => {
  test('R-T27 ① 0061은 inquiry·inquiry_message 표·유일 번호·인덱스·core_app 권한을 만든다', async () => {
    const columns = await rows("select column_name from information_schema.columns where table_name = 'inquiry' order by ordinal_position");
    expect(columns.map((r) => r.column_name)).toEqual(['id', 'number', 'account_id', 'category', 'order_ref', 'title', 'status', 'case_id', 'created_at', 'answered_at', 'fan_viewed_at', 'closed_at', 'purge_at', 'close_request_id', 'close_request_hash', 'retention_hold', 'retention_hold_at', 'event_id']);
    const messageColumns = await rows("select column_name from information_schema.columns where table_name = 'inquiry_message' order by ordinal_position");
    expect(messageColumns.map((r) => r.column_name)).toEqual(['id', 'inquiry_id', 'author_kind', 'kind', 'body', 'created_at', 'request_id', 'request_hash']);
    const indexes = await rows("select indexname from pg_indexes where tablename in ('inquiry', 'inquiry_message') order by indexname");
    expect(indexes.map((r) => r.indexname)).toEqual(['inquiry_account_created_idx', 'inquiry_close_request_id_key', 'inquiry_message_inquiry_created_idx', 'inquiry_message_pkey', 'inquiry_message_request_id_key', 'inquiry_number_key', 'inquiry_pkey', 'inquiry_unanswered_idx']);
    const grants = await rows("select has_table_privilege('core_app', 'inquiry', 'SELECT') as s, has_table_privilege('core_app', 'inquiry', 'INSERT') as i, has_table_privilege('core_app', 'inquiry', 'UPDATE') as u, has_table_privilege('core_app', 'inquiry_message', 'INSERT') as mi, has_table_privilege('core_app', 'outbox', 'INSERT') as o");
    expect(grants[0]).toEqual({ s: true, i: true, u: true, mi: true, o: true });
    const seq = await rows("select has_sequence_privilege('core_app', 'outbox_seq', 'USAGE') as u");
    expect(seq[0]).toEqual({ u: true });
  });

  test('R-T27 ① DrizzleInquiryStore는 문의·첫 기록·Outbox를 한 트랜잭션에 쓰고 멱등 키를 재생한다 [ASVS v5.0.0-2.3.3]', async () => {
    const me = randomUUID();
    const inquiry = newInquiry({ accountId: me, category: 'SELLER_DISPUTE', orderRef: null, title: '공연 판매자와 분쟁이 있습니다', nowMs: NOW });
    const message = firstInquiryMessage(inquiry.id, '공연 판매자와 분쟁이 생겨 문의드립니다', NOW);
    const outbox = caseRequestFor(inquiry, message, false);
    const idem = { accountRef: me, operation: 'CREATE_INQUIRY', key: randomUUID(), requestHash: new Uint8Array([1, 2, 3]) };

    const made = await store.createInquiry({ inquiry, message, outbox }, idem);
    expect(made.replayed).toBe(false);
    expect(made.inquiry).toMatchObject({ id: inquiry.id, accountId: me, category: 'SELLER_DISPUTE', status: 'RECEIVED', title: '공연 판매자와 분쟁이 있습니다' });
    expect(made.inquiry.number).toMatch(/^Q-\d{4}-\d{4}$/);

    const inquiryRows = await rows('select number, account_id, category, title, status, fan_viewed_at, closed_at, purge_at from inquiry where id = $1', [inquiry.id]);
    expect(inquiryRows).toEqual([{ number: made.inquiry.number, account_id: me, category: 'SELLER_DISPUTE', title: '공연 판매자와 분쟁이 있습니다', status: 'RECEIVED', fan_viewed_at: null, closed_at: null, purge_at: null }]);
    const messageRows = await rows('select inquiry_id, author_kind, kind, body from inquiry_message where inquiry_id = $1', [inquiry.id]);
    expect(messageRows).toEqual([{ inquiry_id: inquiry.id, author_kind: 'FAN', kind: 'MESSAGE', body: '공연 판매자와 분쟁이 생겨 문의드립니다' }]);

    const outboxRows = await rows("select topic, msg_key, payload from outbox where topic = 'support.cases-requested' order by seq");
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]!.msg_key).toBe(inquiry.id);
    const payload = JSON.parse(String(outboxRows[0]!.payload)) as Record<string, unknown>;
    expect(payload).toEqual({ eventKey: message.id, kind: 'DISPUTE', sourceId: inquiry.id, category: 'SELLER_DISPUTE', followUp: false, hold: false, createdAt: new Date(NOW).toISOString() });
    expect(JSON.stringify(payload)).not.toContain('공연 판매자와 분쟁이 있습니다');

    const replay = await store.createInquiry({ inquiry: { ...inquiry, id: randomUUID() }, message: { ...message, id: randomUUID() }, outbox: { ...outbox, eventKey: randomUUID() } }, idem);
    expect(replay.replayed).toBe(true);
    expect(replay.inquiry.id).toBe(inquiry.id);
    expect(await rows("select 1 from outbox where topic = 'support.cases-requested'")).toHaveLength(1);
  });

  test('R-T27 ④ 추가 문의는 상태를 IN_PROGRESS로 되돌리고 Outbox에 followUp=true를 남긴다', async () => {
    const me = randomUUID();
    const draft = newInquiry({ accountId: me, category: 'MERCH', orderRef: null, title: '굿즈 배송 문의입니다', nowMs: NOW });
    const first = firstInquiryMessage(draft.id, '굿즈 배송 예정일을 알고 싶습니다', NOW);
    await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
    const answered = { ...(await store.get(draft.id))!, status: 'ANSWERED' as const, answeredAtMs: NOW + 1_000 };
    await store.update(answered);

    const second = inquiryMessage({ inquiryId: draft.id, authorKind: 'FAN', kind: 'MESSAGE', body: '추가로 배송지를 바꾸고 싶습니다', nowMs: NOW + 2_000 });
    const next = { ...answered, status: 'IN_PROGRESS' as const };
    const made = await store.appendMessage({ inquiry: next, message: second, outbox: caseRequestFor(next, second, true) }, { accountRef: me, operation: 'CREATE_INQUIRY_MESSAGE', key: randomUUID(), requestHash: new Uint8Array([4, 5]) });
    expect(made.replayed).toBe(false);

    expect(await rows('select status, answered_at from inquiry where id = $1', [draft.id])).toEqual([{ status: 'IN_PROGRESS', answered_at: new Date(NOW + 1_000) }]);
    const messages = await store.messages(draft.id);
    expect(messages.map((m) => m.id)).toEqual([first.id, second.id]);
    const outboxRows = await rows("select payload from outbox where topic = 'support.cases-requested' order by seq");
    const last = JSON.parse(String(outboxRows.at(-1)!.payload)) as Record<string, unknown>;
    expect(last).toMatchObject({ eventKey: second.id, kind: 'INQUIRY', sourceId: draft.id, category: 'MERCH', followUp: true });
  });

  test('R-T27 ⑤ 목록·상세·본 시각·닫힘의 purge_at을 저장소가 지킨다', async () => {
    const me = randomUUID();
    const other = randomUUID();
    const first = newInquiry({ accountId: me, category: 'OTHER', orderRef: null, title: '첫 번째 문의입니다', nowMs: NOW });
    const firstMessage = firstInquiryMessage(first.id, '첫 번째 문의의 본문입니다', NOW);
    await store.createInquiry({ inquiry: first, message: firstMessage, outbox: caseRequestFor(first, firstMessage, false) });
    const second = newInquiry({ accountId: me, category: 'OTHER', orderRef: null, title: '두 번째 문의입니다', nowMs: NOW + 10 });
    const secondMessage = firstInquiryMessage(second.id, '두 번째 문의의 본문입니다', NOW + 10);
    await store.createInquiry({ inquiry: second, message: secondMessage, outbox: caseRequestFor(second, secondMessage, false) });
    const foreign = newInquiry({ accountId: other, category: 'OTHER', orderRef: null, title: '남의 문의입니다', nowMs: NOW });
    const foreignMessage = firstInquiryMessage(foreign.id, '남의 문의의 본문입니다', NOW);
    await store.createInquiry({ inquiry: foreign, message: foreignMessage, outbox: caseRequestFor(foreign, foreignMessage, false) });

    const page = await store.listByAccount(me, { page: 1, limit: 1 });
    expect(page.total).toBe(2);
    expect(page.items.map((r) => r.id)).toEqual([second.id]);
    const page2 = await store.listByAccount(me, { page: 2, limit: 1 });
    expect(page2.items.map((r) => r.id)).toEqual([first.id]);

    expect(await store.get(foreign.id)).toMatchObject({ accountId: other, title: '남의 문의입니다' });

    const agent = inquiryMessage({ inquiryId: first.id, authorKind: 'AGENT', kind: 'ANSWER', body: '답변입니다', nowMs: NOW + 3_000 });
    await store.appendMessage({ inquiry: { ...(await store.get(first.id))!, status: 'ANSWERED', answeredAtMs: NOW + 3_000 }, message: agent, outbox: caseRequestFor(first, agent, false) });
    await store.markViewed(first.id, NOW + 4_000);
    expect(await store.get(first.id)).toMatchObject({ status: 'ANSWERED', fanViewedAtMs: NOW + 4_000, lastAgentMessageAtMs: NOW + 3_000 });

    const closed = closeInquiry((await store.get(first.id))!, NOW + 5_000);
    const purge = new Date(NOW + 5_000);
    purge.setUTCFullYear(purge.getUTCFullYear() + inquiryRetentionYears((await store.get(first.id))!));
    expect(await store.update(closed)).toBe(true);
    expect(await store.get(first.id)).toMatchObject({ status: 'CLOSED', closedAtMs: NOW + 5_000, purgeAtMs: purge.getTime() });
    expect(await store.countCreatedSince(me, NOW - 1)).toBe(2);
  });

  test('F-04-15 답변 뒤 14일 지난 ANSWERED만 닫고 purge_at은 닫힌 시각 + 보관 햇수다', async () => {
    const now = Date.now();
    const DAY = 24 * 60 * 60 * 1000;
    const seed = async (answeredAtMs: number, status: 'ANSWERED' | 'IN_PROGRESS', category: 'OTHER' | 'SELLER_DISPUTE' = 'OTHER', orderRef: string | null = null) => {
      const draft = newInquiry({ accountId: randomUUID(), category, orderRef, title: '자동 닫기 통합 시험 문의', nowMs: now - 30 * DAY });
      const first = firstInquiryMessage(draft.id, '자동 닫기 통합 시험의 첫 문의 본문입니다', now - 30 * DAY);
      await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
      await store.update({ ...(await store.get(draft.id))!, status, answeredAtMs, closedAtMs: null, purgeAtMs: null });
      return draft.id;
    };
    const due = await seed(now - 15 * DAY, 'ANSWERED');
    const exact = await seed(now - 14 * DAY, 'ANSWERED');
    const fresh = await seed(now - 13 * DAY, 'ANSWERED');
    const progress = await seed(now - 20 * DAY, 'IN_PROGRESS');

    const dispute = await seed(now - 16 * DAY, 'ANSWERED', 'SELLER_DISPUTE');
    const disputeOfOrder = await seed(now - 16 * DAY, 'ANSWERED', 'SELLER_DISPUTE', 'ORDER-1');

    expect(await store.closeAnsweredBefore(now - 14 * DAY, now, 10)).toBe(4);
    expect(await store.closeAnsweredBefore(now - 14 * DAY, now, 10)).toBe(0);
    const purgeAt = inquiryPurgeAtMs(now, 5);
    const read = async (id: string) => (await rows('select status, closed_at, purge_at from inquiry where id = $1', [id]))[0]!;
    for (const id of [due, exact]) {
      const row = await read(id);
      expect(row.status).toBe('CLOSED');
      expect((row.closed_at as Date).getTime()).toBe(now);
      expect((row.purge_at as Date).getTime()).toBe(purgeAt);
    }
    // 주문 없는 분쟁은 3년, 주문에 이어진 분쟁은 5년(ADR-0551)
    expect(((await read(dispute)).purge_at as Date).getTime()).toBe(inquiryPurgeAtMs(now, 3));
    expect(((await read(disputeOfOrder)).purge_at as Date).getTime()).toBe(inquiryPurgeAtMs(now, 5));
    expect((await read(fresh)).status).toBe('ANSWERED');
    expect((await read(progress)).status).toBe('IN_PROGRESS');
  });

  test('R-T27 ⑥ 검사는 유형·상태·번호·제목·본문 길이를 지킨다', async () => {
    let seq = 9_000;
    const insert = (over: Record<string, unknown> = {}) => {
      const id = randomUUID();
      const row = { id, number: `Q-2612-${String(seq++).padStart(4, '0')}`, accountId: randomUUID(), category: 'OTHER', title: '다섯 글자 이상', status: 'RECEIVED', createdAt: new Date(NOW), ...over };
      return q('insert into inquiry (id, number, account_id, category, title, status, created_at) values ($1,$2,$3,$4,$5,$6,$7)', [row.id, row.number, row.accountId, row.category, row.title, row.status, row.createdAt]);
    };
    await insert();
    await rejects(insert({ category: 'UNKNOWN' }), '23514');
    await rejects(insert({ status: 'OPEN' }), '23514');
    await rejects(insert({ number: 'Q-26-0001' }), '23514');
    await rejects(insert({ title: '네글자' }), '23514');
    await rejects(insert({ title: '가'.repeat(51) }), '23514');
    await rejects(q("insert into inquiry (id, number, account_id, category, title, status, created_at, closed_at) values ($1,'Q-2612-9999',$2,'OTHER','닫힘 검사 문의','CLOSED',now(),null)", [randomUUID(), randomUUID()]), '23514');

    const inquiryId = randomUUID();
    await q("insert into inquiry (id, number, account_id, category, title, status, created_at) values ($1,'Q-2612-9998',$2,'OTHER','본문 검사 문의','RECEIVED',now())", [inquiryId, randomUUID()]);
    const message = (over: Record<string, unknown> = {}) => {
      const row = { id: randomUUID(), inquiryId, authorKind: 'FAN', kind: 'MESSAGE', body: '열 글자 이상의 본문', createdAt: new Date(NOW), ...over };
      return q('insert into inquiry_message (id, inquiry_id, author_kind, kind, body, created_at) values ($1,$2,$3,$4,$5,$6)', [row.id, row.inquiryId, row.authorKind, row.kind, row.body, row.createdAt]);
    };
    await message();
    await rejects(message({ body: '아홉글자입니다' }), '23514');
    await rejects(message({ body: '가'.repeat(2001) }), '23514');
    await rejects(message({ kind: 'ANSWER' }), '23514');
    await message({ id: randomUUID(), authorKind: 'AGENT', kind: 'ANSWER', body: '답변입니다' });
  });

  test('R-T27 ③ 문의 표는 core_app만 읽고 쓰며 core_partner는 막힌다', async () => {
    await rejects(partnerDb.pool.query('select id from inquiry limit 1'), '42501');
    await rejects(partnerDb.pool.query("insert into inquiry (id, number, account_id, category, title, status, created_at) values ($1,'Q-2612-9997',$2,'OTHER','파트너 쓰기 문의','RECEIVED',now())", [randomUUID(), randomUUID()]), '42501');
  });
});
