// LCH-160 잔여(조치 결과서) 마이그레이션 0053 정적 시험. 실제 PostgreSQL 실행은 test-int/compliance-notice.int.test.ts의 migrateOps가 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const sql = (() => {
  try {
    return readFileSync(new URL('../migrations/0053_compliance_takedown_report.sql', import.meta.url), 'utf8');
  } catch {
    return '';
  }
})();

describe('LCH-160 마이그레이션 0053 조치 결과서 문서 종류', () => {
  test('C-T16 ⑧ compliance_document_kind_check를 지우고 옛 세 종류와 TAKEDOWN_REPORT로 다시 건다', () => {
    expect(sql).not.toBe('');
    expect(sql).toContain('ALTER TABLE "compliance_document" DROP CONSTRAINT IF EXISTS "compliance_document_kind_check"');
    expect(sql).toMatch(/ADD CONSTRAINT "compliance_document_kind_check"\s+CHECK \("kind" in \('OFFICIAL_LETTER', 'COURT_WARRANT', 'SUBMISSION_FILE', 'TAKEDOWN_REPORT'\)\)/);
    // 표·권한은 건드리지 않는다(행 지우기 금지는 0047 그대로)
    expect(sql).not.toMatch(/GRANT|CREATE TABLE|DROP TABLE/);
  });
});
