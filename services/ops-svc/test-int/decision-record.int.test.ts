// Docker 통합: 실제 PostgreSQL 18에서 결정 기록 마이그레이션·판·커서·감사(F-04-21-close, OPS-250-C ⑪).
// 정본: docs/data.md decision_record(+version), docs/features/analytics.md §10.3(작성·고치기는 감사 체인에 같은 트랜잭션), docs/api/guidelines.md §12(If-Match),
// docs/security/asvs/analytics.md v5.0.0-16.2.1. 계획: docs/review/plans/F-04-21-close.md §3.2·§3.5·§4.3.
// 필요한 것: Docker 엔진, postgres:18-alpine. 실행: pnpm exec turbo run build --filter=@peaket/ops-svc^... 뒤
//   pnpm --filter @peaket/ops-svc test:integration test-int/decision-record.int.test.ts
// 가짜는 관리자 인가·리포트 저장소(계기 판을 넣는 짝 가짜)·시계뿐이다. Drizzle 저장소·감사 체인·멱등 기록은 진짜 PostgreSQL이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { MemoryReportSource } from '../src/modules/reports/index.js';
import { decisionInput, EVENT_A, EVENT_B, MINUTE, SECRET_DECISION, SECRET_SUMMARY, SwitchableReportStore, T0, triggerReport } from '../test/decision-support.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let container: PostgresContainer | undefined;
let db: Database | undefined;
let admin: pg.Client | undefined;
let svc: Awaited<ReturnType<typeof createService>> | undefined;
const identity = new FakeIdentity();
const clock = fakeClock({ now: T0 });
const reports = new SwitchableReportStore();
let commander: Record<string, string>;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-decision-it' });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await reports.inner.put(triggerReport(EVENT_A, 'R1'));
  await reports.inner.put(triggerReport(EVENT_B, 'R1'));
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ database: db, background: false, reports: { source: new MemoryReportSource(), store: reports } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  commander = identity.ops('commander');
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const parse = (raw: string): any => JSON.parse(raw);
const create = async (o: Record<string, unknown> = {}) => {
  const r = await svc!.http.inject({
    method: 'POST',
    url: '/v1/ops/decisions',
    headers: { ...commander, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    payload: JSON.stringify(decisionInput(o)),
  });
  expect(r.statusCode, r.payload).toBe(201);
  return String(parse(r.payload).decisionId);
};
const patch = (id: string, body: Record<string, unknown>, ifMatch: string) =>
  svc!.http.inject({ method: 'PATCH', url: `/v1/ops/decisions/${id}`, headers: { ...commander, 'content-type': 'application/json', 'if-match': ifMatch }, payload: JSON.stringify(body) });
const count = async (q: string, p: unknown[] = []) => Number((await admin!.query(q, p)).rows[0].n);

describe('OPS-250-C ⑪ 실제 PostgreSQL 결정 기록', () => {
  test('OPS-250-C ⑪ 마이그레이션이 decision_record(+version)·멱등 작업 CREATE_OPS_DECISION·ops_app 권한을 만든다', async () => {
    const cols = (await admin!.query("select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'decision_record'")).rows as {
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }[];
    const byName = new Map(cols.map((c) => [c.column_name, c]));
    for (const c of ['id', 'event_id', 'trigger_rule', 'trigger_stage', 'kind', 'summary', 'decision', 'evidence_strength', 'expected_effect', 'revert_condition', 'ref', 'partner_response', 'status', 'check_result', 'decided_by', 'decided_at', 'version'])
      expect(byName.has(c), c).toBe(true);
    expect(byName.get('version')).toMatchObject({ data_type: 'integer', is_nullable: 'NO' });
    expect(byName.get('version')!.column_default).toBe('1');
    expect(byName.get('expected_effect')!.data_type).toBe('jsonb');

    const check = (await admin!.query("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'idempotency_record_operation_check'")).rows[0].def as string;
    expect(check).toContain("'CREATE_OPS_DECISION'");

    const priv = async (p: string) => (await admin!.query('select has_table_privilege($1, $2, $3) as ok', ['ops_app', 'decision_record', p])).rows[0].ok as boolean;
    expect(await priv('SELECT')).toBe(true);
    expect(await priv('INSERT')).toBe(true);
    expect(await priv('UPDATE')).toBe(true);
    expect(await priv('DELETE')).toBe(false);
    expect(await priv('TRUNCATE')).toBe(false);

    // 상태·단계·글 상한 CHECK(데이터 층이 응용을 우회한 값도 막는다)
    const insert = (o: Record<string, string>) =>
      admin!.query(
        `insert into decision_record (id, event_id, trigger_rule, trigger_stage, kind, summary, decision, evidence_strength, expected_effect, status, decided_by, decided_at)
         values ($1, $2, 'r', $3, $4, $5, 'd', 'WEAK', '{}'::jsonb, $6, $7, now())`,
        [randomUUID(), EVENT_A, o.stage ?? 'R1', o.kind ?? 'PRODUCT', o.summary ?? 's', o.status ?? 'AWAITING_CHECK', randomUUID()],
      );
    await expect(insert({ stage: 'FROZEN' })).rejects.toThrow(/check constraint/i);
    await expect(insert({ status: 'DONE' })).rejects.toThrow(/check constraint/i);
    await expect(insert({ kind: 'OTHER' })).rejects.toThrow(/check constraint/i);
    await expect(insert({ summary: 'x'.repeat(4001) })).rejects.toThrow(/check constraint/i);
    await expect(insert({ summary: 'x'.repeat(4000) })).resolves.toBeDefined();
  });

  test('OPS-250-C ⑪ 같은 판으로 동시에 고치면 하나만 200이고 다른 하나는 412다', async () => {
    const id = await create();
    const [a, b] = await Promise.all([patch(id, { checkResult: 'MET' }, '"1"'), patch(id, { partnerResponse: 'DECLINED' }, '"1"')]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 412]);
    const row = (await admin!.query('select version, status from decision_record where id = $1', [id])).rows[0] as { version: number; status: string };
    expect(row.version).toBe(2);
    const winner = a.statusCode === 200 ? a : b;
    expect(winner.headers.etag).toBe('"2"');
  });

  test('OPS-250-C ⑪ 커서는 세 쪽으로 같은 시각·ID 내림차순을 지키고, 작성·고치기마다 감사 한 줄이며 원문이 없다', async () => {
    await admin!.query('delete from decision_record');
    const ids: { id: string; at: number }[] = [];
    for (let i = 0; i < 7; i += 1) {
      if (i !== 3) clock.advance(MINUTE); // 3번째와 4번째는 같은 decidedAt
      ids.push({ id: await create({ eventId: i % 2 ? EVENT_B : EVENT_A }), at: clock.now() });
    }
    const expected = [...ids].sort((x, y) => y.at - x.at || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0)).map((x) => x.id);
    const pages: string[][] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 4; i += 1) {
      const r = await svc!.http.inject({ method: 'GET', url: `/v1/ops/decisions?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, headers: identity.ops('viewer') });
      expect(r.statusCode, r.payload).toBe(200);
      const body = parse(r.payload);
      pages.push(body.items.map((d: { decisionId: string }) => d.decisionId));
      cursor = body.nextCursor;
      if (cursor === null) break;
    }
    expect(pages.map((p) => p.length)).toEqual([3, 3, 1]);
    expect(pages.flat()).toEqual(expected);

    const one = ids[0]!.id;
    expect((await patch(one, { partnerResponse: 'ACCEPTED' }, '"1"')).statusCode).toBe(200);
    expect((await patch(one, { checkResult: 'NOT_MET' }, '"1"')).statusCode).toBe(412);
    expect((await patch(one, { checkResult: 'NOT_MET' }, '"2"')).statusCode).toBe(200);
    expect((await patch(one, { status: 'WITHDRAWN' }, '"3"')).statusCode).toBe(409);
    expect(await count('select count(*) as n from audit_chain where record_id = $1', [one])).toBe(3);
    const payloads = (await admin!.query('select record_json::text as j from audit_chain where record_id = $1', [one])).rows.map((r: { j: string }) => r.j).join('\n');
    expect(payloads).not.toContain(SECRET_SUMMARY);
    expect(payloads).not.toContain(SECRET_DECISION);
    // 일곱 건 모두 작성 감사가 있다
    for (const { id } of ids) expect(await count('select count(*) as n from audit_chain where record_id = $1', [id]), id).toBeGreaterThanOrEqual(1);
  });
});
