// MIG-04: F-07-11 법정 기록(자료 요청·제공 대장·보안 사고·접속기록 점검·법정 원본)의 ops 마이그레이션은 0047이다.
// 0040(통보)과 번호가 겹치지 않고, 표·CHECK·유일 색인·권한(SELECT·INSERT·UPDATE만, DELETE 없음)을 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const sqlFiles = () => readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f));
const file = '0047_compliance_records.sql';
const sqlOf = (f: string) => readFileSync(`${dir}${f}`, 'utf8');
const flat = (s: string) => s.toLowerCase().replace(/"/g, '');

describe('F-07-11 법정 기록 마이그레이션', () => {
  test('MIG-04 0047은 법정 기록 표 여덟 개를 만들고 0040과 번호가 겹치지 않는다', () => {
    expect(sqlFiles().filter((f) => f.startsWith('0047_'))).toEqual([file]);
    if (!existsSync(`${dir}${file}`)) return;
    const sql = flat(sqlOf(file));
    for (const table of ['data_request', 'data_request_approval', 'provision_ledger', 'compliance_document', 'security_incident', 'incident_filing', 'access_review', 'access_finding']) {
      expect({ table, present: sql.includes(`create table ${table}`) }).toEqual({ table, present: true });
    }
    for (const column of ['requested_by', 'idempotency_key', 'subjects', 'data_items', 'legal_basis', 'legal_basis_checked', 'purpose', 'extraction_scope', 'extraction_requested_by', 'approval_expires_at', 'submission_sha256', 'retain_until', 'version']) {
      expect({ column, present: new RegExp(`(?:^|[\\s,(])${column}\\s`).test(sql) }).toEqual({ column, present: true });
    }
    expect(sql).toMatch(/status[^;]*in\s*\(\s*'received'\s*,\s*'refused'\s*,\s*'pending_approval'\s*,\s*'approved'\s*,\s*'extracted'\s*,\s*'submitted'\s*\)/);
    expect(sql).toMatch(/decision[^;]*in\s*\(\s*'approved'\s*,\s*'rejected_revise'\s*,\s*'rejected_decline'\s*,\s*'expired'\s*\)/);
    expect(sql).toMatch(/decider_id[^;]*<>[^;]*requester_id/);
    expect(sql).toMatch(/scan_status[^;]*in\s*\(\s*'pending'\s*,\s*'clean'\s*,\s*'threat'\s*\)/);
    expect(sql).toMatch(/unique index[^;]*on data_request[^;]*\(requested_by\s*,\s*idempotency_key\)/);
    expect(sql).toMatch(/unique index[^;]*on provision_ledger[^;]*\(request_id\)/);
    expect(sql).toMatch(/unique index[^;]*on access_review[^;]*\(period\)/);
    expect(sql).toMatch(/unique index[^;]*on security_incident[^;]*\(created_by\s*,\s*idempotency_key\)/);
  });

  test('MIG-04 새 표에 SELECT·INSERT·UPDATE만 주고 DELETE는 주지 않는다', () => {
    if (!existsSync(`${dir}${file}`)) return;
    const raw = sqlOf(file);
    expect(raw).toMatch(/GRANT SELECT, INSERT, UPDATE ON [\s\S]*? TO ops_app;/);
    expect(raw).toMatch(/REVOKE DELETE ON [\s\S]*? FROM ops_app;/);
    expect(raw).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(raw).not.toContain('DROP TABLE');
    expect(raw).toMatch(/submission_sha256" bytea/);
    expect(raw).toMatch(/compliance_document[\s\S]*?"sha256" bytea/);
  });
});
