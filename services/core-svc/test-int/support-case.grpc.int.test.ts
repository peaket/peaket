// F-06-5 core-svc SupportCaseService 실제 gRPC + PostgreSQL 통합 시험.
// core.proto 설명자로 서버를 띄우고 ops-svc와 같은 내부 토큰·호출자 머리로 부른다.
// request_id 멱등, 문의 상태·닫기·purge_at, core_app/core_notify 권한을 실제 DB에서 확인한다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createDatabase, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, startGrpcServer, systemClock, type Database, type StartedGrpcServer } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import {
  caseRequestFor,
  DrizzleInquiryStore,
  firstInquiryMessage,
  inquiryMessage,
  newInquiry,
  SupportCases,
  supportCaseServiceDefinition,
  supportCaseServiceHandlers,
} from '../src/modules/support/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const TOKEN = 'support-case-int-token-0001';
const LOAD: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type DynamicClient = grpc.Client & Record<string, Unary>;
const metadata = (o: { token?: string; caller?: string } = { token: TOKEN, caller: 'ops-svc' }) => {
  const md = new grpc.Metadata();
  if (o.token !== undefined) md.set(INTERNAL_GRPC_TOKEN_HEADER, o.token);
  if (o.caller !== undefined) md.set(INTERNAL_GRPC_CALLER_HEADER, o.caller);
  return md;
};

let container: PostgresContainer;
let admin: Database;
let appDb: Database;
let partnerDb: Database;
let store: DrizzleInquiryStore;
let cases: SupportCases;
let server: StartedGrpcServer;
let client: DynamicClient;

beforeAll(async () => {
  container = await startPostgres();
  await migrateCore(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'core-svc-support-case-int', max: 2 });
  appDb = await loginFor(admin, container, 'core_app_login', 'core_app', 2);
  partnerDb = await loginFor(admin, container, 'core_partner_login', 'core_partner', 2);
  store = new DrizzleInquiryStore(appDb, systemClock);
  cases = new SupportCases({ store, notifier: { notify: async () => {} }, now: () => systemClock.now() });
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    internal: { token: TOKEN, services: ['peaket.core.v1.SupportCaseService'] },
    services: [{ definition: supportCaseServiceDefinition(), handlers: supportCaseServiceHandlers({ cases, token: TOKEN }) }],
  });
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], LOAD);
  // type-escape: proto-loader 동적 클라이언트는 정적 타입이 없어 계약 설명자 경계에서만 캐스팅한다 F-06-5
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { SupportCaseService: new (address: string, creds: grpc.ChannelCredentials) => DynamicClient } } } }).peaket.core.v1;
  client = new pkg.SupportCaseService(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
});
afterAll(async () => {
  client?.close();
  await server?.close();
  await partnerDb?.close();
  await appDb?.close();
  await admin?.close();
  container?.stop();
});

const call = <T = Record<string, unknown>>(method: string, req: object, md: grpc.Metadata) =>
  new Promise<T>((resolve, reject) => client[method].call(client, req, md, {}, (e, v) => (e ? reject(e) : resolve(v as T))));
const rows = async (sql: string, params: unknown[] = []) => (await admin.pool.query(sql, params)).rows as Record<string, unknown>[];

async function seed(eventId: string | null = null) {
  const draft = newInquiry({ accountId: randomUUID(), category: 'MERCH', orderRef: 'ORDER-1', eventId, title: '응원봉 배송이 궁금합니다', nowMs: Date.now() });
  const first = firstInquiryMessage(draft.id, '응원봉 배송 예정일을 알고 싶습니다', draft.createdAtMs);
  await store.createInquiry({ inquiry: draft, message: first, outbox: caseRequestFor(draft, first, false) });
  return { draft, first };
}

describe('SupportCaseService 실제 gRPC·PostgreSQL', () => {
  test('F-06-5 ①② AddInquiryReply는 AGENT 기록을 남기고 같은 request_id를 재생하며 다른 본문은 ALREADY_EXISTS다', async () => {
    const { draft } = await seed();
    const requestId = randomUUID();
    const md = metadata();
    const first = await call<Record<string, any>>('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' }, md);
    expect(first).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_RECORDED', status: 'INQUIRY_STATUS_ANSWERED', message: { author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: 'INQUIRY_MESSAGE_KIND_ANSWER', body: '확인 결과 내일 출고됩니다' } });

    const stored = await rows('select inquiry_id, author_kind, kind, body, request_id, octet_length(request_hash) as hash_len from inquiry_message where request_id = $1', [requestId]);
    expect(stored).toEqual([{ inquiry_id: draft.id, author_kind: 'AGENT', kind: 'ANSWER', body: '확인 결과 내일 출고됩니다', request_id: requestId, hash_len: 32 }]);
    expect(await rows('select status, answered_at from inquiry where id = $1', [draft.id])).toEqual([{ status: 'ANSWERED', answered_at: expect.any(Date) }]);

    const again = await call<Record<string, any>>('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '확인 결과 내일 출고됩니다', acted_by: 'admin-1' }, md);
    expect(again.message.message_id).toBe(first.message.message_id);
    expect(await rows('select 1 from inquiry_message where inquiry_id = $1', [draft.id])).toHaveLength(2);

    await expect(call('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '다른 답변입니다', acted_by: 'admin-1' }, md)).rejects.toMatchObject({ code: grpc.status.ALREADY_EXISTS });
    expect(await rows('select 1 from inquiry_message where inquiry_id = $1', [draft.id])).toHaveLength(2);

    const record = await call<Record<string, any>>('GetInquiryRecord', { inquiry_id: draft.id, acted_by: 'admin-1' }, md);
    expect(record).toMatchObject({ inquiry_id: draft.id, number: expect.stringMatching(/^Q-\d{4}-\d{4}$/), account_id: draft.accountId, category: 'MERCH', order_ref: 'ORDER-1', title: '응원봉 배송이 궁금합니다', status: 'INQUIRY_STATUS_ANSWERED' });
    expect(record.messages.map((m: any) => m.author_kind)).toEqual(['INQUIRY_AUTHOR_KIND_FAN', 'INQUIRY_AUTHOR_KIND_AGENT']);
  });

  test('R-T57 ③ 아직 답하지 않은 문의에만 남기라고 하면, 그 사이 답한 문의에는 남기지 않고 다시 물은 문의에는 남긴다', async () => {
    const eventId = randomUUID();
    const { draft } = await seed(eventId);
    const other = await seed(eventId);
    const md = metadata();
    const reply = (body: string, requestId = randomUUID()) => call<Record<string, any>>('AddInquiryReply', { request_id: requestId, inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_ANSWER', body, acted_by: 'admin-1', only_if_unanswered: true }, md);
    const waiting = async () => (await call<Record<string, any>>('ListUnansweredInquiries', { event_id: eventId, limit: 50 }, md)).items as { inquiry_id: string; answered_before: boolean }[];
    expect((await waiting()).map((i) => i.inquiry_id).sort()).toEqual([draft.id, other.draft.id].sort());

    const requestId = randomUUID();
    const first = await reply('배송은 내일 시작합니다', requestId);
    expect(first.result).toBe('INQUIRY_REPLY_RESULT_RECORDED');
    expect(await reply('배송은 내일 시작합니다')).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_INQUIRY_ANSWERED', status: 'INQUIRY_STATUS_ANSWERED' });
    // 같은 요청을 다시 보내면 건너뜀이 아니라 처음 결과다
    expect((await reply('배송은 내일 시작합니다', requestId)).message.message_id).toBe(first.message.message_id);
    expect((await waiting()).map((i) => i.inquiry_id)).toEqual([other.draft.id]);

    const inquiry = (await store.get(draft.id))!;
    const more = inquiryMessage({ inquiryId: draft.id, authorKind: 'FAN', kind: 'MESSAGE', body: '아직 받지 못했습니다. 확인해 주세요', nowMs: Date.now() });
    await store.appendMessage({ inquiry: { ...inquiry, status: 'IN_PROGRESS' }, message: more, outbox: caseRequestFor(inquiry, more, true) });
    expect((await waiting()).find((i) => i.inquiry_id === draft.id)).toMatchObject({ answered_before: true });
    expect((await reply('다시 확인하고 있습니다')).result).toBe('INQUIRY_REPLY_RESULT_RECORDED');
    expect(await rows("select count(*)::int as n from inquiry_message where inquiry_id = $1 and author_kind = 'AGENT'", [draft.id])).toEqual([{ n: 2 }]);
  });

  test('F-06-5 ③ CloseInquiry는 CLOSED·closed_at·purge_at을 남기고 닫힌 뒤 답변은 INQUIRY_CLOSED다', async () => {
    const { draft } = await seed();
    const md = metadata();
    const closed = await call<Record<string, any>>('CloseInquiry', { request_id: randomUUID(), inquiry_id: draft.id, acted_by: 'admin-1' }, md);
    expect(closed.status).toBe('INQUIRY_STATUS_CLOSED');
    const db = await rows('select status, closed_at, purge_at, close_request_id, octet_length(close_request_hash) as hash_len from inquiry where id = $1', [draft.id]);
    expect(db[0]).toMatchObject({ status: 'CLOSED', close_request_id: expect.any(String), hash_len: 32 });
    const closedAt = (db[0]!.closed_at as Date).getTime();
    const purge = new Date(closedAt);
    purge.setUTCFullYear(purge.getUTCFullYear() + 5);
    expect((db[0]!.purge_at as Date).getTime()).toBe(purge.getTime());

    const again = await call<Record<string, any>>('CloseInquiry', { request_id: randomUUID(), inquiry_id: draft.id, acted_by: 'admin-1' }, md);
    expect(again.status).toBe('INQUIRY_STATUS_CLOSED');
    const reply = await call<Record<string, any>>('AddInquiryReply', { request_id: randomUUID(), inquiry_id: draft.id, kind: 'INQUIRY_REPLY_KIND_PROGRESS', body: '진행 경과입니다', acted_by: 'admin-1' }, md);
    expect(reply).toMatchObject({ result: 'INQUIRY_REPLY_RESULT_INQUIRY_CLOSED', status: 'INQUIRY_STATUS_CLOSED' });
    expect(await rows('select 1 from inquiry_message where inquiry_id = $1', [draft.id])).toHaveLength(1);
  });

  test('F-06-5 ⑤ 토큰·호출자를 확인하고 없는 문의는 NOT_FOUND다', async () => {
    const { draft } = await seed();
    await expect(call('GetInquiryRecord', { inquiry_id: draft.id }, metadata({ caller: 'ops-svc' }))).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
    await expect(call('GetInquiryRecord', { inquiry_id: draft.id }, metadata({ token: TOKEN, caller: 'purchase-svc' }))).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    await expect(call('GetInquiryRecord', { inquiry_id: randomUUID() }, metadata())).rejects.toMatchObject({ code: grpc.status.NOT_FOUND });
    await expect(call('AddInquiryReply', { request_id: randomUUID(), inquiry_id: 'not-a-uuid', kind: 'INQUIRY_REPLY_KIND_ANSWER', body: '답변입니다', acted_by: 'admin-1' }, metadata())).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
  });

  test('F-06-5 ⑤ core_app은 새 칸을 쓰고 core_notify·core_partner는 문의 표를 읽지 않는다', async () => {
    const grants = await rows("select has_table_privilege('core_app', 'inquiry_message', 'INSERT') as app_insert, has_table_privilege('core_notify', 'inquiry_message', 'SELECT') as notify_read, has_table_privilege('core_partner', 'inquiry', 'SELECT') as partner_read");
    expect(grants[0]).toEqual({ app_insert: true, notify_read: false, partner_read: false });
    await expect(partnerDb.pool.query('select id from inquiry limit 1')).rejects.toMatchObject({ code: '42501' });
  });
});
