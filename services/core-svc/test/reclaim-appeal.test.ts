// 양도 회수의 예고·소명·결과, core-svc 쪽(ADR-0623, POL-038 ③, SCR-042).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { randomUUID } from 'node:crypto';
import { coreV1Core } from '@peaket/contracts/proto';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { fraudEmailBodyOf } from '../src/modules/notify/domain/fraud-notices.js';
import { AppealNotices } from '../src/modules/notify/index.js';
import { MemoryReclaimAppealViews, MemorySupportAppealStore, MemoryFraudAppealViews, reclaimAppealId, reclaimAppealService, SupportAppeals, SupportReclaims, type AppealTargetResult } from '../src/modules/support/index.js';

const T0 = Date.parse('2026-12-28T01:00:00.000Z');
const DAY = 86_400_000;
const ME = randomUUID();
const APPROVAL = randomUUID();
const view = (o: Partial<{ outcome: 'RECLAIMED' | 'NOT_RECLAIMED' | null; dueAtMs: number }> = {}) => ({ approvalId: APPROVAL, accountId: ME, eventId: randomUUID(), ticketId: randomUUID(), seatLabel: null, dueAtMs: T0 + DAY, outcome: null, ...o });
const idem = () => ({ accountRef: ME, operation: 'CREATE_APPEAL', key: randomUUID(), requestHash: new Uint8Array([1]) });

let now: number;
let jobs: { kind: string; dedupKey: string; vars: Record<string, unknown> }[];
let store: MemorySupportAppealStore;
let views: MemoryReclaimAppealViews;
let reclaims: SupportReclaims;
let answer: () => Promise<AppealTargetResult>;
let submitted: Record<string, unknown>[];
let appeals: SupportAppeals;

beforeEach(() => {
  now = T0;
  jobs = [];
  submitted = [];
  store = new MemorySupportAppealStore();
  views = new MemoryReclaimAppealViews();
  reclaims = new SupportReclaims({ views, store, now: () => now });
  reclaims.attachNotices(
    new AppealNotices({
      clock: { now: () => now, monotonicMs: () => now },
      catalog: { getBookingNotice: async () => ({ productionName: '겨울 콘서트', eventStartsAt: '2027-01-02T09:00:00.000Z' }) } as never,
      writer: { enqueueManyWithInbox: async (items: { job: (typeof jobs)[number] }[]) => { jobs.push(...items.map((i) => i.job)); return []; } } as never,
    }),
  );
  answer = async () => ({ result: 'SUBMITTED' });
  appeals = new SupportAppeals({ store, views: new MemoryFraudAppealViews(), now: () => now, targets: { submit: async (i) => { submitted.push({ ...i }); return answer(); } } });
});

const submit = (targetId: string = APPROVAL) => appeals.submit({ accountId: ME }, idem(), { kind: 'RECLAIM', targetId, body: '친구에게 받았습니다' });

describe('대상을 확인하지 못할 때', () => {
  test('503의 제목은 오류 목록의 제목이다', async () => {
    answer = async () => ({ result: 'UNAVAILABLE' });
    await expect(submit()).rejects.toMatchObject({ slug: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다' });
  });
});

describe('예고와 결과 알림', () => {
  test('예고와 결과를 이메일·웹 푸시로 한 번씩 알리고, 같은 상태를 다시 받아도 늘지 않는다', async () => {
    await reclaims.apply(view());
    await reclaims.apply(view());
    expect(jobs.map((j) => j.kind)).toEqual(['TRANSFER_RECLAIM_NOTICE', 'TRANSFER_RECLAIM_NOTICE']);
    expect(jobs[0]!.vars).toEqual({ url: `/my/appeals/${APPROVAL}`, productionName: '겨울 콘서트', eventStartsAt: '2027-01-02T09:00:00.000Z', dueAt: new Date(T0 + DAY).toISOString() });
    await reclaims.apply(view({ outcome: 'RECLAIMED' }));
    await reclaims.apply(view({ outcome: 'RECLAIMED' }));
    expect(jobs).toHaveLength(4);
    expect(new Set(jobs.map((j) => j.dedupKey)).size).toBe(4);
  });

  test('이메일은 정해진 것이 없음과 기한을 적고, 결과마다 글이 다르다', () => {
    const mail = (kind: 'TRANSFER_RECLAIM_NOTICE' | 'TRANSFER_RECLAIM_RESULT', vars: Record<string, string>) => fraudEmailBodyOf(kind, { url: `/my/appeals/${APPROVAL}`, ...vars }, 'https://peaket.example')!;
    const notice = mail('TRANSFER_RECLAIM_NOTICE', { dueAt: new Date(T0 + DAY).toISOString() });
    expect(notice).toContain('아직 정해진 것은 없습니다');
    expect(notice).toContain('12월 29일');
    expect(notice).toContain(`https://peaket.example/my/appeals/${APPROVAL}`);
    expect(mail('TRANSFER_RECLAIM_RESULT', { result: 'RECLAIMED' })).toContain('결제한 분에게 돌아갔습니다');
    expect(mail('TRANSFER_RECLAIM_RESULT', { result: 'NOT_RECLAIMED' })).toContain('회수하지 않습니다');
  });

  test('늦게 온 예고가 결과를 되돌리지 않고, 남의 예고는 목록에 없다', async () => {
    await reclaims.apply(view({ outcome: 'NOT_RECLAIMED' }));
    await reclaims.apply(view());
    expect((await reclaims.list(ME)).items).toEqual([expect.objectContaining({ requestId: APPROVAL, status: 'NOT_RECLAIMED' })]);
    expect((await reclaims.list(randomUUID())).items).toEqual([]);
  });
});

describe('소명 제출', () => {
  test('회수 예고 하나에 소명은 하나다. 결과가 오면 소명에 적힌다', async () => {
    const made = await submit();
    expect(made).toMatchObject({ appealId: reclaimAppealId(APPROVAL), kind: 'RECLAIM', status: 'SUBMITTED' });
    await expect(submit()).rejects.toMatchObject({ status: 409, slug: 'appeal-state-invalid' });
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).not.toHaveProperty('body');

    await reclaims.apply(view({ outcome: 'NOT_RECLAIMED' }));
    expect(await appeals.get({ accountId: ME }, reclaimAppealId(APPROVAL))).toMatchObject({ status: 'DECIDED', result: 'NOT_RECLAIMED', decidedAt: new Date(T0).toISOString() });
  });

  test('ops에 잇지 못하면 503이고 저장하지 않는다. 다시 내면 같은 ID로 잇는다', async () => {
    answer = async () => ({ result: 'UNAVAILABLE' });
    await expect(submit()).rejects.toMatchObject({ status: 503 });
    expect(store.rows.size).toBe(0);
    answer = async () => ({ result: 'SUBMITTED' });
    await submit();
    expect(new Set(submitted.map((s) => s.appealId))).toEqual(new Set([reclaimAppealId(APPROVAL)]));
  });

  test('기한이 지난 소명은 닫힌 채 남고 승인 화면에는 보이지 않는다. 모양이 틀린 대상은 404다', async () => {
    answer = async () => ({ result: 'EXPIRED' });
    expect(await submit()).toMatchObject({ status: 'INVALID' });
    expect(await reclaims.appeal(APPROVAL)).toBeNull();
    await expect(submit('not-a-uuid')).rejects.toMatchObject({ status: 404 });
  });
});

describe('ReclaimAppealService gRPC', () => {
  const TOKEN = 'internal-test';
  let server: grpc.Server;
  let client: any;
  beforeAll(async () => {
    const s = reclaimAppealService({ token: TOKEN, reclaims: { apply: (v) => reclaims.apply(v), appeal: (id) => reclaims.appeal(id) } });
    server = new grpc.Server();
    server.addService(s.definition, s.handlers);
    const port = await new Promise<number>((ok, no) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? no(e) : ok(p))));
    const def = protoLoader.fromJSON(coreV1Core as never, { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
    client = new (grpc.loadPackageDefinition(def) as any).peaket.core.v1.ReclaimAppealService(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
  });
  afterAll(() => {
    client.close();
    server.forceShutdown();
  });
  const call = (method: string, req: object, token = TOKEN, caller = 'ops-svc') =>
    new Promise<any>((ok, no) => {
      const md = new grpc.Metadata();
      md.set(INTERNAL_GRPC_TOKEN_HEADER, token);
      md.set(INTERNAL_GRPC_CALLER_HEADER, caller);
      client[method](req, md, (e: unknown, v: unknown) => (e ? no(e) : ok(v)));
    });
  const wire = (o: object = {}) => ({ approval_id: APPROVAL, account_id: ME, event_id: randomUUID(), ticket_id: randomUUID(), seat_label: 'R구역 12열 7번', due_at: { seconds: (T0 + DAY) / 1000 }, ...o });

  test('예고를 받고, 낸 소명의 글을 준다. 소명이 없으면 NOT_FOUND다', async () => {
    await call('SetReclaimAppealView', wire());
    expect((await reclaims.list(ME)).items).toEqual([expect.objectContaining({ seatLabel: 'R구역 12열 7번', dueAt: new Date(T0 + DAY).toISOString(), status: 'OPEN' })]);
    await expect(call('GetReclaimAppeal', { approval_id: APPROVAL })).rejects.toMatchObject({ code: grpc.status.NOT_FOUND });
    await submit();
    expect(await call('GetReclaimAppeal', { approval_id: APPROVAL })).toMatchObject({ body: '친구에게 받았습니다', submitted_at: { seconds: T0 / 1000 } });
  });

  test('토큰이 틀리거나 다른 서비스면 거절하고, 값이 빠지면 받지 않는다', async () => {
    await expect(call('GetReclaimAppeal', { approval_id: APPROVAL }, 'wrong')).rejects.toMatchObject({ code: grpc.status.UNAUTHENTICATED });
    await expect(call('GetReclaimAppeal', { approval_id: APPROVAL }, TOKEN, 'queue-svc')).rejects.toMatchObject({ code: grpc.status.PERMISSION_DENIED });
    await expect(call('SetReclaimAppealView', wire({ account_id: '' }))).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    await expect(call('SetReclaimAppealView', wire({ outcome: 9 }))).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    expect((await reclaims.list(ME)).items).toEqual([]);
  });
});
