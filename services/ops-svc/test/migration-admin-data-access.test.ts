// C-T19 ③: ops 마이그레이션 0050이 `admin_data_access` 표·CHECK·색인을 만드는지 SQL 원문으로 본다.
// 실제 PostgreSQL 제약은 test-int/fan-lookup.int.test.ts·test-int/data-access.int.test.ts가 본다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sql = readFileSync(join(ROOT, 'migrations/0050_admin_data_access.sql'), 'utf8');

describe('C-T19 ③ admin_data_access 마이그레이션', () => {
  test('C-T19 ③ 표와 CHECK 다섯·색인 둘을 만든다', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS admin_data_access');
    for (const name of [
      'admin_data_access_action_check',
      'admin_data_access_target_kind_check',
      'admin_data_access_format_check',
      'admin_data_access_count_check',
      'admin_data_access_shape_check',
      'admin_data_access_attendee_check',
    ]) {
      expect(sql).toContain(name);
    }
    expect(sql).toContain('admin_data_access_occurred_idx');
    expect(sql).toContain('admin_data_access_account_idx');
    expect(sql).toContain('source_ip inet NOT NULL');
    expect(sql).toContain('retain_until timestamptz NOT NULL');
  });
});
