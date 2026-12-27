// 예매 제한·부정 예매 소명의 글과 결과, 예매 제한 알림, core-svc 쪽(ADR-0625, SCR-042).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { coreV1Core } from '@peaket/contracts/proto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { fraudEmailBodyOf } from '../src/modules/notify/domain/fraud-notices.js';
import { AppealNotices } from '../src/modules/notify/index.js';
import { appealRecordService, AppealRecords, appealResponse, applyBookingRestrictionView, MemoryBookingRestrictionViews, MemorySupportAppealStore, newAppeal, type AppealKind } from '../src/modules/support/index.js';

const T0 = Date.parse('2026-12-28T01:00:00.000Z');
const DAY = 86_400_000;
const ME = randomUUID();
let jobs: { kind: string; dedupKey: string; vars: Record<string, unknown> }[];
let store: MemorySupportAppealStore;
let records: AppealRecords;
let notices: AppealNotices;

beforeEach(() => {
  jobs = [];
  store = new MemorySupportAppealStore();
  records = new AppealRecords({ store });
  notices = new AppealNotices({
    clock: { now: () => T0, monotonicMs: () => T0 },
    writer: { enqueueManyWithInbox: async (items: { job: (typeof jobs)[number] }[]) => { jobs.push(...items.map((i) => i.job)); return []; } } as never,
  });
  records.attachNotices(notices);
});

async function appeal(kind: AppealKind, body = '일정이 바뀌었습니다') {
  const a = newAppeal({ accountId: ME, kind, targetId: randomUUID(), body, nowMs: T0 });
  await store.put(a);
  return a;
}
const decision = (appealId: string, over = {}) => ({ appealId, result: 'KEPT' as const, note: '취소 기록이 확인되었습니다', decidedAtMs: T0 + 1_000, ...over });

describe('결정 적기', () => {
  test('예매 제한 소명은 결과와 사유를 적고 한 번 알린다. 알림에는 결과와 사유가 없다', async () => {
    const a = await appeal('RESTRICTION');
    expect(await records.recordResult(decision(a.id))).toBe(true);
    expect(await records.recordResult(decision(a.id, { result: 'LIFTED', note: null }))).toBe(true);
    expect(appealResponse((await store.get(a.id))!)).toMatchObject({ status: 'DECIDED', result: 'KEPT', resultNote: '취소 기록이 확인되었습니다', decidedAt: new Date(T0 + 1_000).toISOString() });
    expect(jobs.map((j) => [j.kind, j.vars])).toEqual(Array(2).fill(['RESTRICTION_APPEAL_DECIDED', { url: `/my/appeals/${a.targetId}` }]));
  });

  test('부정 예매 소명과 부정 예매 제한에 낸 소명은 적기만 한다(사건 사본이 따로 알린다)', async () => {
    const fraud = await appeal('FRAUD_CASE');
    const onRestriction = await appeal('RESTRICTION');
    await records.recordResult(decision(fraud.id, { result: null, note: null }));
    await records.recordResult(decision(onRestriction.id, { result: 'ACCEPTED' }));
    expect(await store.get(fraud.id)).toMatchObject({ status: 'DECIDED', result: null });
    expect(await store.get(onRestriction.id)).toMatchObject({ status: 'DECIDED', result: 'ACCEPTED' });
    expect(jobs).toEqual([]);
  });

  test('알림을 적지 못하면 결정도 적지 않아 다시 받을 수 있다', async () => {
    const a = await appeal('RESTRICTION');
    records.attachNotices({ restricted: async () => {}, appealDecided: async () => { throw new Error('알림 저장 실패'); } });
    await expect(records.recordResult(decision(a.id))).rejects.toThrow('알림 저장 실패');
    expect((await store.get(a.id))!.status).toBe('SUBMITTED');
  });
});

describe('예매 제한 알림', () => {
  const view = (over = {}) => ({ accountId: ME, restrictionId: '0194f0aa-0000-7000-8000-000000000001', state: 'ACTIVE', reasonCode: 'ABUSE', startsAtMs: T0, endsAtMs: T0 + 30 * DAY, appealDueAtMs: T0 + 3 * DAY, version: 1, ...over });

  test('남용으로 제한되면 소명 기한을 한 번 알린다. 부정 예매 제한, 풀림, 지난 판, 지난 기한은 알리지 않는다', async () => {
    const views = new MemoryBookingRestrictionViews();
    for (const v of [view(), view(), view({ version: 2, state: 'LIFTED' })]) await applyBookingRestrictionView(views, v, notices, T0);
    await applyBookingRestrictionView(new MemoryBookingRestrictionViews(), view({ reasonCode: 'FRAUD' }), notices, T0);
    await applyBookingRestrictionView(new MemoryBookingRestrictionViews(), view({ restrictionId: randomUUID() }), notices, T0 + 3 * DAY);
    expect(jobs.map((j) => j.kind)).toEqual(['BOOKING_RESTRICTED', 'BOOKING_RESTRICTED']);
    const mail = fraudEmailBodyOf('BOOKING_RESTRICTED', jobs[0]!.vars as never, 'https://peaket.example')!;
    expect(mail).toContain('12월 31일');
    expect(mail).toContain('이미 예매하신 표는 그대로 쓰실 수 있습니다');
    expect(mail).toContain('/my/appeals/0194f0aa-0000-7000-8000-000000000001');
  });
});

describe('AppealRecordService gRPC', () => {
  let server: grpc.Server;
  let client: any;
  beforeAll(async () => {
    const s = appealRecordService({ records: { texts: (ids) => records.texts(ids), recordResult: (i) => records.recordResult(i) } });
    server = new grpc.Server();
    server.addService(s.definition, s.handlers);
    const port = await new Promise<number>((ok, no) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? no(e) : ok(p))));
    const def = protoLoader.fromJSON(coreV1Core as never, { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
    client = new (grpc.loadPackageDefinition(def) as any).peaket.core.v1.AppealRecordService(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
  });
  afterAll(() => {
    client.close();
    server.forceShutdown();
  });
  const call = (method: string, req: object) => new Promise<any>((ok, no) => client[method](req, (e: unknown, v: unknown) => (e ? no(e) : ok(v))));

  test('글을 준다. 없는 소명, 닫힌 소명, 글을 지운 소명은 빠진다', async () => {
    const a = await appeal('RESTRICTION');
    const closed = await appeal('FRAUD_CASE');
    await store.put({ ...closed, status: 'INVALID' });
    const erased = await appeal('FRAUD_CASE', '');
    const { appeals } = await call('GetAppealTexts', { appeal_ids: [a.id, closed.id, erased.id, randomUUID()] });
    expect(appeals).toEqual([{ appeal_id: a.id, body: '일정이 바뀌었습니다', submitted_at: expect.objectContaining({ seconds: T0 / 1000 }) }]);
  });

  test('결정을 받는다. 없는 소명은 NOT_FOUND, 모르는 결과와 긴 사유는 INVALID_ARGUMENT다', async () => {
    const a = await appeal('RESTRICTION');
    const req = (over = {}) => ({ appeal_id: a.id, result: 'KEPT', note: '', decided_at: { seconds: T0 / 1000 }, ...over });
    await expect(call('RecordAppealResult', req({ result: 'DELETED' }))).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    await expect(call('RecordAppealResult', req({ note: '가'.repeat(1_001) }))).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    await expect(call('RecordAppealResult', req({ appeal_id: randomUUID() }))).rejects.toMatchObject({ code: grpc.status.NOT_FOUND });
    await call('RecordAppealResult', req());
    expect(await store.get(a.id)).toMatchObject({ status: 'DECIDED', result: 'KEPT', resultNote: null });
  });
});
