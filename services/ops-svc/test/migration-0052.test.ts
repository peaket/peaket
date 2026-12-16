// OPS-210 마이그레이션 0052 정적 시험. 실제 PostgreSQL 실행은 test-int/migration에서 확인한다.
// 가명정보 처리 기록 접수 표는 다른 서비스가 보내는 행만 넣게 하고, ops_app이 고치거나 지우지 못하게 권한을 좁힌다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const sql = (() => {
  try {
    return readFileSync(new URL('../migrations/0052_pseudonymization_statistics.sql', import.meta.url), 'utf8');
  } catch {
    return '';
  }
})();

describe('OPS-210 마이그레이션 0052 가명정보 처리 기록 접수', () => {
  test('eventKey 기본 키와 ops_app SELECT·INSERT만 만든다', () => {
    expect(sql).not.toBe('');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS pseudonymization_log_intake');
    expect(sql).toContain('event_key text PRIMARY KEY');
    expect(sql).toContain('log_id uuid NOT NULL');
    expect(sql).toContain('received_at timestamptz NOT NULL');
    expect(sql).toContain('GRANT SELECT, INSERT ON pseudonymization_log_intake TO ops_app');
    expect(sql).toContain('REVOKE DELETE, TRUNCATE, UPDATE ON pseudonymization_log_intake FROM ops_app');
    expect(sql).toContain('REVOKE DELETE, TRUNCATE ON pseudonymization_log FROM ops_app');
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*pseudonymization_log_intake/);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*pseudonymization_log/);
    expect(sql).not.toContain('CREATE TABLE IF NOT EXISTS pseudonymization_log ');
    expect(sql).toContain('COMMENT ON TABLE pseudonymization_log_intake');
  });
});
