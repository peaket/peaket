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
  'data/clickhouse/analytics/README.md',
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

test('OPS-210 ⑤ [ASVS v5.0.0-8.1.2] 연구 사용자에 실버 7표 밖 권한이나 조사 저장소 권한을 주면 막는다', () => {
  let dir = fixture();
  set(dir, 'data/clickhouse/analytics/0002_reader_grants.sql', 'GRANT SELECT ON silver.slv_trust_label TO an_forensic_reader;', 'GRANT SELECT ON silver.slv_trust_label TO an_forensic_reader;\nGRANT SELECT ON silver.slv_order TO an_forensic_reader;');
  assert.ok(has(checkAnalyticsAccess(dir), 'slv_order'));

  dir = fixture();
  set(dir, 'data/clickhouse/analytics/0001_users.sql', 'GRANT INSERT ON trust.* TO trust_raw_writer;', 'GRANT INSERT ON trust.* TO trust_raw_writer;\nGRANT SELECT ON inv.* TO an_ops_reader;');
  assert.ok(has(checkAnalyticsAccess(dir), 'inv'));
});
