// MIG-04: SCR-073 알림 템플릿 마이그레이션이 docs/data.md의 notification_template·notification_template_event와 같다.
// (kind, locale, version)·(provider, template_code)·(provider, provider_template_id)·(kind, locale) ACTIVE 하나를 지키고,
// 사건 기록에는 고치기·지우기 권한을 주지 않는다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const sqlOf = (file: string) => readFileSync(`${dir}${file}`, 'utf8');
const flat = (sql: string) => sql.toLowerCase().replace(/"/g, '');
const hasColumn = (sql: string, column: string): boolean => new RegExp(`(?:^|[\\s,(])${column}\\s`).test(sql);

describe('SCR-073 ops 마이그레이션 0048', () => {
  test('MIG-04 알림 템플릿 판은 data.md의 칸·상태·유일 제약·ACTIVE 하나를 만든다', () => {
    const sql = flat(sqlOf('0048_notification_templates.sql'));
    expect(sql).toContain('create table notification_template');
    for (const column of [
      'id',
      'kind',
      'locale',
      'version',
      'status',
      'template_code',
      'channel_id',
      'category_code',
      'message_type',
      'emphasize_type',
      'buttons',
      'security_flag',
      'content_sha256',
      'git_sha',
      'body_snapshot',
      'fallback_body_snapshot',
      'provider',
      'provider_template_id',
      'provider_status',
      'reject_reason_code',
      'review_checklist_version',
      'reviewed_by',
      'submitted_by',
      'activated_by',
      'created_at',
      'reviewed_at',
      'submitted_at',
      'provider_decided_at',
      'activated_at',
      'retired_at',
    ]) {
      expect({ column, present: hasColumn(sql, column) }).toEqual({ column, present: true });
    }
    expect(sql).toMatch(/locale[^;]*in\s*\(\s*'ko'\s*,\s*'en'\s*,\s*'ja'\s*,\s*'zh'\s*\)/);
    expect(sql).toMatch(/status[^;]*in\s*\(\s*'draft',\s*'in_review',\s*'ready',\s*'submitted',\s*'approved',\s*'rejected',\s*'active',\s*'retired',\s*'suspended'\s*\)/);
    expect(sql).toMatch(/message_type[^;]*in\s*\(\s*'ba',\s*'ex',\s*'ad',\s*'mi'\s*\)/);
    expect(sql).toMatch(/content_sha256[^;]*~/);
    expect(sql).toMatch(/unique index[^;]*on notification_template[^;]*\(kind\s*,\s*locale\s*,\s*version\)/);
    expect(sql).toMatch(/unique index[^;]*on notification_template[^;]*\(provider\s*,\s*template_code\)/);
    expect(sql).toMatch(/unique index[^;]*on notification_template[^;]*\(provider\s*,\s*provider_template_id\)[^;]*where/);
    expect(sql).toMatch(/unique index[^;]*on notification_template[^;]*\(kind\s*,\s*locale\)[^;]*where[^;]*status[^;]*'active'/);
  });

  test('MIG-04 사건 표는 열 가지 사건·1~1,000자 사유·해시를 지키고, 판·사건 모두 행 지우기 권한을 주지 않는다', () => {
    const sql = flat(sqlOf('0048_notification_templates.sql'));
    expect(sql).toContain('create table notification_template_event');
    for (const column of ['seq', 'id', 'template_id', 'event', 'actor_id', 'reason_code', 'note', 'content_sha256', 'created_at']) {
      expect({ column, present: hasColumn(sql, column) }).toEqual({ column, present: true });
    }
    for (const event of ['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'SUBMITTED', 'PROVIDER_APPROVED', 'PROVIDER_REJECTED', 'ACTIVATED', 'RETIRED', 'SUSPENDED']) {
      expect(sql).toContain(`'${event.toLowerCase()}'`);
    }
    expect(sql).toMatch(/char_length\(note\)\s*between\s*1\s*and\s*1000/);
    for (const operation of [
      'CREATE_OPS_NOTIFICATION_TEMPLATE',
      'REVIEW_OPS_NOTIFICATION_TEMPLATE',
      'SUBMIT_OPS_NOTIFICATION_TEMPLATE',
      'ACTIVATE_OPS_NOTIFICATION_TEMPLATE',
      'RETIRE_OPS_NOTIFICATION_TEMPLATE',
    ]) {
      expect(sql).toContain(`'${operation.toLowerCase()}'`);
    }

    const grants = sqlOf('0048_notification_templates.sql').replace(/--[^\n]*/g, '').replace(/"/g, '').toLowerCase();
    expect(grants).toMatch(/grant select, insert, update on notification_template to ops_app/);
    expect(grants).toMatch(/grant select, insert on notification_template_event to ops_app/);
    expect(grants).toMatch(/grant usage, select on sequence notification_template_event_seq_seq to ops_app/);
    expect(grants).not.toMatch(/grant[^;]*delete/);
    expect(grants).toMatch(/revoke delete on notification_template, notification_template_event from ops_app/);
  });
});
