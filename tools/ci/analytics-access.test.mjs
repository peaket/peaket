// 분석 층별 권한·실버 조회 기록 검사기 시험(OPS-210, ADR-0399).
// 단언 값은 정본 문장과 계획에서 가져온다. 실제 ClickHouse 실행은 data/tests_int/test_analytics_access.py가 맡는다.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkAnalyticsAccess } from './analytics-access.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const READS = [
  'data/clickhouse/analytics/0001_users.sql',
  'data/clickhouse/analytics/0002_reader_grants.sql',
  'data/clickhouse/analytics/0003_silver_access.sql',
  'data/clickhouse/analytics/0004_bot_sample_review.sql',
  'data/clickhouse/analytics/0006_assistant_users.sql',
  'data/clickhouse/analytics/0007_assistant_views.sql',
  'data/clickhouse/analytics/README.md',
  'data/clickhouse/trust/0001_behavior_raw.sql',
  'data/clickhouse/trust/0002_trust_raw_grants.sql',
  'data/clickhouse/trust/README.md',
  'docs/features/analytics.md',
  'docs/data.md',
  'docs/security/data-classification.md',
];

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'analytics-access-'));
  for (const rel of READS) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    copyFileSync(join(ROOT, rel), full);
  }
  return dir;
}

function set(root, rel, from, to) {
  const file = join(root, rel);
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `${rel}에서 '${from}'를 찾지 못했다`);
  writeFileSync(file, text.replace(from, to));
}

const has = (bad, part) => bad.some((b) => b.includes(part));

test('OPS-210 ⑤ [ASVS v5.0.0-8.1.1] [ASVS v5.0.0-8.1.2] 층별 사용자·프로필·권한·실버 조회 기록이 정본과 맞는다', () => {
  assert.deepEqual(checkAnalyticsAccess(ROOT), []);
});

test('OPS-210 ⑤ [ASVS v5.0.0-14.2.4] 마감 사용자의 관제 보호 설정이나 실버 2년 TTL이 빠지면 막는다', () => {
  let dir = fixture();
  set(dir, 'data/clickhouse/analytics/0001_users.sql', 'max_threads = 4, ', '');
  assert.ok(has(checkAnalyticsAccess(dir), 'an_transform_profile'));

  dir = fixture();
  set(dir, 'data/clickhouse/analytics/0003_silver_access.sql', 'TTL event_time + INTERVAL 2 YEAR', 'TTL event_time + INTERVAL 1 YEAR');
  assert.ok(has(checkAnalyticsAccess(dir), '2 YEAR'));
});

test('OPS-210 ⑤ [ASVS v5.0.0-16.1.1] [ASVS v5.0.0-16.2.1] 점검자 뷰·정의자 권한·회차 추출이 빠지면 막는다', () => {
  let dir = fixture();
  set(dir, 'data/clickhouse/analytics/0003_silver_access.sql', 'SQL SECURITY DEFINER', '');
  assert.ok(has(checkAnalyticsAccess(dir), 'SQL SECURITY DEFINER'));

  dir = fixture();
  set(dir, 'docs/features/analytics.md', '`an_audit_reader`', '`an_audit_reader_gone`');
  assert.ok(has(checkAnalyticsAccess(dir), 'an_audit_reader'));
});

test('OPS-210 ⑤ [ASVS v5.0.0-8.1.2] 읽기 사용자에 실버나 조사 저장소 권한을 주면 막는다', () => {
  let dir = fixture();
  set(dir, 'data/clickhouse/analytics/0002_reader_grants.sql', 'GRANT SELECT ON gold.partner_sales_gold TO an_partner_reader;', 'GRANT SELECT ON gold.partner_sales_gold TO an_partner_reader;\nGRANT SELECT ON silver.slv_order TO an_partner_reader;');
  assert.ok(has(checkAnalyticsAccess(dir), '실버 표를 읽는 사용자'));

  dir = fixture();
  // 앵커는 고친 뒤에도 남는 줄이다(옛 trust.* 줄은 ADR-0444로 없어진다).
  set(dir, 'data/clickhouse/analytics/0001_users.sql', 'GRANT INSERT ON rt.* TO rt_writer;', 'GRANT INSERT ON rt.* TO rt_writer;\nGRANT SELECT ON inv.* TO an_ops_reader;');
  assert.ok(has(checkAnalyticsAccess(dir), 'inv'));
});

// A-T27 ④: trust 데이터베이스 권한은 표 단위로만, trust_raw_writer 권한은 trust/0002 하나가 준다(정본 §11 '층별 권한 파일', ADR-0444 결정 1~4).
const USERS_SQL = 'data/clickhouse/analytics/0001_users.sql';
const LEDGER_SQL = 'data/clickhouse/analytics/0004_bot_sample_review.sql';
const RAW_GRANTS = 'data/clickhouse/trust/0002_trust_raw_grants.sql';
const REVOKE_LINE = 'REVOKE INSERT ON trust.* FROM trust_raw_writer;';
const GRANT_LINE = 'GRANT INSERT ON trust.behavior_raw TO trust_raw_writer;';

/** 고치지 않은 바탕은 막힘 0건이어야 한다(아래 막힘이 바꾼 줄 때문임을 보장한다) */
function cleanFixture() {
  const dir = fixture();
  assert.deepEqual(checkAnalyticsAccess(dir), [], '고치지 않은 바탕이 이미 막힌다');
  return dir;
}

/** rel 파일을 짚고, 파일 이름 밖에서도 'trust'를 말하는 막힘이 있다 */
const blocksTrust = (bad, rel) => bad.some((b) => b.includes(rel) && b.replace(rel, '').includes('trust'));

test('A-T33 ⑥ [ASVS v5.0.0-8.1.2] 분석 도우미 사용자가 전용 뷰 밖을 읽거나, 회차를 거르는 정책이나 실행 상한이 빠지면 막는다', () => {
  let dir = fixture();
  set(dir, 'data/clickhouse/analytics/0007_assistant_views.sql', 'GRANT SELECT ON gold.ast_event TO an_assistant_reader;', 'GRANT SELECT ON gold.dim_event TO an_assistant_reader;');
  assert.ok(has(checkAnalyticsAccess(dir), 'gold.ast_* 뷰만'));

  dir = fixture();
  set(dir, 'data/clickhouse/analytics/0007_assistant_views.sql', 'TO ALL EXCEPT an_transform', 'TO an_assistant_reader');
  // 나머지 뷰의 정책이 옳아도, 하나라도 사용자에게만 걸면 막는다
  assert.ok(has(checkAnalyticsAccess(dir), '행 정책'));

  dir = fixture();
  set(dir, 'data/clickhouse/analytics/0006_assistant_users.sql', 'max_result_rows = 1000, ', '');
  assert.ok(has(checkAnalyticsAccess(dir), 'max_result_rows'));
});

test('A-T27 ④ [ASVS v5.0.0-13.2.2] 분석 권한 파일이 trust 데이터베이스 단위 권한이나 trust_raw_writer 권한을 주면 막는다', () => {
  // (가) 0001에 옛 데이터베이스 단위 권한을 되살린다
  let dir = cleanFixture();
  set(dir, USERS_SQL, 'GRANT INSERT ON rt.* TO rt_writer;', 'GRANT INSERT ON rt.* TO rt_writer;\nGRANT INSERT ON trust.* TO trust_raw_writer;');
  let bad = checkAnalyticsAccess(dir);
  assert.ok(blocksTrust(bad, USERS_SQL), `(가) 0001의 trust.* 권한을 막지 않았다: ${JSON.stringify(bad)}`);

  // (나) 다른 사용자라도 trust 데이터베이스 단위 권한은 막는다
  dir = cleanFixture();
  set(dir, LEDGER_SQL, 'GRANT SELECT ON trust.bot_sample_review TO an_ops_reader;', 'GRANT SELECT ON trust.bot_sample_review TO an_ops_reader;\nGRANT INSERT ON trust.* TO bot_sample_writer;');
  bad = checkAnalyticsAccess(dir);
  assert.ok(blocksTrust(bad, LEDGER_SQL), `(나) 0004의 trust.* 권한을 막지 않았다: ${JSON.stringify(bad)}`);

  // (다) 분석 파일이 trust_raw_writer에게 원장 표 권한을 준다
  dir = cleanFixture();
  set(dir, LEDGER_SQL, 'GRANT SELECT ON trust.bot_sample_review TO an_ops_reader;', 'GRANT SELECT ON trust.bot_sample_review TO an_ops_reader;\nGRANT INSERT ON trust.bot_sample_review TO trust_raw_writer;');
  bad = checkAnalyticsAccess(dir);
  assert.ok(blocksTrust(bad, LEDGER_SQL), `(다) 0004의 trust_raw_writer 권한을 막지 않았다: ${JSON.stringify(bad)}`);
});

test('A-T27 ④ [ASVS v5.0.0-13.2.2] trust/0002에서 걷어 내기나 표 단위 INSERT가 빠지거나 차례가 뒤바뀌면 막는다', () => {
  const blocksRaw = (dir, what) => {
    const bad = checkAnalyticsAccess(dir);
    assert.ok(bad.some((b) => b.includes(RAW_GRANTS)), `${what}를 막지 않았다: ${JSON.stringify(bad)}`);
  };

  // (나) 표 단위 INSERT를 지운다
  let dir = cleanFixture();
  set(dir, RAW_GRANTS, GRANT_LINE, '');
  blocksRaw(dir, '(나) 표 단위 INSERT 빠짐');

  // (라) 쓰기 사용자에게 SELECT를 더한다
  dir = cleanFixture();
  set(dir, RAW_GRANTS, GRANT_LINE, `${GRANT_LINE}\nGRANT SELECT ON trust.behavior_raw TO trust_raw_writer;`);
  blocksRaw(dir, '(라) trust_raw_writer SELECT');

  // (가) 걷어 내기를 지운다
  dir = cleanFixture();
  set(dir, RAW_GRANTS, REVOKE_LINE, '');
  blocksRaw(dir, '(가) 걷어 내기 빠짐');

  // (다) 두 줄의 차례를 바꾼다(표 단위 INSERT 뒤의 걷어 내기는 그 INSERT까지 지운다)
  dir = cleanFixture();
  set(dir, RAW_GRANTS, REVOKE_LINE, '');
  set(dir, RAW_GRANTS, GRANT_LINE, `${GRANT_LINE}\n${REVOKE_LINE}`);
  blocksRaw(dir, '(다) 걷어 내기·표 단위 INSERT 차례 바뀜');
});
