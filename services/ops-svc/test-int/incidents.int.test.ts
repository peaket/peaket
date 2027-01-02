// Docker 통합: 실제 PostgreSQL 18에서 인시던트 선언과 운영 기록 내보내기, 실제 ClickHouse 브론즈 적재(C-T34, A-T28 ⑥·⑧, ADR-0703·0704).
// 정본: docs/data.md ops_incident, docs/features/control-tower.md §7, docs/features/analytics.md §3.2(brz_ops_command·brz_ops_case).
// 저장소는 ops_app 역할로 붙는다(칸 단위 권한을 함께 본다). 가짜는 없다. Docker가 없으면 건너뛰지 않고 실패한다.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { clickHouseHttp } from '../../close-runner/src/clickhouse.js';
import { loadIntakeDir } from '../../close-runner/src/intake.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleIncidentCommands, DrizzleIncidentStore, Incidents, RecordedAlerts } from '../src/modules/incidents/index.js';
import { DrizzleAlertRecordStore, DrizzleOpsAlertStore } from '../src/modules/alerts/index.js';
import { DrizzleCsCaseStore, ReceiveCaseRequested } from '../src/modules/cases/index.js';
import { DrizzleDecisionStore } from '../src/modules/decisions/index.js';
import { DrizzleOpsRecordSource, exportOpsRecords, FileOpsRecordIntake } from '../src/modules/ops-records/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { createBronze } from './silver-models.js';

const NOW = Date.now();
const MINUTE = 60_000;
const APP_PASSWORD = 'ops-app-it';
const INTAKE_PASSWORD = 'ai-Pa55word';
const [EVENT, OTHER, COMMANDER] = [randomUUID(), randomUUID(), randomUUID()];
const FREE_TEXT = '김관리 010-1234-5678';

let postgres: PostgresContainer;
let ch: ClickHouseContainer;
let database: Database;
let admin: pg.Client;
let folder: string;
let incidents: Incidents;
let store: DrizzleIncidentStore;

const at = (minutesAgo: number) => new Date(NOW - minutesAgo * MINUTE);

async function command(type: string, eventId: string | null, minutesAgo: number, o: { state?: string; role?: string; params?: object; events?: string[] } = {}): Promise<string> {
  const id = randomUUID();
  await admin.query('INSERT INTO ops_command (id, type, state, reason, params, requested_by, requested_role, event_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)', [id, type, o.state ?? 'ACKED', FREE_TEXT, o.params ?? {}, COMMANDER, o.role ?? 'commander', eventId, at(minutesAgo)]);
  for (const [i, name] of (o.events ?? ['CREATED', 'ACKED']).entries()) {
    await admin.query('INSERT INTO command_event (command_id, seq, type, actor_ref, actor_role, reason, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, i + 1, name, COMMANDER, i === 0 ? 'commander' : 'system', FREE_TEXT, at(minutesAgo - i)]);
  }
  return id;
}

async function appeal(eventId: string, status: string, result: string | null): Promise<void> {
  const caseId = randomUUID();
  await admin.query("INSERT INTO cs_case (id, kind, target_ref, status, category, created_at, updated_at, resolved_at) VALUES ($1, 'VERIFICATION_APPEAL', $2, $3, 'REASON_CATEGORY_DEVICE_HISTORY', $4, $4, $5)", [caseId, randomUUID(), status, at(30), result ? at(5) : null]);
  await admin.query("INSERT INTO verification_case (id, case_id, event_id, appeal_text, status, appeal_result, decided_at, created_at, updated_at) VALUES ($1, $2, $3, $4, 'PASSED', $5, $6, $7, $7)", [randomUUID(), caseId, eventId, FREE_TEXT, result, result ? at(5) : null, at(30)]);
}

beforeAll(async () => {
  [postgres, ch] = await Promise.all([startPostgres(), startClickHouse()]);
  await Promise.all([migrateOps(postgres.url), createBronze(ch, { PEAKET_ANALYTICS_AN_INTAKE_PASSWORD: INTAKE_PASSWORD })]);
  admin = new pg.Client({ connectionString: postgres.url });
  await admin.connect();
  await admin.query(`CREATE USER ops_it LOGIN PASSWORD '${APP_PASSWORD}' IN ROLE ops_app`);
  database = createDatabase({ url: postgres.urlFor('ops_it', APP_PASSWORD), applicationName: 'incidents-it', max: 4 });
  const clock = fakeClock({ now: NOW });
  store = new DrizzleIncidentStore(database, clock);
  incidents = new Incidents({ store, commands: new DrizzleIncidentCommands(database), alerts: new RecordedAlerts(new DrizzleAlertRecordStore(database), new DrizzleOpsAlertStore(database)), clock });
  folder = mkdtempSync(join(tmpdir(), 'agent-a067-ops-records-'));
}, 240_000);

afterAll(async () => {
  await database?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  postgres?.stop();
  ch?.stop();
  if (folder) rmSync(folder, { recursive: true, force: true });
});

const declare = (input: Partial<Parameters<Incidents['declare']>[0]>, key: string = randomUUID()) =>
  incidents.declare({ summary: '결제가 멈춤', isReportedFromOutside: false, ...input }, COMMANDER, { accountRef: COMMANDER, operation: 'CREATE_OPS_INCIDENT', key, requestHash: Buffer.from(JSON.stringify(input)) });

describe('C-T34 실제 PostgreSQL 인시던트', () => {
  let kill: string;

  test('C-T34 ⑦ 실행한 명령 2·3·6만 선언할 일이고, 일상 조작·승인 대기·시스템 조치·결제 다시 열기는 아니다', async () => {
    kill = await command('KILL_SWITCH', EVENT, 20);
    const pauseAll = await command('ADMISSION_PAUSE', null, 25, { state: 'AUTO_EXPIRED' });
    await command('ADMISSION_TARGET', EVENT, 21);
    await command('DEGRADED_MODE', EVENT, 22, { state: 'PENDING_APPROVAL' });
    await command('DEGRADED_MODE', EVENT, 23, { role: 'system' });
    await command('DEGRADED_MODE', EVENT, 24, { params: { mode: 'PAYMENT_ENTRY_RELEASE' } });
    await command('KILL_SWITCH', OTHER, 19);
    expect((await incidents.list(EVENT)).map((i) => [i.status, i.commandId])).toEqual([['TODO', kill], ['TODO', pauseAll]]);
  });

  test('C-T34 ⑧ 두 사람이 함께 선언하면 하나만 남고, 같은 요청을 다시 보내면 처음 것이 온다. 첫 경보 시각과 감사 기록이 남는다', async () => {
    await admin.query("INSERT INTO ops_alert_record (id, alert_id, status, severity, kind, event_id, title, starts_at, ends_at, received_at) VALUES ($1, 'a1', 'RESOLVED', 'SEV2', 'cause', NULL, '결제사가 느림', $2, $3, $2)", [randomUUID(), at(40), at(15)]);
    const key = randomUUID();
    const results = await Promise.allSettled([declare({ commandId: kill }, key), declare({ commandId: kill })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [declared] = await store.list({ sinceMs: 0, eventId: EVENT });
    expect(declared).toMatchObject({ commandId: kill, commandType: 'KILL_SWITCH', detectionPath: 'ALERT', firstAlertAtMs: at(40).getTime() });
    if (results[0]!.status === 'fulfilled') expect((await declare({ commandId: kill }, key)).incidentId).toBe(declared!.incidentId);
    expect((await admin.query("SELECT count(*)::int AS n FROM audit_chain WHERE record_type = 'OPS_INCIDENT_DECLARED'")).rows[0].n).toBe(1);

    const draft = await incidents.draft(declared!.incidentId);
    expect(draft).toContain('경보 SEV2 · 결제사가 느림');
    expect(draft).toContain('명령 · 판매 일시정지 · 적용됨');
    expect(draft).not.toContain(FREE_TEXT);
  });

  test('C-T34 ⑦-2 회차를 여럿 고른 판매 일시정지는 고른 회차마다 할 일과 시간순 기록과 내보낼 기록에 든다(ADR-0703 결정 8, ADR-0704 결정 1)', async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const both = await command('KILL_SWITCH', first, 10, { params: { scope: 'EVENT', eventIds: [first, second.toUpperCase()] } });
    for (const eventId of [first, second]) {
      expect((await incidents.list(eventId)).filter((i) => i.commandId === both), eventId).toMatchObject([{ status: 'TODO', eventId }]);
      const lines = await incidents.between({ eventId, fromMs: at(11).getTime(), toMs: NOW, limit: 50 });
      expect(lines.filter((l) => l.commandId === both).map((l) => l.stage), eventId).toEqual(['CREATED', 'ACKED']);
    }
    const source = new DrizzleOpsRecordSource(database);
    expect(await source.changedEvents(at(11).getTime())).toEqual(expect.arrayContaining([first, second]));
    expect((await source.commands(second)).map((r) => [r.command_id, r.event_id, r.type])).toEqual([[both, second, 'CREATED'], [both, second, 'ACKED']]);
    await admin.query('DELETE FROM command_event WHERE command_id = $1', [both]);
    await admin.query('DELETE FROM ops_command WHERE id = $1', [both]);
  });

  test('C-T34 ⑨ 경보를 보낸 때만 고칠 수 있고 선언을 고치거나 지울 권한은 없다 [ASVS v5.0.0-13.2.2]', async () => {
    const [waiting] = await store.unsent(10);
    await store.markSent(waiting!.incidentId, NOW);
    expect(await store.unsent(10)).toEqual([]);
    const app = new pg.Client({ connectionString: postgres.urlFor('ops_it', APP_PASSWORD) });
    await app.connect();
    try {
      await expect(app.query("UPDATE ops_incident SET summary = 'x'")).rejects.toMatchObject({ code: '42501' });
      await expect(app.query('DELETE FROM ops_incident')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await app.end();
    }
  });

  test('C-T34 ⑧-2 서비스가 직접 연 경보가 먼저 울렸어도 탐지 경로는 경보이고 초안에 실린다. 다른 회차의 경보는 세지 않는다(ADR-0704 결정 4)', async () => {
    const eventId = randomUUID();
    // 앞 시험이 넣은, 회차에 매이지 않은 경보가 먼저 잡히지 않게 한다
    await admin.query('DELETE FROM ops_alert_record');
    const alerts = new DrizzleOpsAlertStore(database);
    const open = (eventKey: string, minutesAgo: number, reason: string) => alerts.open({ alertId: randomUUID(), eventKey, kind: `it_${reason}`, severity: 'SEV2', source: 'purchase-svc', reason, detail: {}, nowMs: at(minutesAgo).getTime() });
    await open(randomUUID(), 14, '다른 회차 경보');
    await open(`${eventId}:gate-1`, 12, '환불이 자동으로 멈춤');
    const declared = await declare({ eventId, noticedAtMs: at(5).getTime() });
    expect(declared).toMatchObject({ detectionPath: 'ALERT', firstAlertAt: at(12).toISOString() });
    const draft = await incidents.draft(declared.incidentId!);
    expect(draft).toContain('경보 SEV2 · 환불이 자동으로 멈춤');
    expect(draft).not.toContain('다른 회차 경보');
  });
});

describe('ADR-0703 운영 기록 내보내기', () => {
  test('A-T28 ⑧ 명령과 이의가 파일을 거쳐 브론즈에 실리고, 사유 글과 계정은 없으며, 바뀌지 않으면 다시 싣지 않는다 [ASVS v5.0.0-14.2.4]', async () => {
    await appeal(EVENT, 'RESOLVED', 'ACCEPTED');
    await appeal(EVENT, 'OPEN', null);
    // 문의와 결제 뒤 미발권(ADR-0726). 회차 없이 먼저 열린 건은 같은 대상의 다음 요청이 회차를 채우고, 끝까지 모르는 건은 실리지 않는다
    const receive = new ReceiveCaseRequested(new DrizzleCsCaseStore(database));
    const request = (kind: 'INQUIRY' | 'TICKET_NOT_ISSUED', sourceId: string, eventId?: string) => receive.handle({ eventKey: randomUUID(), kind, sourceId, category: 'ENTRY', createdAt: at(3).toISOString(), ...(eventId ? { eventId } : {}) }, NOW);
    const [inquiryId, orderId] = [randomUUID(), randomUUID()];
    await request('INQUIRY', inquiryId, EVENT);
    await request('TICKET_NOT_ISSUED', orderId);
    expect((await request('TICKET_NOT_ISSUED', orderId, EVENT)).result).toBe('existing');
    await request('INQUIRY', randomUUID());
    const run = () => exportOpsRecords({ source: new DrizzleOpsRecordSource(database), intake: new FileOpsRecordIntake(folder), nowMs: NOW, onError: (_id, e) => { throw e; } });
    expect(await run()).toEqual({ events: 2, failed: 0 });
    await run();
    const files = ['ops-command', 'ops-case'].flatMap((sub) => readdirSync(join(folder, sub)).map((name) => join(folder, sub, name)));
    expect(files).toHaveLength(3);
    for (const f of files) for (const secret of [FREE_TEXT, COMMANDER, inquiryId, orderId]) expect(readFileSync(f, 'utf8')).not.toContain(secret);

    const intake = clickHouseHttp({ url: ch.url, user: 'an_intake', password: INTAKE_PASSWORD });
    expect((await loadIntakeDir(intake, folder)).map((o) => o.result)).toEqual(['LOADED', 'LOADED', 'LOADED']);
    expect((await loadIntakeDir(intake, folder)).map((o) => o.result)).toEqual(['SKIPPED', 'SKIPPED', 'SKIPPED']);
    const rows = async (sql: string) => JSON.parse(await ch.exec(`${sql} SETTINGS output_format_json_quote_64bit_integers = 0 FORMAT JSON`)).data;
    expect(await rows(`SELECT uniqExact(command_id) AS commands, countIf(command_kind = 'KILL_SWITCH' AND type = 'ACKED') AS acked FROM bronze.brz_ops_command WHERE event_id = '${EVENT}'`)).toEqual([{ commands: 5, acked: 1 }]);
    expect(await rows(`SELECT kind, status, outcome, isNull(closed_at) AS is_open FROM bronze.brz_ops_case WHERE event_id = '${EVENT}' ORDER BY kind, status`)).toEqual([
      { kind: 'INQUIRY', status: 'OPEN', outcome: '', is_open: 1 },
      { kind: 'TICKET_NOT_ISSUED', status: 'OPEN', outcome: '', is_open: 1 },
      { kind: 'VERIFICATION_APPEAL', status: 'OPEN', outcome: '', is_open: 1 },
      { kind: 'VERIFICATION_APPEAL', status: 'RESOLVED', outcome: 'ACCEPTED', is_open: 0 },
    ]);
  });
});

describe('ADR-0705 파트너 권고의 칸', () => {
  test('A-T29 ⑤ 파트너에게 보일 글과 답한 때가 결정 기록에 남고, 다른 종류의 결정에는 글을 붙이지 못한다', async () => {
    const decisions = new DrizzleDecisionStore(database, fakeClock({ now: NOW }));
    const record = {
      decisionId: randomUUID(), eventId: EVENT, triggerRule: 'hold_conflict_rate', triggerStage: 'R1', kind: 'PARTNER_RECOMMENDATION', summary: 's', decision: 'd', evidenceStrength: 'STRONG', expectedEffect: { metric: 'm', target: '>=0.9' },
      partnerNote: '자동 배정을 권합니다', status: 'AWAITING_CHECK', decidedBy: COMMANDER, decidedAtMs: NOW, version: 1,
    } as const;
    const idem = () => ({ accountRef: COMMANDER, operation: 'CREATE_OPS_DECISION', key: randomUUID(), requestHash: Buffer.from('x') });
    const audit = { recordType: 'DECISION_RECORD_CREATED', payload: {}, nowMs: NOW };
    await decisions.create(record, idem(), audit);
    await decisions.create({ ...record, decisionId: randomUUID(), partnerNote: undefined } as never, idem(), audit);
    expect((await decisions.partnerVisible(EVENT)).map((d) => d.decisionId)).toEqual([record.decisionId]);
    const answered = await decisions.update({ ...record, partnerResponse: 'DECLINED', partnerRespondedAtMs: NOW, version: 2 }, 1, audit);
    expect(answered).toMatchObject({ partnerResponse: 'DECLINED', partnerRespondedAtMs: NOW, partnerNote: record.partnerNote });
    await expect(decisions.create({ ...record, decisionId: randomUUID(), kind: 'PRODUCT' }, idem(), audit)).rejects.toThrow();
  });
});
