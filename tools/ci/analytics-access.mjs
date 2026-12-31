#!/usr/bin/env node
// 분석 저장소 층별 권한·실버 조회 기록 검사(OPS-210, ADR-0399, ADR-0444).
// data/clickhouse/analytics/*.sql과 정본 문장이 서로 맞는지 본다. 실제 ClickHouse 실행은
// data/tests_int/test_analytics_access.py가 맡고, 이 검사는 값이 조용히 빠지는 것을 막는다.
// trust 데이터베이스에는 데이터베이스 단위 권한을 두지 않고, trust_raw_writer 권한은 trust/0002 하나가
// 옛 권한을 걷은 뒤 표 단위로 준다(ADR-0444 결정 1~4).
// 쓰는 법: node tools/ci/analytics-access.mjs  (저장소 뿌리에서 실행)
// 끝 코드: 0 통과, 1 어긋남('막음: …' 줄), 2 정본·SQL 파일을 읽지 못함.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FILES = {
  users: 'data/clickhouse/analytics/0001_users.sql',
  readers: 'data/clickhouse/analytics/0002_reader_grants.sql',
  silver: 'data/clickhouse/analytics/0003_silver_access.sql',
  assistantUsers: 'data/clickhouse/analytics/0006_assistant_users.sql',
  assistantViews: 'data/clickhouse/analytics/0007_assistant_views.sql',
  readme: 'data/clickhouse/analytics/README.md',
  rawGrants: 'data/clickhouse/trust/0002_trust_raw_grants.sql',
  analytics: 'docs/features/analytics.md',
  data: 'docs/data.md',
  classification: 'docs/security/data-classification.md',
};

// 분석 저장소 사용자 이름. 0001_users.sql에 하나라도 없으면 막는다(권한이 조용히 빠지지 않게).
const USERS = [
  'bronze_writer',
  'an_intake',
  'an_transform',
  'an_ops_reader',
  'an_partner_reader',
  'an_ranking_reader',
  'an_grafana_reader',
  'an_rt_reader',
  'an_audit_reader',
  'rt_writer',
  'trust_raw_writer',
];
const ANALYTICS_DIR = 'data/clickhouse/analytics';
// trust/0002의 문장은 정확히 이 둘, 이 차례다(ADR-0444 결정 2).
const RAW_REVOKE = 'REVOKE INSERT ON trust.* FROM trust_raw_writer';
const RAW_GRANT = 'GRANT INSERT ON trust.behavior_raw TO trust_raw_writer';

class ReadError extends Error {}

function read(root, rel) {
  const full = join(root, rel);
  if (!existsSync(full)) throw new ReadError(`${rel}이 없다`);
  return readFileSync(full, 'utf8');
}

/** 주석 줄을 빼고 ';'로 나눈 문장(공백은 한 칸으로) */
function statementsOf(sql) {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function checkText(bad, rel, text, need) {
  if (!text.includes(need)) bad.push(`${rel}: '${need}'가 없다`);
}

/** 검사에 필요한 SQL·정본 문서를 모두 읽어 한 묶음으로 돌려준다. 하나라도 없으면 ReadError */
export function canonFrom(root) {
  const users = read(root, FILES.users);
  const readers = read(root, FILES.readers);
  const silver = read(root, FILES.silver);
  const assistantUsers = read(root, FILES.assistantUsers);
  const assistantViews = read(root, FILES.assistantViews);
  const readme = read(root, FILES.readme);
  const analytics = read(root, FILES.analytics);
  const data = read(root, FILES.data);
  const classification = read(root, FILES.classification);
  const rawGrants = read(root, FILES.rawGrants);
  if (!existsSync(join(root, ANALYTICS_DIR))) throw new ReadError(`${ANALYTICS_DIR}이 없다`);
  const sqlFiles = readdirSync(join(root, ANALYTICS_DIR))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => [`${ANALYTICS_DIR}/${f}`, read(root, `${ANALYTICS_DIR}/${f}`)]);
  return { users, readers, silver, assistantUsers, assistantViews, readme, analytics, data, classification, rawGrants, sqlFiles };
}

/**
 * 분석 저장소 SQL·README·정본 문서가 서로 맞는지 본다.
 * @returns {string[]} 어긋난 곳 목록. 빈 배열이면 통과다.
 */
export function checkAnalyticsAccess(root) {
  const bad = [];
  const c = canonFrom(root);
  const add = (rel, msg) => bad.push(`${rel}: ${msg}`);

  // 0001: 사용자·프로필·쿼터·데이터베이스 단위 권한
  for (const u of USERS) {
    if (!c.users.includes(`CREATE USER IF NOT EXISTS ${u} `)) add(FILES.users, `${u} 사용자가 없다`);
  }
  for (const p of ['an_readonly_profile', 'an_rt_profile', 'an_transform_profile']) {
    if (!c.users.includes(`CREATE SETTINGS PROFILE IF NOT EXISTS ${p}`)) add(FILES.users, `${p} 프로필이 없다`);
  }
  const transform = c.users.slice(c.users.indexOf('an_transform_profile'), c.users.indexOf('-- 3. 사용자'));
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
  if (/^\s*GRANT SELECT ON silver\./m.test(c.readers)) add(FILES.readers, '사람 단위 실버 표를 읽는 사용자를 두지 않는다(ADR-0666)');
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

  // 0006·0007: 분석 도우미는 전용 뷰만, 넘긴 회차의 줄만, 정한 양까지만 읽는다(ADR-0669 결정 9, A-T33 ⑥)
  for (const s of ['readonly = 1', 'max_execution_time = 10 MAX 10', 'max_result_rows = 1000']) checkText(bad, FILES.assistantUsers, c.assistantUsers, s);
  if (!/CREATE USER IF NOT EXISTS an_assistant_owner HOST NONE/.test(c.assistantUsers)) add(FILES.assistantUsers, '뷰의 주인이 로그인할 수 있다');
  const assistantGrants = [...statementsOf(c.assistantUsers), ...statementsOf(c.assistantViews)].filter((s) => /^GRANT\b.*\ban_assistant_reader\b/i.test(s));
  if (assistantGrants.length === 0) add(FILES.assistantViews, '분석 도우미 뷰의 읽기 권한이 없다');
  for (const s of assistantGrants) if (!/^GRANT SELECT ON gold\.ast_\w+ TO an_assistant_reader$/i.test(s)) add(FILES.assistantViews, `'${s}': an_assistant_reader는 gold.ast_* 뷰만 읽는다(ADR-0669)`);
  const guarded = new Set([...c.assistantViews.matchAll(/CREATE ROW POLICY OR REPLACE assistant_events ON (gold\.ast_\w+) USING has\(splitByChar\(',', getSetting\('SQL_event_ids'\)\), event_id\) TO ALL EXCEPT an_transform;/g)].map((m) => m[1]));
  for (const [, view] of c.assistantViews.matchAll(/GRANT SELECT ON (gold\.\w+) TO an_assistant_reader/g)) if (!guarded.has(view)) add(FILES.assistantViews, `${view}에 넘긴 회차의 줄만 보이게 하는 행 정책이 없다`);

  // 정본과 구현 위치
  checkText(bad, FILES.analytics, c.analytics, '`an_audit_reader`');
  checkText(bad, FILES.analytics, c.analytics, 'data/clickhouse/analytics/');
  checkText(bad, FILES.data, c.data, 'CLOSE_STAGE');
  checkText(bad, FILES.classification, c.classification, '7일(ADR-0053 결정 10에서 확정');
  if (!c.readme.includes('0001_users.sql') || !c.readme.includes('0003_silver_access.sql')) add(FILES.readme, '적용 차례가 없다');

  // 분석 사용자는 조사 저장소 inv와 행동 신호 원시 표를 읽지 않는다.
  // trust에는 데이터베이스 단위 권한을 두지 않고, 분석 파일은 trust_raw_writer 권한을 주거나 걷지 않는다(ADR-0444 결정 1·3).
  for (const [rel, text] of c.sqlFiles) {
    if (/GRANT\s+[^;]*\bON\s+inv\./i.test(text)) add(rel, '분석 SQL이 inv 권한을 준다');
    if (/GRANT\s+[^;]*\bON\s+trust\.behavior_raw/i.test(text)) add(rel, '분석 SQL이 행동 신호 원시 표 권한을 준다');
    for (const s of statementsOf(text)) {
      if (!/^(GRANT|REVOKE)\b/i.test(s)) continue;
      if (/\bON\s+`?trust`?\.\*/i.test(s)) add(rel, `'${s}': trust 데이터베이스 단위 권한은 두지 않는다(표마다 준다, ADR-0444)`);
      if (/\btrust_raw_writer\b/i.test(s)) add(rel, `'${s}': trust_raw_writer 권한은 ${FILES.rawGrants}만 다룬다(ADR-0444)`);
    }
  }

  // trust/0002: 옛 데이터베이스 단위 권한을 걷은 뒤 trust.behavior_raw 표 단위 INSERT만 준다(ADR-0444 결정 2).
  const raw = statementsOf(c.rawGrants);
  const revokeAt = raw.indexOf(RAW_REVOKE);
  const grantAt = raw.indexOf(RAW_GRANT);
  if (revokeAt < 0) add(FILES.rawGrants, `'${RAW_REVOKE};'가 없다(옛 trust 데이터베이스 단위 권한을 걷어야 한다)`);
  if (grantAt < 0) add(FILES.rawGrants, `'${RAW_GRANT};'가 없다(trust_raw_writer의 trust.behavior_raw INSERT)`);
  if (revokeAt >= 0 && grantAt >= 0 && revokeAt > grantAt) {
    add(FILES.rawGrants, '걷어 내기가 표 단위 INSERT 뒤에 있다(trust 데이터베이스 단위 걷어 내기는 표 단위 권한까지 지운다)');
  }
  for (const s of raw) {
    if (s !== RAW_REVOKE && s !== RAW_GRANT) add(FILES.rawGrants, `'${s}': trust_raw_writer에는 trust.behavior_raw INSERT만 준다(ADR-0444)`);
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
