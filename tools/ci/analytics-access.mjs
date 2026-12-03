#!/usr/bin/env node
// 분석 저장소 층별 권한·실버 조회 기록 검사(OPS-210, ADR-0399).
// data/clickhouse/analytics/*.sql과 정본 문장이 서로 맞는지 본다. 실제 ClickHouse 실행은
// data/tests_int/test_analytics_access.py가 맡고, 이 검사는 값이 조용히 빠지는 것을 막는다.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FILES = {
  users: 'data/clickhouse/analytics/0001_users.sql',
  readers: 'data/clickhouse/analytics/0002_reader_grants.sql',
  silver: 'data/clickhouse/analytics/0003_silver_access.sql',
  readme: 'data/clickhouse/analytics/README.md',
  analytics: 'docs/features/analytics.md',
  data: 'docs/data.md',
  classification: 'docs/security/data-classification.md',
};

const USERS = [
  'bronze_writer',
  'an_intake',
  'an_transform',
  'an_ops_reader',
  'an_partner_reader',
  'an_ranking_reader',
  'an_grafana_reader',
  'an_forensic_reader',
  'an_rt_reader',
  'an_audit_reader',
  'rt_writer',
  'trust_raw_writer',
];
const FORENSIC_TABLES = ['slv_queue_entry', 'slv_purchase_session', 'slv_hold_attempt', 'slv_seat_change', 'slv_payment_attempt', 'slv_ticket', 'slv_trust_label'];

class ReadError extends Error {}

function read(root, rel) {
  const full = join(root, rel);
  if (!existsSync(full)) throw new ReadError(`${rel}이 없다`);
  return readFileSync(full, 'utf8');
}

function checkText(bad, rel, text, need) {
  if (!text.includes(need)) bad.push(`${rel}: '${need}'가 없다`);
}

export function canonFrom(root) {
  const users = read(root, FILES.users);
  const readers = read(root, FILES.readers);
  const silver = read(root, FILES.silver);
  const readme = read(root, FILES.readme);
  const analytics = read(root, FILES.analytics);
  const data = read(root, FILES.data);
  const classification = read(root, FILES.classification);
  return { users, readers, silver, readme, analytics, data, classification };
}

export function checkAnalyticsAccess(root) {
  const bad = [];
  const c = canonFrom(root);
  const add = (rel, msg) => bad.push(`${rel}: ${msg}`);

  // 0001: 사용자·프로필·쿼터·데이터베이스 단위 권한
  for (const u of USERS) {
    if (!c.users.includes(`CREATE USER IF NOT EXISTS ${u} `)) add(FILES.users, `${u} 사용자가 없다`);
  }
  for (const p of ['an_readonly_profile', 'an_rt_profile', 'an_transform_profile', 'an_forensic_profile']) {
    if (!c.users.includes(`CREATE SETTINGS PROFILE IF NOT EXISTS ${p}`)) add(FILES.users, `${p} 프로필이 없다`);
  }
  const transform = c.users.slice(c.users.indexOf('an_transform_profile'), c.users.indexOf('an_forensic_profile'));
  for (const s of ['max_memory_usage = 4294967296', 'max_threads = 4', 'priority = 10']) {
    if (!transform.includes(s)) add(FILES.users, `an_transform_profile에 '${s}'가 없다(관제 보호 설정)`);
  }
  const readonly = c.users.slice(c.users.indexOf('an_readonly_profile'), c.users.indexOf('an_rt_profile'));
  for (const s of ['readonly = 1', 'max_execution_time = 10', 'max_memory_usage = 2147483648']) {
    if (!readonly.includes(s)) add(FILES.users, `an_readonly_profile에 '${s}'가 없다`);
  }
  const rtProfile = c.users.slice(c.users.indexOf('an_rt_profile'), c.users.indexOf('an_transform_profile'));
  for (const s of ['force_primary_key = 1', 'max_execution_time = 1']) {
    if (!rtProfile.includes(s)) add(FILES.users, `an_rt_profile에 '${s}'가 없다`);
  }
  for (const q of ['MAX queries = 300 TO an_ops_reader', 'MAX queries = 300 TO an_partner_reader', 'MAX queries = 120 TO an_grafana_reader']) {
    if (!c.users.includes(q)) add(FILES.users, `쿼터 '${q}'가 없다`);
  }
  for (const g of [
    'GRANT INSERT ON bronze.* TO bronze_writer;',
    'GRANT S3 ON *.* TO an_intake;',
    'GRANT INSERT ON rt.* TO rt_writer;',
    'GRANT INSERT ON trust.* TO trust_raw_writer;',
    'GRANT SELECT ON bronze.* TO an_transform;',
    'GRANT S3 ON *.* TO an_transform;',
    'GRANT SELECT ON gold.* TO an_ops_reader;',
    'GRANT SELECT ON gold.* TO an_grafana_reader;',
    'GRANT SELECT ON rt.* TO an_rt_reader;',
  ]) {
    if (!c.users.includes(g)) add(FILES.users, `'${g}'가 없다`);
  }

  // 0002: dbt 뒤 표 단위 읽기 권한
  checkText(bad, FILES.readers, c.readers, 'GRANT SELECT ON gold.partner_sales_gold TO an_partner_reader;');
  checkText(bad, FILES.readers, c.readers, 'GRANT SELECT ON bronze.brz_ref_seat_map TO an_rt_reader;');
  for (const t of FORENSIC_TABLES) checkText(bad, FILES.readers, c.readers, `GRANT SELECT ON silver.${t} TO an_forensic_reader;`);
  if (c.readers.includes('GRANT SELECT ON silver.slv_order TO an_forensic_reader')) add(FILES.readers, 'an_forensic_reader에 slv_order를 주면 안 된다');
  if (/^\s*GRANT SELECT ON gold\.mtr_genre_ranking_daily/m.test(c.readers)) add(FILES.readers, '아직 없는 랭킹 뷰 GRANT가 살아 있다');

  // 0003: 실버 조회 2년 표·materialized view·정의자 권한 뷰
  checkText(bad, FILES.silver, c.silver, 'CREATE TABLE IF NOT EXISTS audit.silver_read_log');
  checkText(bad, FILES.silver, c.silver, 'TTL event_time + INTERVAL 2 YEAR');
  checkText(bad, FILES.silver, c.silver, 'CREATE MATERIALIZED VIEW IF NOT EXISTS audit.silver_read_mv TO audit.silver_read_log');
  checkText(bad, FILES.silver, c.silver, 'FROM system.query_log');
  checkText(bad, FILES.silver, c.silver, 'SYSTEM FLUSH LOGS;');
  checkText(bad, FILES.silver, c.silver, 'CREATE OR REPLACE VIEW audit.silver_read SQL SECURITY DEFINER');
  checkText(bad, FILES.silver, c.silver, 'GRANT SELECT ON audit.silver_read TO an_audit_reader;');
  checkText(bad, FILES.silver, c.silver, "positionCaseInsensitive(query, 'silver.slv_') > 0");

  // 정본과 구현 위치
  checkText(bad, FILES.analytics, c.analytics, '`an_audit_reader`');
  checkText(bad, FILES.analytics, c.analytics, 'data/clickhouse/analytics/');
  checkText(bad, FILES.data, c.data, 'CLOSE_STAGE');
  checkText(bad, FILES.classification, c.classification, '7일(ADR-0053 결정 10에서 확정');
  if (!c.readme.includes('0001_users.sql') || !c.readme.includes('0003_silver_access.sql')) add(FILES.readme, '적용 차례가 없다');

  // 분석 사용자는 조사 저장소 inv와 행동 신호 원시 표를 읽지 않는다.
  for (const [rel, text] of [
    [FILES.users, c.users],
    [FILES.readers, c.readers],
    [FILES.silver, c.silver],
  ]) {
    if (/GRANT\s+[^;]*\bON\s+inv\./i.test(text)) add(rel, '분석 SQL이 inv 권한을 준다');
    if (/GRANT\s+[^;]*\bON\s+trust\.behavior_raw/i.test(text)) add(rel, '분석 SQL이 행동 신호 원시 표 권한을 준다');
  }
  return bad;
}

function main() {
  try {
    const bad = checkAnalyticsAccess(process.cwd());
    if (bad.length) {
      for (const b of bad) process.stdout.write(`막음: ${b}\n`);
      process.stdout.write(`막음: ${bad.length}건\n`);
      return 1;
    }
    process.stdout.write('통과: 분석 층별 권한·실버 조회 기록\n');
    return 0;
  } catch (e) {
    process.stderr.write(`analytics-access: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
