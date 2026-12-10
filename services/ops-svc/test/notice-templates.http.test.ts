// 대기실 공지 템플릿 HTTP 경계(F-03-5 OPS-410, openapi /v1/ops/notice-templates*).
// 정본: openapi listOpsNoticeTemplates·createOpsNoticeTemplate·updateOpsNoticeTemplate·createOpsNoticeTemplateApproval,
// NoticeTemplate(4703~4723행)·NoticeTemplateCreate/Update(4688~4702행), docs/planning/03 §3 '공지 관리'(operator C U, commander C U·A).
// 승인은 commander + X-Reauth-Token(act APPROVAL, 패스키)이고, 작성자 본인의 승인은 정본이 막지 않는다(openapi 8182행).
// 이 시험은 구현 전 트리에서 모듈이 없어 모두 404로 실패한다.
import 'reflect-metadata';
import { createService, fakeClock, ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryNoticeTemplateStore, type NoticeTemplateReauth, type NoticeTemplateUsage } from '../src/modules/notice-templates/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-01T03:00:00.000Z');
const identity = new FakeIdentity();

/** 재인증 대역: 토큰 값이 계정 ID다(성공). 'wrong'은 다른 계정, 그 밖의 실패는 403 reauth-required다 */
const reauth: NoticeTemplateReauth = {
  async verify(token) {
    if (!token || token === 'expired') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: token === 'wrong' ? randomUUID() : token, factors: ['passkey'] };
  },
};
const usage = {
  inUseSlugs: new Set<string>(),
  async inUse(slug: string) {
    return this.inUseSlugs.has(slug);
  },
} satisfies NoticeTemplateUsage & { inUseSlugs: Set<string> };

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryNoticeTemplateStore;
let chain: MemoryAuditChain;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(): Promise<void> {
  const clock = fakeClock({ now: NOW });
  store = new MemoryNoticeTemplateStore();
  chain = new MemoryAuditChain();
  usage.inUseSlugs.clear();
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: chain, noticeTemplates: { store, reauth, usage } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

const TEXTS = { ko: '접속이 많아 입장이 늦어질 수 있습니다', en: 'Entry may be delayed', ja: '入場が遅れることがあります', zh: '入场可能会延迟' };
const createBody = (o: Record<string, unknown> = {}) => ({ templateId: 'entry-delay', title: '입장 지연 안내', texts: TEXTS, ...o });

const send = (method: 'GET' | 'POST' | 'PATCH', url: string, who: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) =>
  svc.http.inject({
    method,
    url,
    headers: { ...who, ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
const post = (url: string, who: Record<string, string>, body?: unknown, key: string | null = randomUUID(), headers: Record<string, string> = {}) =>
  send('POST', url, who, body, { ...(key === null ? {} : { 'idempotency-key': key }), ...headers });
const get = (url: string, who: Record<string, string>) => send('GET', url, who);
const patch = (url: string, who: Record<string, string>, body: unknown, ifMatch?: string) =>
  send('PATCH', url, who, body, ifMatch === undefined ? {} : { 'if-match': ifMatch });
const auditTypes = () => chain.entries.map((e) => e.recordType);

describe('/v1/ops/notice-templates 목록·만들기', () => {
  test('NOT-01 [ASVS v5.0.0-8.2.3] operator가 만들면 IN_REVIEW·판 1로 시작하고 목록 커서·상태·no-store를 지킨다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const a = await post('/v1/ops/notice-templates', operator, createBody({ templateId: 'entry-delay', title: '입장 지연' }));
    expect(a.statusCode).toBe(201);
    expect(a.headers.etag).toBe('"1"');
    expect(JSON.parse(a.payload)).toMatchObject({ templateId: 'entry-delay', title: '입장 지연', texts: TEXTS, status: 'IN_REVIEW', approvedBy: null, approvedAt: null, lastUsedAt: null, version: 1 });

    const b = await post('/v1/ops/notice-templates', operator, createBody({ templateId: 'pg-check', title: '결제사 점검' }));
    const c = await post('/v1/ops/notice-templates', operator, createBody({ templateId: 'payment-delay', title: '결제 확인 지연' }));
    expect([b.statusCode, c.statusCode]).toEqual([201, 201]);

    const list = await get('/v1/ops/notice-templates?limit=2', operator);
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toContain('no-store');
    const first = JSON.parse(list.payload) as { items: { templateId: string }[]; nextCursor: string | null };
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const secondResponse = await get(`/v1/ops/notice-templates?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`, operator);
    const second = JSON.parse(secondResponse.payload) as { items: { templateId: string }[] };
    expect(second.items).toHaveLength(1);
    expect(new Set([...first.items, ...second.items].map((x) => x.templateId)).size).toBe(3);

    const reviewing = JSON.parse((await get('/v1/ops/notice-templates?status=IN_REVIEW&limit=100', operator)).payload) as { items: unknown[]; nextCursor: string | null };
    expect(reviewing.items).toHaveLength(3);
    expect(reviewing.nextCursor).toBeNull();
    expect((JSON.parse((await get('/v1/ops/notice-templates?status=APPROVED', operator)).payload) as { items: unknown[] }).items).toHaveLength(0);

    expect((await get('/v1/ops/notice-templates?status=DRAFT', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/notice-templates?limit=101', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/notice-templates?limit=0', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/notice-templates', identity.ops('viewer'))).statusCode).toBe(403);
    expect((await get('/v1/ops/notice-templates', identity.ops('cs_agent'))).statusCode).toBe(403);
    expect((await post('/v1/ops/notice-templates', identity.ops('viewer'), createBody())).statusCode).toBe(403);
    expect((await post('/v1/ops/notice-templates', identity.ops('cs_lead'), createBody())).statusCode).toBe(403);
    expect(auditTypes().filter((t) => t === 'NOTICE_TEMPLATE_CREATED')).toHaveLength(3);
  });

  test('NOT-02 [ASVS v5.0.0-2.4.1] 만들기는 Idempotency-Key를 요구하고, 같은 키·같은 본문은 같은 템플릿, 다른 본문은 422, 다른 키의 같은 templateId는 409다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const body = createBody();
    const key = randomUUID();
    expect((await post('/v1/ops/notice-templates', operator, body, null)).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, body, 'not-a-uuid')).statusCode).toBe(400);

    const first = await post('/v1/ops/notice-templates', operator, body, key);
    expect(first.statusCode).toBe(201);
    const replay = await post('/v1/ops/notice-templates', operator, body, key);
    expect(replay.statusCode).toBe(201);
    expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));
    expect(store.templates.size).toBe(1);

    const reused = await post('/v1/ops/notice-templates', operator, createBody({ title: '다른 템플릿' }), key);
    expect(reused.statusCode).toBe(422);
    expect((JSON.parse(reused.payload) as { type: string }).type).toBe('https://peaket.example/problems/idempotency-key-reused');

    const duplicate = await post('/v1/ops/notice-templates', operator, createBody(), randomUUID());
    expect(duplicate.statusCode).toBe(409);
    expect(store.templates.size).toBe(1);
  });

  test('NOT-03 [ASVS v5.0.0-2.2.3] 만들기 본문의 글자 수·ID 꼴·모르는 칸을 막고 제어 문자를 지운다', async () => {
    await harness();
    const operator = identity.ops('operator');
    let n = 0;
    const unique = (o: Record<string, unknown> = {}) => createBody({ templateId: `t-${n++}-valid`, ...o });
    for (const templateId of ['ent', 'entry-delay', 'a'.repeat(40)]) expect((await post('/v1/ops/notice-templates', operator, createBody({ templateId }))).statusCode).toBe(201);
    for (const templateId of ['En', 'ab', 'a'.repeat(41), 'entry_delay', '연장']) expect((await post('/v1/ops/notice-templates', operator, createBody({ templateId }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ title: '' }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ title: '가'.repeat(60) }))).statusCode).toBe(201);
    expect((await post('/v1/ops/notice-templates', operator, unique({ title: '가'.repeat(61) }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ texts: { ko: '가'.repeat(120) } }))).statusCode).toBe(201);
    expect((await post('/v1/ops/notice-templates', operator, unique({ texts: { ko: '가'.repeat(121) } }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ texts: { ko: '' } }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ texts: { fr: 'bonjour' } }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ extra: true }))).statusCode).toBe(400);
    expect((await post('/v1/ops/notice-templates', operator, unique({ texts: { ko: '입\u202e장\u0007 지연' } }))).statusCode).toBe(201);
    const stored = [...store.templates.values()].at(-1)!;
    expect(stored.texts.ko).toBe('입장 지연');
  });
});

describe('/v1/ops/notice-templates/{templateId} 고치기', () => {
  test('NOT-04 [ASVS v5.0.0-2.3.3] 고치기는 If-Match(없으면 428, 다르면 412)와 판 올림을 지키고, 승인한 템플릿은 IN_REVIEW로 돌린다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const created = JSON.parse((await post('/v1/ops/notice-templates', operator, createBody())).payload) as { templateId: string; version: number };
    const url = `/v1/ops/notice-templates/${created.templateId}`;

    const noIfMatch = await patch(url, operator, { title: '새 제목' });
    expect(noIfMatch.statusCode).toBe(428);
    expect((JSON.parse(noIfMatch.payload) as { type: string }).type).toBe('https://peaket.example/problems/precondition-required');
    const stale = await patch(url, operator, { title: '새 제목' }, '"9"');
    expect(stale.statusCode).toBe(412);
    expect((JSON.parse(stale.payload) as { type: string }).type).toBe('https://peaket.example/problems/precondition-failed');

    const updated = await patch(url, operator, { title: '입장 지연(고침)' }, '"1"');
    expect(updated.statusCode).toBe(200);
    expect(updated.headers.etag).toBe('"2"');
    expect(JSON.parse(updated.payload)).toMatchObject({ title: '입장 지연(고침)', texts: TEXTS, status: 'IN_REVIEW', version: 2 });
    expect((await patch(url, operator, {}, '"2"')).statusCode).toBe(400);
    expect((await patch(url, operator, { texts: { ko: '가'.repeat(121) } }, '"2"')).statusCode).toBe(400);
    expect((await patch('/v1/ops/notice-templates/unknown', operator, { title: '없음' }, '"1"')).statusCode).toBe(404);
    expect((await patch(url, identity.ops('viewer'), { title: '권한 없음' }, '"2"')).statusCode).toBe(403);

    // 승인한 뒤 고치면 다시 검토 중이 되고 승인 칸이 빈다
    const approved = await post(`${url}/approvals`, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"2"' });
    expect(approved.statusCode).toBe(200);
    expect(JSON.parse(approved.payload)).toMatchObject({ status: 'APPROVED', version: 3 });
    const reverted = await patch(url, operator, { texts: { ...TEXTS, ko: '문구 고침' } }, '"3"');
    expect(reverted.statusCode).toBe(200);
    expect(JSON.parse(reverted.payload)).toMatchObject({ status: 'IN_REVIEW', approvedBy: null, approvedAt: null, version: 4 });

    // 지금 명령 7로 걸린 템플릿은 고칠 수 없다(409)
    usage.inUseSlugs.add(created.templateId);
    expect((await patch(url, operator, { title: '걸린 템플릿' }, '"4"')).statusCode).toBe(409);
    expect(auditTypes().filter((t) => t === 'NOTICE_TEMPLATE_UPDATED')).toHaveLength(2);
  });
});

describe('/v1/ops/notice-templates/{templateId}/approvals 승인', () => {
  test('NOT-05 [ASVS v5.0.0-2.3.3] 승인은 commander·재인증·If-Match·네 언어를 요구하고, 승인 기록을 같은 저장에 남긴다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    let n = 0;
    const create = async (texts: Record<string, string> = TEXTS) =>
      JSON.parse((await post('/v1/ops/notice-templates', operator, createBody({ templateId: `approval-${n++}`, texts }))).payload) as { templateId: string; version: number };

    const t1 = await create();
    const url1 = `/v1/ops/notice-templates/${t1.templateId}/approvals`;
    // 역할·재인증·If-Match 순서
    expect((await post(url1, operator, undefined, null, { 'x-reauth-token': operator['x-user-id']!, 'if-match': '"1"' })).statusCode).toBe(403);
    expect((await post(url1, commander, undefined, null, { 'if-match': '"1"' })).statusCode).toBe(403);
    expect((JSON.parse((await post(url1, commander, undefined, null, { 'if-match': '"1"' })).payload) as { type: string }).type).toBe('https://peaket.example/problems/reauth-required');
    expect((await post(url1, commander, undefined, null, { 'x-reauth-token': 'wrong', 'if-match': '"1"' })).statusCode).toBe(403);
    expect((await post(url1, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']! })).statusCode).toBe(428);
    expect((await post(url1, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"9"' })).statusCode).toBe(412);

    // 작성자 본인의 승인도 정본이 막지 않는다(openapi 8182행). 같은 판을 다시 승인하면 같은 200이다
    const ok = await post(url1, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"1"' });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers.etag).toBe('"2"');
    const approved = JSON.parse(ok.payload) as { status: string; approvedBy: { adminAccountId: string; role: string }; approvedAt: string; version: number };
    expect(approved).toMatchObject({ status: 'APPROVED', approvedBy: { adminAccountId: commander['x-user-id'], role: 'commander' }, version: 2 });
    expect(typeof approved.approvedAt).toBe('string');
    const again = await post(url1, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"2"' });
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.payload)).toEqual(approved);
    expect((await store.approvalsOf([...store.templates.values()][0]!.id)).length).toBe(1);
    expect(auditTypes().filter((t) => t === 'NOTICE_TEMPLATE_APPROVED')).toHaveLength(1);

    // 작성자 본인(commander)이 만든 템플릿도 정본은 막지 않는다(openapi 8182행). 2인 승인 규칙은 계약에 없다
    const own = JSON.parse((await post('/v1/ops/notice-templates', commander, createBody({ templateId: 'self-approval' }))).payload) as { templateId: string };
    const self = await post(`/v1/ops/notice-templates/${own.templateId}/approvals`, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"1"' });
    expect(self.statusCode).toBe(200);
    expect(JSON.parse(self.payload)).toMatchObject({ status: 'APPROVED', approvedBy: { adminAccountId: commander['x-user-id'] }, version: 2 });

    // 네 언어가 없으면 422이고 상태를 바꾸지 않는다
    const t2 = await create({ ko: '한국어만' });
    const url2 = `/v1/ops/notice-templates/${t2.templateId}/approvals`;
    const incomplete = await post(url2, commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"1"' });
    expect(incomplete.statusCode).toBe(422);
    expect((JSON.parse(incomplete.payload) as { type: string }).type).toBe('https://peaket.example/problems/invalid-command');
    const list = JSON.parse((await get('/v1/ops/notice-templates?limit=100', operator)).payload) as { items: { templateId: string; status: string; version: number }[] };
    expect(list.items.find((x) => x.templateId === t2.templateId)).toMatchObject({ status: 'IN_REVIEW', version: 1 });

    expect((await post('/v1/ops/notice-templates/unknown/approvals', commander, undefined, null, { 'x-reauth-token': commander['x-user-id']!, 'if-match': '"1"' })).statusCode).toBe(404);
  });
});
