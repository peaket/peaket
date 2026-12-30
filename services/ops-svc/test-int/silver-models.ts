// 통합 시험용: 실제 브론즈 DDL(data/clickhouse/bronze)과 dbt 모델 SQL(data/models)로 실버 표를 만든다.
// 표 모양을 시험에 옮겨 적으면 모델이 바뀌어도 시험이 통과하므로 파일을 그대로 읽는다. dbt는 띄우지 않고 이 모델들이 쓰는 Jinja 다섯 가지만 바꾼다
// (모르는 Jinja가 남으면 던진다). 여러 번 고쳐 쓰는 증분 동작은 dbt 통합 시험(data/tests_int) 몫이다.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { forTopology, statementsOf } from '../../analytics-ingest/src/migrate.js';
import type { ClickHouseContainer } from './clickhouse.js';

const DATA = fileURLToPath(new URL('../../../data/', import.meta.url));
const read = (rel: string): string => readFileSync(`${DATA}${rel}`, 'utf8').replaceAll('\r\n', '\n');

const STAGING = ['ref_event', 'queue_entry', 'purchase_session', 'hold_attempt', 'seat_event', 'payment_event', 'ticket_event', 'trust_verdict', 'order_event'];
// slv_purchase_session이 앞의 둘을 읽으므로 마지막이다
const SILVER = ['queue_entry', 'hold_attempt', 'order', 'seat_change', 'payment_attempt', 'ticket', 'trust_label', 'purchase_session'];

function render(rel: string): string {
  const sql = read(rel)
    .replace(/\{\{\s*config\([\s\S]*?\)\s*\}\}/g, '')
    .replace(/\{\{\s*source\('([a-z_]+)',\s*'([a-z_]+)'\)\s*\}\}/g, '$1.$2')
    .replace(/\{\{\s*ref\('(stg|slv)_([a-z_]+)'\)\s*\}\}/g, (_m, layer: string, name: string) => `${layer === 'stg' ? 'staging' : 'silver'}.${layer}_${name}`)
    .replace(/\{\{\s*kst_date\('([^']+)'\)\s*\}\}/g, "toDate($1, 'Asia/Seoul')")
    .replace(/\{\{\s*event_filter\([^)]*\)\s*\}\}/g, '1 = 1')
    .replace(/\{\{\s*ms\('(\w+)'\)\s*\}\}/g, "if(JSONHas(payload, '$1') AND JSONType(payload, '$1') != 'Null', fromUnixTimestamp64Milli(JSONExtractInt(payload, '$1')), NULL)");
  if (/\{\{|\{%/.test(sql)) throw new Error(`${rel}에 이 시험이 모르는 Jinja가 있다`);
  return sql;
}

async function apply(ch: ClickHouseContainer, rel: string, env: Readonly<Record<string, string>> = {}): Promise<void> {
  const sql = read(rel).replace(/\$\{(\w+)\}/g, (_m, name: string) => env[name] ?? 'unused-Pa55word');
  for (const s of statementsOf(sql)) await ch.exec(forTopology(s, 'single'));
}

/** 사용자·프로필과 브론즈 표 */
export async function createBronze(ch: ClickHouseContainer, env: Readonly<Record<string, string>>): Promise<void> {
  await apply(ch, 'clickhouse/analytics/0001_users.sql', env);
  for (const f of readdirSync(`${DATA}clickhouse/bronze`).filter((n) => n.endsWith('.sql')).sort()) await apply(ch, `clickhouse/bronze/${f}`);
}

/** 넣어 둔 브론즈 행으로 실버를 만들고 표 단위 읽기 권한을 준다(운영 적용 차례: 0001 → dbt build → 0002) */
export async function buildSilver(ch: ClickHouseContainer): Promise<void> {
  for (const m of STAGING) await ch.exec(`CREATE VIEW staging.stg_${m} AS ${render(`models/staging/stg_${m}.sql`)}`);
  for (const m of SILVER) await ch.exec(`CREATE TABLE silver.slv_${m} ENGINE = MergeTree ORDER BY event_id AS ${render(`models/silver/slv_${m}.sql`)}`);
  // 0002는 이 시험에 없는 골드 뷰의 권한도 준다. 빈 표로 자리만 만든다
  await ch.exec('CREATE TABLE IF NOT EXISTS gold.partner_sales_gold (event_id String) ENGINE = MergeTree ORDER BY event_id');
  await apply(ch, 'clickhouse/analytics/0002_reader_grants.sql');
}
