// SCR-073 알림 템플릿의 운영 저장소 통합 시험(실제 PostgreSQL 18, ADR-0391).
// ops 0048이 표·부분 유일 인덱스·멱등 작업 이름을 만들고, Drizzle 저장소가 판·사건·멱등 기록을 실제 트랜잭션에 남기는지 본다.
import 'reflect-metadata';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleNotificationTemplateStore, MemoryNotificationTemplateStore, type NotificationTemplateRecord } from '../src/modules/notice-templates/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const identity = new FakeIdentity();
const CHECK_ALL = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'];

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-notification-templates-it', max: 4 });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  svc = await createService({
    name: 'ops-svc-notification-templates-it',
    module: AppModule.register({ database: db, nowMs: NOW, background: false }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const post = (url: string, who: Record<string, string>, body?: unknown, key: string | null = randomUUID()) =>
  svc.http.inject({
    method: 'POST',
    url,
    headers: { ...who, ...(key === null ? {} : { 'idempotency-key': key }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const typeOf = (payload: string) => (JSON.parse(payload) as { type?: string }).type ?? '';

describe('SCR-073 운영 저장소', () => {
  test('N-T35 ⑧ 0048 표·멱등 기록·사건이 실제 PostgreSQL 트랜잭션에 남는다', async () => {
    const operator = identity.ops('operator');
    const csLead = identity.ops('cs_lead');
    const commander = identity.ops('commander');
    const key = randomUUID();
    const created = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, key);
    expect(created.statusCode).toBe(201);
    const view = JSON.parse(created.payload) as { templateId: string; status: string; contentSha256: string };
    expect(view).toMatchObject({ status: 'DRAFT' });
    expect(view.contentSha256).toMatch(/^[a-f0-9]{64}$/);

    const replay = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, key);
    expect(replay.statusCode).toBe(201);
    expect(JSON.parse(replay.payload)).toEqual(view);

    const duplicate = await post('/v1/ops/notification-templates', operator, { kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 });
    expect(duplicate.statusCode).toBe(409);
    expect(typeOf(duplicate.payload)).toMatch(/notification-template-version-exists$/);

    const list = JSON.parse((await get('/v1/ops/notification-templates?status=DRAFT&limit=10', operator)).payload) as { items: { templateId: string }[] };
    expect(list.items.map((x) => x.templateId)).toEqual([view.templateId]);

    const idem = await admin.query("select operation, result_ref from idempotency_record where operation = 'CREATE_OPS_NOTIFICATION_TEMPLATE'");
    expect(idem.rows).toHaveLength(1);
    expect(idem.rows[0].result_ref).toContain(view.templateId);

    const reviewed = await post(`/v1/ops/notification-templates/${view.templateId}/internal-review`, csLead, {
      decision: 'APPROVED',
      checklistVersion: 'v1',
      checks: CHECK_ALL,
    });
    expect(reviewed.statusCode).toBe(200);
    expect(JSON.parse(reviewed.payload)).toMatchObject({ status: 'READY', reviewChecklistVersion: 'v1' });

    const detail = JSON.parse((await get(`/v1/ops/notification-templates/${view.templateId}`, operator)).payload) as { checks: string[]; events: { event: string }[] };
    expect(detail.checks).toEqual(CHECK_ALL);
    expect(detail.events.map((e) => e.event)).toEqual(['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED']);

    // 운영 조립의 제공자 어댑터는 아직 없다. 계약대로 503이고 장부는 READY 그대로다
    const submit = await post(`/v1/ops/notification-templates/${view.templateId}/submissions`, operator);
    expect(submit.statusCode).toBe(503);
    expect(typeOf(submit.payload)).toMatch(/notify-sender-unavailable$/);
    const stored = await admin.query('select status, provider from notification_template where id = $1', [view.templateId]);
    expect(stored.rows[0]).toMatchObject({ status: 'READY', provider: null });
    expect((await post(`/v1/ops/notification-templates/${view.templateId}/activation`, commander)).statusCode).toBe(409);

    const events = await admin.query('select event from notification_template_event where template_id = $1 order by seq', [view.templateId]);
    expect(events.rows.map((r: { event: string }) => r.event)).toEqual(['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED']);

    const seq = await admin.query("select pg_get_serial_sequence('notification_template_event', 'seq') as name");
    expect(seq.rows[0].name).toBe('public.notification_template_event_seq_seq');
    const sequenceGrant = await admin.query("select has_sequence_privilege('ops_app', 'notification_template_event_seq_seq', 'USAGE') as ok");
    expect(sequenceGrant.rows[0].ok).toBe(true);
  });
});

describe('SCR-073 발송기가 읽는 알림톡 템플릿(ADR-0660)', () => {
  const HOUR = 3_600_000;
  const recordOf = (over: Partial<NotificationTemplateRecord> & Pick<NotificationTemplateRecord, 'kind' | 'version'>): NotificationTemplateRecord => ({
    id: randomUUID(),
    locale: 'ko',
    status: 'ACTIVE',
    templateCode: `PEAKET_${over.kind}_KO_V${over.version}`,
    channelId: 'channel-it',
    categoryCode: null,
    messageType: 'BA',
    emphasizeType: 'NONE',
    buttons: [],
    securityFlag: false,
    contentSha256: 'a'.repeat(64),
    gitSha: 'it',
    bodySnapshot: '본문',
    fallbackBodySnapshot: '대체 본문',
    provider: 'SOLAPI',
    providerTemplateId: `KA-${over.kind}-${over.version}`,
    providerStatus: 'APPROVED',
    rejectReasonCode: null,
    reviewChecklistVersion: 'v1',
    reviewedBy: null,
    submittedBy: null,
    activatedBy: null,
    createdAtMs: NOW - 72 * HOUR,
    reviewedAtMs: null,
    submittedAtMs: null,
    providerDecidedAtMs: null,
    activatedAtMs: NOW - 48 * HOUR,
    retiredAtMs: null,
    ...over,
  });

  test('N-T36 ㉖ 사용 중·24시간 안팎·긴급 중지·제공자 정지·번호 없음의 답이 실제 DB와 메모리 저장소에서 같다', async () => {
    const retired = (kind: string, retiredAtMs: number) => recordOf({ kind, version: 1, status: 'RETIRED', retiredAtMs });
    const cutoff = NOW - 24 * HOUR;
    const cases: { record: NotificationTemplateRecord; reasonCode?: string; isSendable: boolean; isManaged: boolean }[] = [
      { record: recordOf({ kind: 'IT_ACTIVE', version: 2 }), isSendable: true, isManaged: true },
      { record: retired('IT_RECENT', cutoff + 1), reasonCode: 'REPLACED', isSendable: true, isManaged: true },
      { record: retired('IT_OLD', cutoff), reasonCode: 'REPLACED', isSendable: false, isManaged: true },
      { record: retired('IT_EMERGENCY', NOW - HOUR), reasonCode: 'EMERGENCY', isSendable: false, isManaged: true },
      { record: recordOf({ kind: 'IT_SUSPENDED', version: 1, status: 'SUSPENDED', providerStatus: 'SUSPENDED' }), isSendable: false, isManaged: true },
      { record: recordOf({ kind: 'IT_NO_ID', version: 1, providerTemplateId: null }), isSendable: false, isManaged: true },
      { record: recordOf({ kind: 'IT_NEVER_ACTIVE', version: 1, status: 'APPROVED', activatedAtMs: null }), isSendable: false, isManaged: false },
    ];
    const stores = { postgres: new DrizzleNotificationTemplateStore(db), memory: new MemoryNotificationTemplateStore() };
    const eventOf = (event: 'REGISTERED' | 'RETIRED', reasonCode: string | null) => ({ eventId: randomUUID(), event, actorId: null, reasonCode, note: null, contentSha256: null, createdAtMs: NOW });
    for (const store of Object.values(stores)) {
      for (const { record, reasonCode } of cases) {
        await store.insert(record, eventOf('REGISTERED', null));
        if (reasonCode !== undefined) expect(await store.save(record, record.status, [eventOf('RETIRED', reasonCode)])).toBe(true);
      }
    }
    for (const [name, store] of Object.entries(stores)) {
      const { templates, managed } = await store.sendable(cutoff);
      const mine = templates.filter((t) => t.kind.startsWith('IT_')).sort((a, b) => a.kind.localeCompare(b.kind));
      expect(mine, name).toEqual(cases.filter((c) => c.isSendable).map((c) => c.record).sort((a, b) => a.kind.localeCompare(b.kind)));
      expect(managed.map((m) => `${m.kind}|${m.locale}`).filter((m) => m.startsWith('IT_')).sort(), name).toEqual(cases.filter((c) => c.isManaged).map((c) => `${c.record.kind}|ko`).sort());
    }
  });

  test('N-T35 ⑩ 마이그레이션 0135는 이미 있는 회차 취소 템플릿의 종류와 코드를 함께 바꾸고 다른 종류는 그대로 둔다', async () => {
    const store = new DrizzleNotificationTemplateStore(db);
    const event = () => ({ eventId: randomUUID(), event: 'REGISTERED' as const, actorId: null, reasonCode: null, note: null, contentSha256: null, createdAtMs: NOW });
    const old = [
      recordOf({ kind: 'EVENT_CANCELLED', version: 1, status: 'RETIRED', retiredAtMs: NOW - HOUR }),
      recordOf({ kind: 'EVENT_CANCELLED', version: 2 }),
      recordOf({ kind: 'EVENT_CANCELLED', version: 1, locale: 'en', templateCode: 'PEAKET_EVENT_CANCELLED_EN_V1', providerTemplateId: 'KA-EVENT_CANCELLED-EN' }),
    ];
    const other = recordOf({ kind: 'IT_OTHER', version: 1 });
    for (const r of [...old, other]) await store.insert(r, event());
    // 0135가 오르던 때처럼 옛 이름의 행이 있는 DB에 그 파일의 문장을 그대로 돌린다
    await admin.query(readFileSync(new URL('../migrations/0135_notification_template_event_cancellation_kind.sql', import.meta.url), 'utf8'));
    const after = await Promise.all(old.map(async ({ id }) => store.findById(id)));
    expect(after).toEqual(
      old.map((r) => ({ ...r, kind: 'EVENT_CANCELLATION_CONFIRMED', templateCode: `PEAKET_EVENT_CANCELLATION_CONFIRMED_${r.locale.toUpperCase()}_V${r.version}` })),
    );
    expect(await store.findById(other.id)).toEqual(other);
    expect((await store.activeOf('EVENT_CANCELLATION_CONFIRMED', 'ko'))?.id).toBe(old[1]!.id);
  });
});
