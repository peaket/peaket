// 파트너 긴급 공지 HTTP 경계(F-03-5 OPS-410, openapi /v1/ops/partner-notices*).
// 정본: openapi listOpsPartnerNotices·createOpsPartnerNotice, PartnerNoticeCreate(4731~4746행)·PartnerNotice(4747~4762행),
// POL-022·ADR-0062, docs/planning/03 §3 '공지 관리'(operator·commander C, 1인 발송·감사 기록).
// 보내기는 Idempotency-Key를 받고 202로 접수하며, EVENT는 eventId가 필수이고 없는 회차는 422다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryPartnerNoticeStore, type PartnerNoticeEventLookup } from '../src/modules/partner-notices/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-01T03:00:00.000Z');
const identity = new FakeIdentity();
const EVENT_1 = randomUUID();
const EVENT_2 = randomUUID();

const events = {
  known: new Set([EVENT_1, EVENT_2]),
  async find(eventId: string) {
    return this.known.has(eventId) ? { promoterId: 'promoter-1' } : undefined;
  },
} satisfies PartnerNoticeEventLookup & { known: Set<string> };

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryPartnerNoticeStore;
let chain: MemoryAuditChain;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(): Promise<void> {
  const clock = fakeClock({ now: NOW });
  store = new MemoryPartnerNoticeStore();
  chain = new MemoryAuditChain();
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: chain, partnerNotices: { store, events } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

const body = (o: Record<string, unknown> = {}) => ({
  targetKind: 'ALL',
  phase: 'OCCURRED',
  title: '결제사 점검으로 카드 결제가 잠시 지연됩니다',
  body: '무슨 일: 결제사 점검. 지금 상태: 카드 결제 지연. 파트너 할 일: 현장 결제를 안내해 주세요. 다음 안내: 30분 뒤.',
  channels: ['CONSOLE_POPUP', 'EMAIL'],
  ...o,
});
const send = (method: 'GET' | 'POST', url: string, who: Record<string, string>, payload?: unknown, key: string | null = randomUUID()) =>
  svc.http.inject({
    method,
    url,
    headers: { ...who, ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...(key === null ? {} : { 'idempotency-key': key }) },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
const post = (url: string, who: Record<string, string>, payload: unknown, key: string | null = randomUUID()) => send('POST', url, who, payload, key);
const get = (url: string, who: Record<string, string>) => send('GET', url, who);

describe('/v1/ops/partner-notices 파트너 긴급 공지', () => {
  test('PN-01 [ASVS v5.0.0-8.2.3] operator가 전체 파트너 공지를 202로 접수하고, 목록은 최신순·커서·no-store를 지킨다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const a = await post('/v1/ops/partner-notices', operator, body({ phase: 'OCCURRED' }));
    expect(a.statusCode).toBe(202);
    const one = JSON.parse(a.payload) as { noticeId: string; targetKind: string; eventId: string | null; phase: string; title: string; body: string; channels: string[]; sentBy: { adminAccountId: string; displayName: null; role: string }; sentAt: string; recipientCount: number | null };
    expect(one).toMatchObject({
      targetKind: 'ALL',
      eventId: null,
      phase: 'OCCURRED',
      channels: ['CONSOLE_POPUP', 'EMAIL'],
      sentBy: { adminAccountId: operator['x-user-id'], displayName: null, role: 'operator' },
      recipientCount: null,
    });
    expect(typeof one.sentAt).toBe('string');
    expect(one.noticeId).toMatch(/^[0-9a-f-]{36}$/);

    const b = await post('/v1/ops/partner-notices', operator, body({ phase: 'RESOLVED', title: '결제 지연 해소' }));
    expect(b.statusCode).toBe(202);
    const list = await get('/v1/ops/partner-notices?limit=1', operator);
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toContain('no-store');
    const first = JSON.parse(list.payload) as { items: { noticeId: string }[]; nextCursor: string | null };
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();
    const second = JSON.parse((await get(`/v1/ops/partner-notices?limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`, operator)).payload) as { items: { noticeId: string }[]; nextCursor: string | null };
    expect(second.items).toHaveLength(1);
    expect(second.items[0]!.noticeId).not.toBe(first.items[0]!.noticeId);
    expect(second.nextCursor).toBeNull();

    expect((await get('/v1/ops/partner-notices?limit=101', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/partner-notices?limit=0', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/partner-notices', identity.ops('viewer'))).statusCode).toBe(403);
    expect((await get('/v1/ops/partner-notices', identity.ops('cs_agent'))).statusCode).toBe(403);
    expect((await post('/v1/ops/partner-notices', identity.ops('viewer'), body())).statusCode).toBe(403);
    expect((await post('/v1/ops/partner-notices', identity.ops('cs_lead'), body())).statusCode).toBe(403);
    expect(chain.entries.filter((e) => e.recordType === 'PARTNER_NOTICE_SENT')).toHaveLength(2);
  });

  test('PN-02 [ASVS v5.0.0-2.2.3] EVENT는 eventId가 필수이고 없는 회차는 422이며, 회차로 발송 이력을 거른다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const missing = await post('/v1/ops/partner-notices', operator, body({ targetKind: 'EVENT' }));
    expect(missing.statusCode).toBe(422);
    expect((JSON.parse(missing.payload) as { type: string }).type).toBe('https://peaket.example/problems/invalid-command');
    const unknown = await post('/v1/ops/partner-notices', operator, body({ targetKind: 'EVENT', eventId: randomUUID() }));
    expect(unknown.statusCode).toBe(422);
    expect((await post('/v1/ops/partner-notices', operator, body({ targetKind: 'EVENT', eventId: 'event-1' }))).statusCode).toBe(422);
    expect((await get(`/v1/ops/partner-notices?eventId=${encodeURIComponent(randomUUID())}`, operator)).statusCode).toBe(200);
    expect((await get('/v1/ops/partner-notices?eventId=event-1', operator)).statusCode).toBe(400);

    const eventNotice = await post('/v1/ops/partner-notices', operator, body({ targetKind: 'EVENT', eventId: EVENT_1, phase: 'ONGOING' }));
    expect(eventNotice.statusCode).toBe(202);
    expect(JSON.parse(eventNotice.payload)).toMatchObject({ targetKind: 'EVENT', eventId: EVENT_1, phase: 'ONGOING' });
    const all = await post('/v1/ops/partner-notices', operator, body({ targetKind: 'ALL' }));
    expect(all.statusCode).toBe(202);

    const onlyEvent = JSON.parse((await get(`/v1/ops/partner-notices?eventId=${EVENT_1}`, operator)).payload) as { items: { eventId: string | null; targetKind: string }[] };
    expect(onlyEvent.items).toHaveLength(1);
    expect(onlyEvent.items[0]).toMatchObject({ targetKind: 'EVENT', eventId: EVENT_1 });
    expect((JSON.parse((await get('/v1/ops/partner-notices', operator)).payload) as { items: unknown[] }).items).toHaveLength(2);
    // 모르는 회차를 거르면 오류가 아니라 빈 목록이다
    expect((JSON.parse((await get(`/v1/ops/partner-notices?eventId=${EVENT_2}`, operator)).payload) as { items: unknown[] }).items).toHaveLength(0);
  });

  test('PN-03 [ASVS v5.0.0-2.4.1] 보내기는 Idempotency-Key를 요구하고, 같은 키·같은 본문은 다시 나가지 않으며 다른 본문은 422다', async () => {
    await harness();
    const operator = identity.ops('operator');
    expect((await post('/v1/ops/partner-notices', operator, body(), null)).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body(), 'not-a-uuid')).statusCode).toBe(400);

    const key = randomUUID();
    const first = await post('/v1/ops/partner-notices', operator, body(), key);
    expect(first.statusCode).toBe(202);
    const replay = await post('/v1/ops/partner-notices', operator, body(), key);
    expect(replay.statusCode).toBe(202);
    expect(JSON.parse(replay.payload)).toEqual(JSON.parse(first.payload));
    expect(store.notices.size).toBe(1);
    expect(chain.entries.filter((e) => e.recordType === 'PARTNER_NOTICE_SENT')).toHaveLength(1);

    const reused = await post('/v1/ops/partner-notices', operator, body({ phase: 'RESOLVED' }), key);
    expect(reused.statusCode).toBe(422);
    expect((JSON.parse(reused.payload) as { type: string }).type).toBe('https://peaket.example/problems/idempotency-key-reused');
    // 멱등 범위는 부른 계정이다: 다른 운영자가 같은 키를 써도 새 공지다
    const other = identity.ops('operator');
    const another = await post('/v1/ops/partner-notices', other, body(), key);
    expect(another.statusCode).toBe(202);
    expect((JSON.parse(another.payload) as { noticeId: string }).noticeId).not.toBe((JSON.parse(first.payload) as { noticeId: string }).noticeId);
    expect(store.notices.size).toBe(2);
  });

  test('PN-04 [ASVS v5.0.0-2.2.3] 말머리·제목 40자·본문 500자·채널 하나 이상을 검사하고 제어 문자를 지운다', async () => {
    await harness();
    const operator = identity.ops('operator');
    expect((await post('/v1/ops/partner-notices', operator, body({ title: '가'.repeat(40) }))).statusCode).toBe(202);
    expect((await post('/v1/ops/partner-notices', operator, body({ title: '가'.repeat(41) }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ title: '' }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ body: '가'.repeat(500) }))).statusCode).toBe(202);
    expect((await post('/v1/ops/partner-notices', operator, body({ body: '가'.repeat(501) }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ body: '' }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ channels: [] }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ channels: ['EMAIL', 'EMAIL'] }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ channels: ['SMS'] }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ phase: 'CLOSED' }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ targetKind: 'SOME' }))).statusCode).toBe(400);
    expect((await post('/v1/ops/partner-notices', operator, body({ extra: true }))).statusCode).toBe(400);

    expect((await post('/v1/ops/partner-notices', operator, body({ title: '결\u202e제\u0007 지연', body: '본\u202e문\u0007 안내' }))).statusCode).toBe(202);
    const stored = [...store.notices.values()].at(-1)!;
    expect(stored.title).toBe('결제 지연');
    expect(stored.body).toBe('본문 안내');
  });

  test('PN-05 [ASVS v5.0.0-8.2.1] commander도 보낼 수 있고 viewer·CS 역할은 목록·보내기 모두 403이다', async () => {
    await harness();
    const commander = identity.ops('commander');
    expect((await post('/v1/ops/partner-notices', commander, body())).statusCode).toBe(202);
    expect((JSON.parse((await get('/v1/ops/partner-notices', commander)).payload) as { items: { sentBy: { role: string } }[] }).items[0]!.sentBy.role).toBe('commander');
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) {
      expect((await get('/v1/ops/partner-notices', identity.ops(role))).statusCode).toBe(403);
      expect((await post('/v1/ops/partner-notices', identity.ops(role), body())).statusCode).toBe(403);
    }
  });
});
