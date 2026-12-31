// Docker 통합: 실제 ClickHouse의 권한·행 정책·분석 결과와 실제 PostgreSQL의 저장소로 질문을 끝까지 돌린다
// (docs/features/analytics.md §8.6, A-T30 ①②③⑧⑨⑩⑭, A-T31, A-T33 ⑥, ADR-0669·0714·0715).
// AI만 흉내다(RehearsalAi와 정해 둔 답). Docker가 없으면 건너뛰지 않고 실패한다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { ClickHouseReader } from '../src/modules/analysis-assistant/adapters/clickhouse-reader.js';
import { analysisRetentionTask, assistantServices, ChainAuditLog, DrizzlePinStore, DrizzleQuestionStore, DrizzleSettingsStore, RehearsalAi } from '../src/modules/analysis-assistant/index.js';
import { SqlRunner } from '../src/modules/analysis-assistant/application/run-sql.js';
import { AssistantStoreError, type AiClient, type EventDirectory, type EventFacts } from '../src/modules/analysis-assistant/domain/ports.js';
import type { Question } from '../src/modules/analysis-assistant/domain/question.js';
import { dollars } from '../src/modules/analysis-assistant/domain/spend.js';
import { DrizzleAuditChain } from '../src/modules/audit/index.js';
import { ScriptedAi, needsSql, writes } from '../test/analysis-fakes.js';
import { analysisStoresContract, audit, question } from '../test/analysis-stores-contract.js';
import { buildAssistantViews, EVENT, OTHER_EVENT, PLANTED, READER_PASSWORD, seedAssistantViews } from './assistant-warehouse.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const APP_PASSWORD = 'ops-app-it';
const NOW = Date.parse('2026-12-31T03:00:00Z');
const commander = { accountId: randomUUID(), role: 'commander' };

let postgres: PostgresContainer;
let ch: ClickHouseContainer;
let admin: pg.Client;
let database: Database;
let maintenance: Database;
let reader: ClickHouseReader;
let store: DrizzleQuestionStore;

const facts = (eventId: string): EventFacts => ({ eventId, label: eventId === EVENT ? '겨울 콘서트 2026-12-25 19:30' : '봄 연극 2026-12-20 19:30', productionName: eventId === EVENT ? '겨울 콘서트' : '봄 연극', openAt: '2026-12-01 20:00', startsAt: '2026-12-25 19:30', closeStage: '최종(R3)', asOf: '2026-12-27 09:00', tiers: ['VIP석', PLANTED], sections: ['A구역', 'B구역'] });
const events: EventDirectory = { facts: async (ids) => ids.map(facts), previousOf: async () => undefined, find: async () => [] };
const errorCode = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'OK', (e: unknown) => (e instanceof AssistantStoreError ? e.code : e));

beforeAll(async () => {
  [postgres, ch] = await Promise.all([startPostgres(), startClickHouse()]);
  await Promise.all([migrateOps(postgres.url), buildAssistantViews(ch).then(() => seedAssistantViews(ch))]);
  admin = new pg.Client({ connectionString: postgres.url });
  await admin.connect();
  await admin.query(`CREATE USER ops_it LOGIN PASSWORD '${APP_PASSWORD}' IN ROLE ops_app; CREATE USER maint_it LOGIN PASSWORD '${APP_PASSWORD}' IN ROLE ops_maintenance`);
  database = createDatabase({ url: postgres.urlFor('ops_it', APP_PASSWORD), applicationName: 'assistant-it', max: 4 });
  maintenance = createDatabase({ url: postgres.urlFor('maint_it', APP_PASSWORD), applicationName: 'assistant-maint-it', max: 1 });
  reader = new ClickHouseReader({ baseUrl: ch.url, password: READER_PASSWORD });
  store = new DrizzleQuestionStore(database);
});
afterAll(async () => {
  await Promise.allSettled([database?.close(), maintenance?.close(), admin?.end()]);
  postgres?.stop();
  ch?.stop();
});

function servicesWith(ai: { router: AiClient; sqlWriter: AiClient }, now = () => NOW) {
  const auditLog = new ChainAuditLog(new DrizzleAuditChain(database));
  const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const wiring = { reader, events, limits: { totalMicros: dollars(10), sqlMicros: dollars(8) }, isRehearsal: true, warnings: [], ...ai };
  return assistantServices({ questions: store, pins: new DrizzlePinStore(database), settings: new DrizzleSettingsStore(database), auditLog, wiring }, { now }, silent as never);
}
async function finished(questionId: string): Promise<Question> {
  await expect.poll(() => store.isRunning(questionId), { timeout: 20_000 }).toBe(false);
  return (await store.get(questionId))!;
}

describe('저장소의 권한과 행 정책(검사를 끄고 바로 실행해도 막는다)', () => {
  const query = (sql: string, eventIds: readonly string[] = [EVENT]) => reader.query(sql, { eventIds });

  it('A-T33 ⑥ A-T30 ⑨ 넘긴 회차의 줄만 보이고, 목록이 비면 한 줄도 나오지 않는다', async () => {
    const labels = async (ids: string[]) => (await query('SELECT DISTINCT event_label FROM gold.ast_tier ORDER BY event_label', ids)).rows.flat();
    expect(await labels([])).toEqual([]);
    expect(await labels([EVENT])).toEqual([facts(EVENT).label]);
    expect(await labels([EVENT, OTHER_EVENT])).toHaveLength(2);
    expect(await reader.isGuarded()).toBe(true);
  });

  it('A-T33 ⑦ 뷰를 다시 만들어도, 사용자를 지웠다 다시 만들어도 회차를 거른다', async () => {
    await ch.exec('CREATE OR REPLACE VIEW gold.ast_section DEFINER = an_assistant_owner SQL SECURITY DEFINER AS SELECT * FROM gold.base_ast_section');
    await ch.exec('DROP USER an_assistant_reader');
    await ch.exec(`CREATE USER an_assistant_reader IDENTIFIED WITH sha256_password BY '${READER_PASSWORD}' SETTINGS PROFILE 'an_assistant_profile'`);
    for (const [view] of (await ch.exec("SELECT name FROM system.tables WHERE database = 'gold' AND name LIKE 'ast_%'")).trim().split('\n').map((n) => [n])) await ch.exec(`GRANT SELECT ON gold.${view} TO an_assistant_reader`);
    expect((await query('SELECT * FROM gold.ast_section', [])).rows).toEqual([]);
  });

  it.each([
    ['골드의 원래 표', 'SELECT * FROM gold.base_ast_tier', 497],
    ['실버', 'SELECT * FROM silver.slv_order', 497],
    ['넣기', "INSERT INTO gold.ast_tier (event_id) VALUES ('x')", 497],
    ['지우기', 'DROP VIEW gold.ast_tier', 497],
    ['고치기', 'ALTER TABLE gold.base_ast_tier DELETE WHERE 1', 497],
    ['비우기', 'TRUNCATE TABLE gold.base_ast_tier', 497],
    ['표 만들기', 'CREATE TABLE gold.x (a String) ENGINE = Memory', 497],
    ['바깥 읽기', "SELECT * FROM url('http://127.0.0.1:1/x', 'CSV', 'a String')", 497],
    ['두 문장', 'SELECT 1; SELECT 2', 62],
    ['시간 상한 올리기', 'SELECT 1 SETTINGS max_execution_time = 60', 452],
    ['줄 수 상한', 'SELECT number FROM numbers(1001)', 396],
  ])('A-T30 ①② %s는 저장소가 거절한다', async (_, sql, code) => {
    expect(await errorCode(query(sql))).toBe(code);
  });

  it('회차 번호가 아닌 글은 설정에 넣지 않는다', async () => {
    await expect(query('SELECT 1', ["x','y"])).rejects.toThrow(TypeError);
  });
});

describe('분석 결과의 글(EXPLAIN)', () => {
  const captured = (JSON.parse(readFileSync(new URL('../test/fixtures/assistant-explain.json', import.meta.url), 'utf8')) as { cases: Record<string, { sql: string; ast: { text?: string; error?: number }; tree: { text?: string; error?: number } }> }).cases;

  it('단위 시험이 읽는 글이 지금 저장소의 글과 같다', async () => {
    // 뷰마다 칸의 종류가 dbt가 만든 것과 조금 다를 수 있어 종류의 이름은 견주지 않는다
    const plain = (text: string | undefined) => text?.replace(/(?:Nullable\()?(?:U?Int|Float)\d+\)?/g, 'N').replace(/Date(?:Time64\(3[^)]*\)|Time\([^)]*\))/g, 'T');
    for (const [name, { sql, ast, tree }] of Object.entries(captured)) {
      if (!ast.text || !tree.text || /silver|system|dim_tier|FORMAT|= 'x'|SELECT avg|hostName/.test(sql)) continue;
      const now = await reader.query(`EXPLAIN AST ${sql}`, { eventIds: [EVENT] });
      expect(now.rows.map((r) => r[0]).join('\n'), name).toBe(ast.text);
      const nowTree = await reader.query(`EXPLAIN QUERY TREE ${sql}`, { eventIds: [EVENT] });
      expect(plain(nowTree.rows.map((r) => r[0]).join('\n')), name).toBe(plain(tree.text));
    }
  });
});

describe('질문에서 답까지', () => {
  it('A-T31 흉내 AI로 지표 길과 SQL 길을 끝까지 돌고, 합계를 정한 지표와 견준다', async () => {
    await admin.query("UPDATE analysis_setting SET enabled = true, sql_mode = 'PILOT'");
    const ai = new RehearsalAi();
    let nowMs = NOW;
    const { questions } = servicesWith({ router: ai, sqlWriter: ai }, () => (nowMs += 1_000));
    const metric = await finished((await questions.ask(commander, { eventId: EVENT, text: '매출이 얼마야?' })).questionId);
    expect(metric).toMatchObject({ status: 'ANSWERED', answer: { provenance: { source: 'METRIC' }, table: { rows: [[100_000]] } } });
    const sql = await finished((await questions.ask(commander, { eventId: EVENT, text: '등급별로 몇 석 팔렸어?', conversationId: metric.conversationId })).questionId);
    expect(sql).toMatchObject({ status: 'ANSWERED', answer: { conclusion: `지금 팔린 좌석: ${PLANTED} 60`, provenance: { source: 'AI_SQL', needsCheck: true, tierTotals: 'SAME' }, table: { rows: [[PLANTED, 60], ['VIP석', 40]] } } });
    expect((await questions.conversations(commander)).map((c) => [c.firstQuestion, c.questions])).toEqual([['매출이 얼마야?', 2]]);
    const ledger = await admin.query("SELECT record_type, record_json::text AS json FROM audit_chain WHERE record_type LIKE 'ANALYSIS_%' ORDER BY seq");
    expect(ledger.rows.map((r) => r.record_type)).toEqual(['ANALYSIS_QUESTION_ASKED', 'ANALYSIS_QUESTION_ASKED']);
    expect(ledger.rows[0].json).not.toContain('매출이 얼마야');
  });

  it('A-T31 회차가 다르면 같은 질문도 그 회차의 값만 나온다', async () => {
    await ch.exec(`INSERT INTO gold.base_ast_metric FORMAT JSONEachRow {"event_id":"${randomUUID()}","event_label":"남의 회차","metric":"sales_amount","metric_name":"판매 금액(원)","breakdown_name":"전체","unit":"WON","value":999,"source_ok":1}`);
    const ai = new RehearsalAi();
    const answered = await finished((await servicesWith({ router: ai, sqlWriter: ai }).questions.ask(commander, { eventId: OTHER_EVENT, text: '매출이 얼마야?' })).questionId);
    expect(answered.answer!.table.rows).toEqual([[100_000]]);
  });

  it('A-T30 ③ 상한을 넘는 SQL은 끊고, ⑩ 허용하지 않은 함수는 실행하지 않는다', async () => {
    const heavy = 'SELECT count() AS n FROM gold.ast_tier AS a CROSS JOIN gold.ast_tier AS b';
    const router = new ScriptedAi('r', [needsSql()]);
    const sqlWriter = new ScriptedAi('s', [writes('SELECT sleepEachRow(3) AS n FROM gold.ast_tier', [['n', 'n', 'NONE']])]);
    const refused = await finished((await servicesWith({ router, sqlWriter }).questions.ask(commander, { eventId: EVENT, text: '느린 질문' })).questionId);
    expect(refused).toMatchObject({ status: 'CANNOT_ANSWER', cannot: { reason: 'NOT_CALCULATED' } });
    // 읽는 줄의 상한을 낮춘 같은 계정으로 돌려 저장소가 끊는 것을 본다
    await ch.exec('ALTER USER an_assistant_reader SETTINGS PROFILE an_assistant_profile, max_rows_to_read = 1');
    try {
      expect(await new SqlRunner(reader, () => undefined).run({ sql: heavy, columns: [{ name: 'n', label: '수', unit: 'COUNT' }], events: [facts(EVENT)] })).toEqual({ kind: 'TOO_BIG' });
    } finally {
      await ch.exec("ALTER USER an_assistant_reader SETTINGS PROFILE 'an_assistant_profile'");
    }
  });
});

describe('질문과 설정의 저장소(PostgreSQL)', () => {
  analysisStoresContract({ questions: () => store, settings: () => new DrizzleSettingsStore(database) });

  it('물은 지 90일이 지난 질문과 대화는 정비 역할이 지우고, 앱은 지우지 못한다', async () => {
    const DAY = 86_400_000;
    const [old, kept] = [question({ askedAtMs: NOW - 91 * DAY, status: 'RUNNING' }), question({ askedAtMs: NOW - 89 * DAY })];
    for (const q of [old, kept]) {
      await store.create(q, audit);
      await store.cancel(q.questionId, NOW);
    }
    await expect(store.purge(NOW, 10)).rejects.toThrow();
    await analysisRetentionTask(maintenance, fakeClock({ now: NOW })).run();
    expect([await store.get(old.questionId), (await store.get(kept.questionId))?.questionId]).toEqual([undefined, kept.questionId]);
    expect(await store.conversationOwner(old.conversationId)).toBeUndefined();
  });
});
