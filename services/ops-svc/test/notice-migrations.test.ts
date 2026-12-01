// MIG-03: F-03-5 OPS-410의 ops 마이그레이션 0044·0045가 docs/data.md의 표와 같은 칸·제약·권한을 만든다.
// 0044는 notice_template·notice_template_approval, 0045는 partner_notice다. 행 지우기 권한은 주지 않는다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const sqlOf = (file: string) => readFileSync(`${dir}${file}`, 'utf8');
const flat = (sql: string) => sql.toLowerCase().replace(/"/g, '');

const hasColumn = (sql: string, column: string): boolean => new RegExp(`(?:^|[\\s,(])${column}\\s`).test(sql);

describe('F-03-5 ops 마이그레이션 0044·0045', () => {
  test('MIG-03 대기실 공지 템플릿 표는 승인 기록을 같은 번호에 만들고, template_id·멱등 키가 유일하다', () => {
    const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f));
    expect(files.filter((f) => f.startsWith('0044_'))).toEqual(['0044_notice_templates.sql']);
    if (!existsSync(`${dir}0044_notice_templates.sql`)) return;

    const sql = flat(sqlOf('0044_notice_templates.sql'));
    expect(sql).toContain('create table notice_template');
    for (const column of ['id', 'template_id', 'title', 'texts', 'status', 'approved_by', 'approved_role', 'approved_at', 'last_used_at', 'version', 'created_by', 'created_by_role', 'idempotency_key', 'request_hash', 'created_at', 'updated_at']) {
      expect({ column, present: hasColumn(sql, column) }).toEqual({ column, present: true });
    }
    expect(sql).toMatch(/status[^;]*in\s*\(\s*'in_review'\s*,\s*'approved'\s*\)/);
    expect(sql).toMatch(/version[^;]*>\s*0/);
    expect(sql).toMatch(/char_length\(title\)\s*between\s*1\s*and\s*60/);
    expect(sql).toMatch(/unique index[^;]*on notice_template[^;]*\(template_id\)/);
    expect(sql).toMatch(/unique index[^;]*on notice_template[^;]*\(created_by\s*,\s*idempotency_key\)/);
    expect(sql).toContain('create table notice_template_approval');
    for (const column of ['id', 'template_id', 'reviewed_version', 'approved_version', 'approved_by', 'approved_role', 'approved_at']) {
      expect({ column, present: hasColumn(sql, column) }).toEqual({ column, present: true });
    }
    expect(sql).toMatch(/approved_version[^;]*>\s*reviewed_version/);
  });

  test('MIG-03 파트너 긴급 공지 표는 대상·말머리·채널·멱등 키를 지키고, 세 표 모두 행 지우기 권한을 주지 않는다', () => {
    const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f));
    expect(files.filter((f) => f.startsWith('0045_'))).toEqual(['0045_partner_notices.sql']);
    if (!existsSync(`${dir}0045_partner_notices.sql`)) return;

    const sql = flat(sqlOf('0045_partner_notices.sql'));
    expect(sql).toContain('create table partner_notice');
    for (const column of ['id', 'target_kind', 'event_id', 'phase', 'title', 'body', 'channels', 'sent_by', 'sent_by_role', 'sent_at', 'recipient_count', 'version', 'idempotency_key', 'request_hash', 'created_at']) {
      expect({ column, present: hasColumn(sql, column) }).toEqual({ column, present: true });
    }
    expect(sql).toMatch(/target_kind[^;]*in\s*\(\s*'all'\s*,\s*'event'\s*\)/);
    expect(sql).toMatch(/phase[^;]*in\s*\(\s*'occurred'\s*,\s*'ongoing'\s*,\s*'resolved'\s*\)/);
    expect(sql).toMatch(/char_length\(title\)\s*between\s*1\s*and\s*40/);
    expect(sql).toMatch(/char_length\(body\)\s*between\s*1\s*and\s*500/);
    expect(sql).toMatch(/jsonb_typeof\(channels\)\s*=\s*'array'/);
    expect(sql).toMatch(/unique index[^;]*on partner_notice[^;]*\(sent_by\s*,\s*idempotency_key\)/);

    const templateGrants = sqlOf('0044_notice_templates.sql').replace(/--[^\n]*/g, '').replace(/"/g, '').toLowerCase();
    expect(templateGrants).toMatch(/grant select, insert, update on notice_template to ops_app/);
    expect(templateGrants).toMatch(/grant select, insert on notice_template_approval to ops_app/);
    expect(templateGrants).not.toMatch(/grant[^;]*update[^;]*notice_template_approval/);
    for (const file of ['0044_notice_templates.sql', '0045_partner_notices.sql']) {
      const grants = sqlOf(file).replace(/--[^\n]*/g, '').replace(/"/g, '').toLowerCase();
      if (file === '0045_partner_notices.sql') expect(grants).toMatch(/grant select, insert, update on partner_notice to ops_app/);
      expect(grants).not.toMatch(/grant[^;]*delete/);
      expect(grants).toMatch(/revoke delete on/);
    }
  });
});
