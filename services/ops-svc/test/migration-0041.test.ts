// 마이그레이션 0041·0145 정적 시험. 0041이 만든 연구 내보내기 표는 0145가 거두고(ADR-0666), 가명정보 처리 기록만 남는다.
// 정본: docs/data.md pseudonymization_log. 실제 PostgreSQL 실행은 test-int/statistics-log.int.test.ts가 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

describe('가명정보 처리 기록과 연구 내보내기 거두기', () => {
  test('OPS-210 0041은 pseudonymization_log 표와 목적 CHECK를 만들고 앱에 고치기·지우기를 주지 않는다', () => {
    const sql = read('0041_research_export.sql');
    expect(sql).toMatch(/CONSTRAINT pseudonymization_log_purpose_check CHECK \(purpose IN \('STATISTICS', 'SCIENTIFIC_RESEARCH'\)\)/);
    expect(sql).toContain('GRANT SELECT, INSERT ON pseudonymization_log TO ops_app;');
    expect(sql).not.toMatch(/GRANT[^;]*DELETE[^;]*pseudonymization_log/);
  });

  test('ADR-0666 0145는 연구 내보내기 표·함수·역할만 거두고 가명정보 처리 기록은 건드리지 않는다', () => {
    const sql = read('0145_drop_research_export.sql').replaceAll(/^--.*$/gm, '');
    for (const gone of ['research_export_denial_purge()', 'research_export_denial', 'research_export']) expect(sql).toContain(`IF EXISTS ${gone};`);
    expect(sql).toContain("ARRAY['ops_research_purge_login', 'ops_research_purger']");
    expect(sql).not.toContain('pseudonymization_log');
  });
});
