// F-04-19 연구 내보내기 마이그레이션 0041 정적 시험(동결 로컬, LCH-330, IR0419-10).
// 번호는 develop에서 연구 내보내기 마이그레이션이 0041_research_export.sql이다(0040은 compliance_notice).
// 정본: docs/data.md pseudonymization_log·research_export, docs/features/forensic-replay.md §6.3·§6.4,
// 계획 docs/review/plans/F-04-19.md §5, IR0419-03·IR0419-14.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const sql = (() => {
  try {
    return readFileSync(new URL('../migrations/0041_research_export.sql', import.meta.url), 'utf8');
  } catch {
    return '';
  }
})();

describe('F-04-19 마이그레이션 0041', () => {
  test('IR0419-10 0041은 research_export·research_export_denial·pseudonymization_log 표와 CHECK를 만든다', () => {
    expect(sql).not.toBe('');
    for (const table of ['research_export', 'research_export_denial', 'pseudonymization_log']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    expect(sql).toMatch(/CONSTRAINT research_export_status_check CHECK \(status IN \('PENDING', 'READY', 'FAILED'\)\)/);
    expect(sql).toMatch(/CONSTRAINT pseudonymization_log_purpose_check CHECK \(purpose IN \('STATISTICS', 'SCIENTIFIC_RESEARCH'\)\)/);
  });

  test('IR0419-10 0041은 회차·계정 색인과 purpose 색인을 만든다', () => {
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS research_export_creator_created_idx ON research_export (created_by, created_at)');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS research_export_status_expires_idx ON research_export (status, expires_at)');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS research_export_denial_account_at_idx ON research_export_denial (account_id, at)');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS pseudonymization_log_event_purpose_idx ON pseudonymization_log (event_id, purpose)');
  });

  test('IR0419-10 0041은 ops_app 권한을 명시하고 research_export_denial·pseudonymization_log에는 DELETE를 주지 않는다', () => {
    expect(sql).toContain('GRANT USAGE ON SCHEMA public TO ops_app;');
    expect(sql).toContain('GRANT SELECT, INSERT, UPDATE ON research_export TO ops_app;');
    expect(sql).toContain('GRANT DELETE ON research_export TO ops_app;');
    expect(sql).toContain('GRANT SELECT, INSERT ON research_export_denial TO ops_app;');
    expect(sql).toContain('GRANT SELECT, INSERT ON pseudonymization_log TO ops_app;');
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*(research_export_denial|pseudonymization_log)/);
  });
});
