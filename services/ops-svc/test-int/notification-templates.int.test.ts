// SCR-073 알림 템플릿의 운영 저장소 통합 시험(실제 PostgreSQL 18, ADR-0391).
// ops 0048이 표·부분 유일 인덱스·멱등 작업 이름을 만들고, Drizzle 저장소가 판·사건·멱등 기록을 실제 트랜잭션에 남기는지 본다.
import 'reflect-metadata';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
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
