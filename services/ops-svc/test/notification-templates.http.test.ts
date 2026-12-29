// 알림 템플릿 HTTP 경계(SCR-073, openapi /v1/ops/notification-templates* 8경로, ADR-0391, notify §4.12).
// 정본: listOpsNotificationTemplates·createOpsNotificationTemplate·getOpsNotificationTemplate·
// createOpsNotificationTemplateReview·Submission·ProviderRefresh·Activation·Retirement.
// 이 시험은 구현 전 트리에서 404로 실패한다(시험 먼저, ADR-0372).
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryNoticeTemplateStore, type NoticeTemplateReauth, type NoticeTemplateUsage } from '../src/modules/notice-templates/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const identity = new FakeIdentity();

const reauth: NoticeTemplateReauth = {
  async verify(token) {
    if (!token || token === 'expired') throw new Error('reauth-required');
    return { accountId: token, factors: ['passkey'] };
  },
};
const usage = {
  inUseSlugs: new Set<string>(),
  async inUse(slug: string) {
    return this.inUseSlugs.has(slug);
  },
} satisfies NoticeTemplateUsage & { inUseSlugs: Set<string> };

let svc: Awaited<ReturnType<typeof createService>>;
let chain: MemoryAuditChain;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(): Promise<void> {
  const clock = fakeClock({ now: NOW });
  chain = new MemoryAuditChain();
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: chain, noticeTemplates: { store: new MemoryNoticeTemplateStore(), reauth, usage } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

type Who = Record<string, string>;
const send = (method: 'GET' | 'POST', url: string, who: Who, body?: unknown, headers: Record<string, string> = {}) =>
  svc.http.inject({
    method,
    url,
    headers: { ...who, ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
const post = (url: string, who: Who, body?: unknown, key: string | null = randomUUID(), headers: Record<string, string> = {}) =>
  send('POST', url, who, body, { ...(key === null ? {} : { 'idempotency-key': key }), ...headers });
const get = (url: string, who: Who) => send('GET', url, who);
const problemType = (payload: string) => (JSON.parse(payload) as { type?: string }).type ?? '';

const CHECK_ALL = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'];
const reviewBody = (o: Record<string, unknown> = {}) => ({ decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL, ...o });
const retireBody = (o: Record<string, unknown> = {}) => ({ reason: '새 판으로 바꿈', emergency: false, ...o });

/** 등록 → cs_lead 승인 → commander 제출·상태 확인까지. 제출자를 돌려준다 */
async function readyToActivate(version = 1, submitterRole: 'operator' | 'commander' = 'operator') {
  const operator = identity.ops('operator');
  const csLead = identity.ops('cs_lead');
  const submitter = identity.ops(submitterRole);
  const created = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version });
  expect(created.statusCode).toBe(201);
  const id = (JSON.parse(created.payload) as { templateId: string }).templateId;
  expect((await post(`/v1/ops/notification-templates/${id}/internal-review`, csLead, reviewBody())).statusCode).toBe(200);
  expect((await post(`/v1/ops/notification-templates/${id}/submissions`, submitter)).statusCode).toBe(202);
  const refreshed = await post(`/v1/ops/notification-templates/${id}/provider-refresh`, submitter);
  expect(refreshed.statusCode).toBe(200);
  expect(JSON.parse(refreshed.payload)).toMatchObject({ status: 'APPROVED', providerStatus: 'APPROVED' });
  return { id, submitter };
}

describe('/v1/ops/notification-templates 목록·커서·권한', () => {
  test('N-T35 ① 종류·언어·상태로 거르고 커서로 다음 쪽을 읽으며 viewer·cs_agent는 읽기만 한다', async () => {
    await harness();
    const operator = identity.ops('operator');
    for (const [version, locale] of [[1, 'ko'], [2, 'ko'], [1, 'en']] as const) {
      expect((await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale, version })).statusCode).toBe(201);
    }
    expect((await post('/v1/ops/notification-templates', operator, { kind: 'EVENT_CANCELLATION_CONFIRMED', locale: 'ko', version: 1 })).statusCode).toBe(201);

    const first = await get('/v1/ops/notification-templates?limit=2', operator);
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toContain('private');
    expect(first.headers['cache-control']).toContain('no-store');
    const page1 = JSON.parse(first.payload) as { items: { templateId: string; kind: string }[]; nextCursor: string | null };
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = JSON.parse((await get(`/v1/ops/notification-templates?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`, operator)).payload) as {
      items: { templateId: string }[];
      nextCursor: string | null;
    };
    expect(page2.items).toHaveLength(2);
    expect(page2.nextCursor).toBeNull();
    expect(new Set([...page1.items, ...page2.items].map((x) => x.templateId)).size).toBe(4);

    const korean = JSON.parse((await get('/v1/ops/notification-templates?kind=BOOKING_CONFIRMED&locale=ko&limit=100', operator)).payload) as { items: { kind: string; locale: string }[] };
    expect(korean.items).toHaveLength(2);
    expect(korean.items.every((x) => x.kind === 'BOOKING_CONFIRMED' && x.locale === 'ko')).toBe(true);
    expect((JSON.parse((await get('/v1/ops/notification-templates?status=DRAFT&limit=100', operator)).payload) as { items: unknown[] }).items).toHaveLength(4);

    expect((await get('/v1/ops/notification-templates?status=NOPE', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/notification-templates?locale=fr', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/notification-templates?limit=101', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/notification-templates', identity.ops('viewer'))).statusCode).toBe(200);
    expect((await get('/v1/ops/notification-templates', identity.ops('cs_agent'))).statusCode).toBe(200);
    expect((await post('/v1/ops/notification-templates', identity.ops('viewer'), { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 })).statusCode).toBe(403);
    expect((await post('/v1/ops/notification-templates', identity.ops('cs_lead'), { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 })).statusCode).toBe(403);
  });
});

describe('/v1/ops/notification-templates 등록', () => {
  test('N-T35 ② 코드에 있는 판을 DRAFT로 등록하고 같은 판·없는 판·멱등 키를 가른다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const key = randomUUID();
    const first = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, key);
    expect(first.statusCode).toBe(201);
    const view = JSON.parse(first.payload) as { templateId: string; status: string; active: boolean; templateCode: string; contentSha256: string; provider: string | null; messageType: string; emphasizeType: string };
    expect(view).toMatchObject({
      status: 'DRAFT',
      active: false,
      templateCode: 'PEAKET_BOOKING_CONFIRMED_KO_V1',
      provider: null,
      messageType: 'BA',
      emphasizeType: 'NONE',
    });
    expect(view.contentSha256).toMatch(/^[a-f0-9]{64}$/);

    const replay = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, key);
    expect(replay.statusCode).toBe(201);
    expect(JSON.parse(replay.payload)).toEqual(view);

    const reuse = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 2 }, key);
    expect(reuse.statusCode).toBe(422);
    expect(problemType(reuse.payload)).toMatch(/idempotency-key-reused$/);

    const duplicate = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 });
    expect(duplicate.statusCode).toBe(409);
    expect(problemType(duplicate.payload)).toMatch(/notification-template-version-exists$/);

    const missing = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 99 });
    expect(missing.statusCode).toBe(422);
    expect(problemType(missing.payload)).toMatch(/notification-template-code-missing$/);

    expect((await post('/v1/ops/notification-templates', operator, { kind: '', locale: 'ko', version: 0 })).statusCode).toBe(400);
    expect((await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, null)).statusCode).toBe(400);
    expect((await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, 'not-a-uuid')).statusCode).toBe(400);
  });
});

describe('/v1/ops/notification-templates 내부 검토', () => {
  test('N-T35 ③ cs_lead만 승인·반려하고, 승인은 C1~C10과 해시를 요구하며 반려 사유를 필수로 받는다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const csLead = identity.ops('cs_lead');
    const created = JSON.parse((await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 })).payload) as { templateId: string };
    const url = `/v1/ops/notification-templates/${created.templateId}/internal-review`;

    expect((await post(url, operator, reviewBody())).statusCode).toBe(403);
    expect((await post(url, identity.ops('commander'), reviewBody())).statusCode).toBe(403);
    expect((await post(url, csLead, reviewBody({ checks: ['C1', 'C2'] }))).statusCode).toBe(409);
    expect(problemType((await post(url, csLead, reviewBody({ checks: ['C1', 'C2'] }))).payload)).toMatch(/notification-template-review-required$/);
    expect((await post(url, csLead, reviewBody({ checks: [1] }))).statusCode).toBe(422);
    expect((await post(url, csLead, reviewBody({ decision: 'REJECTED', note: '   ' }))).statusCode).toBe(422);

    const rejected = await post(url, csLead, reviewBody({ decision: 'REJECTED', note: 'C5 법정 고지가 빠졌습니다' }));
    expect(rejected.statusCode).toBe(200);
    expect(JSON.parse(rejected.payload)).toMatchObject({ status: 'DRAFT', reviewedAt: expect.any(String) });
    const detail = JSON.parse((await get(`/v1/ops/notification-templates/${created.templateId}`, operator)).payload) as { events: { event: string; note: string | null }[]; checks: string[] };
    expect(detail.events.map((e) => e.event)).toEqual(['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_REJECTED']);
    expect(detail.events.at(-1)?.note).toBe('C5 법정 고지가 빠졌습니다');
    expect(detail.checks).toEqual([]);

    expect((await post(url, csLead, reviewBody())).statusCode).toBe(200);
    const approved = JSON.parse((await get(`/v1/ops/notification-templates/${created.templateId}`, operator)).payload) as { status: string; checks: string[]; reviewChecklistVersion: string };
    expect(approved).toMatchObject({ status: 'READY', reviewChecklistVersion: 'v1' });
    expect(approved.checks).toEqual(CHECK_ALL);

    expect((await post('/v1/ops/notification-templates/unknown/internal-review', csLead, reviewBody())).statusCode).toBe(400);
    expect((await post(`/v1/ops/notification-templates/${randomUUID()}/internal-review`, csLead, reviewBody())).statusCode).toBe(404);
  });
});

describe('/v1/ops/notification-templates 상태 전이', () => {
  test('N-T36 ④ DRAFT에서는 제출할 수 없고 READY→SUBMITTED→APPROVED→ACTIVE→RETIRED 순서만 받는다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const csLead = identity.ops('cs_lead');
    const commander = identity.ops('commander');
    const created = JSON.parse((await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 })).payload) as { templateId: string };
    const base = `/v1/ops/notification-templates/${created.templateId}`;

    expect((await post(`${base}/submissions`, operator)).statusCode).toBe(409);
    expect(problemType((await post(`${base}/submissions`, operator)).payload)).toMatch(/notification-template-invalid-state$/);
    expect((await post(`${base}/activation`, commander)).statusCode).toBe(409);
    expect((await post(`${base}/retirement`, commander, retireBody())).statusCode).toBe(409);
    expect((await post(`${base}/provider-refresh`, operator)).statusCode).toBe(409);

    expect((await post(`${base}/internal-review`, csLead, reviewBody())).statusCode).toBe(200);
    const submitted = await post(`${base}/submissions`, operator);
    expect(submitted.statusCode).toBe(202);
    expect(JSON.parse(submitted.payload)).toMatchObject({ status: 'SUBMITTED', provider: 'SOLAPI', providerStatus: 'PENDING' });
    expect((await post(`${base}/submissions`, operator)).statusCode).toBe(409);

    const refreshed = await post(`${base}/provider-refresh`, operator);
    expect(refreshed.statusCode).toBe(200);
    expect(JSON.parse(refreshed.payload)).toMatchObject({ status: 'APPROVED', providerStatus: 'APPROVED', providerDecidedAt: expect.any(String) });

    expect((await post(`${base}/activation`, operator)).statusCode).toBe(403);
    expect((await post(`${base}/activation`, commander)).statusCode).toBe(200);
    const active = JSON.parse((await post(`${base}/retirement`, commander, retireBody({ reason: ' ', emergency: true }))).payload);
    expect(active).toMatchObject({ type: expect.stringMatching(/notification-template-reason-required$/) });

    const retired = await post(`${base}/retirement`, commander, retireBody({ emergency: true }));
    expect(retired.statusCode).toBe(200);
    expect(JSON.parse(retired.payload)).toMatchObject({ status: 'RETIRED', retiredAt: expect.any(String) });
    expect((await post(`${base}/provider-refresh`, operator)).statusCode).toBe(409);
    expect((await post(`${base}/retirement`, commander, retireBody())).statusCode).toBe(409);

    const detail = JSON.parse((await get(base, operator)).payload) as { events: { event: string; reasonCode: string | null; note: string | null }[]; active: boolean };
    expect(detail.active).toBe(false);
    expect(detail.events.map((e) => e.event)).toEqual(['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'SUBMITTED', 'PROVIDER_APPROVED', 'ACTIVATED', 'RETIRED']);
    expect(detail.events.at(-1)).toMatchObject({ reasonCode: 'EMERGENCY', note: '새 판으로 바꿈' });
  });

  test('N-T36 ④-b 활성은 제출자와 다른 commander만 하고, 새 판을 활성하면 옛 ACTIVE를 RETIRED로 내린다', async () => {
    await harness();
    const v1 = await readyToActivate(1, 'commander');
    const commanderA = identity.ops('commander');
    expect((await post(`/v1/ops/notification-templates/${v1.id}/activation`, v1.submitter)).statusCode).toBe(403);
    expect(problemType((await post(`/v1/ops/notification-templates/${v1.id}/activation`, v1.submitter)).payload)).toMatch(/notification-template-activation-forbidden$/);
    expect((await post(`/v1/ops/notification-templates/${v1.id}/activation`, commanderA)).statusCode).toBe(200);

    const v2 = await readyToActivate(2, 'operator');
    expect((await post(`/v1/ops/notification-templates/${v2.id}/activation`, commanderA)).statusCode).toBe(200);
    const list = JSON.parse((await get('/v1/ops/notification-templates?kind=BOOKING_CONFIRMED&locale=ko&limit=100', identity.ops('viewer'))).payload) as {
      items: { templateId: string; version: number; status: string; active: boolean; retiredAt: string | null }[];
    };
    expect(list.items.find((x) => x.templateId === v1.id)).toMatchObject({ version: 1, status: 'RETIRED', active: false, retiredAt: expect.any(String) });
    expect(list.items.find((x) => x.templateId === v2.id)).toMatchObject({ version: 2, status: 'ACTIVE', active: true, retiredAt: null });

    const detail = JSON.parse((await get(`/v1/ops/notification-templates/${v2.id}`, identity.ops('viewer'))).payload) as { previousTemplateId: string | null; previousVersion: number | null };
    expect(detail).toMatchObject({ previousTemplateId: v1.id, previousVersion: 1 });
    const old = JSON.parse((await get(`/v1/ops/notification-templates/${v1.id}`, identity.ops('viewer'))).payload) as { events: { event: string }[] };
    expect(old.events.at(-1)?.event).toBe('RETIRED');
    expect(chain.entries.filter((e) => e.recordType === 'NOTIFICATION_TEMPLATE_ACTIVATED')).toHaveLength(2);
  });
});
