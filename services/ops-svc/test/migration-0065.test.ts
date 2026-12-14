// F-06-3 IR-02 U-21: ops 0065 payout_expiry_attempt 마이그레이션(정적, 시험 담당, 2026-12-14). 계획 §2.2·§4.2.
// 정본: docs/data.md payout_expiry_attempt·'지급 만료 시도 원장'(CHECK·앱 역할 권한), docs/devops.md §7(더하기만).
// 파일이 아직 없으면(기준 트리) 빈 문자열로 읽어 내용 단언이 실패한다. 실제 CHECK·권한은 test-int/payout-expiry-unknown.int.test.ts I-05가 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const DIR = fileURLToPath(new URL('../migrations', import.meta.url));
const FILE = '0065_payout_expiry_attempt.sql';
const sql = existsSync(join(DIR, FILE)) ? readFileSync(join(DIR, FILE), 'utf8') : '';
/** 줄 주석을 뺀 SQL 본문(소문자, 빈칸 하나) */
const lower = sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const statements = lower.split(';').map((s) => s.trim()).filter((s) => s !== '');
const table = statements.find((s) => s.startsWith('create table')) ?? '';

describe('F-06-3 IR-02 0065 만료 시도 원장 마이그레이션(정적)', () => {
  test('F-06-3 IR-02 J-T44 ③ U-21 [ASVS v5.0.0-2.3.4] 묶음이 기본 키인 표와 칸 열일곱이 docs/data.md와 같다', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('0065'))).toEqual([FILE]);
    expect(table).toContain('create table if not exists payout_expiry_attempt');
    const columns: Record<string, RegExp> = {
      batch_id: /\bbatch_id uuid primary key\b/,
      approval_id: /\bapproval_id uuid(?! not null)\b/,
      pg: /\bpg text not null\b/,
      payout_date: /[(,] ?payout_date date not null\b/,
      status: /[(,] ?status text not null\b/,
      attempts: /\battempts integer not null\b/,
      requested_at: /\brequested_at timestamptz not null\b/,
      last_attempt_at: /\blast_attempt_at timestamptz not null\b/,
      last_error: /\blast_error text(?! not null)\b/,
      confirmed_at: /\bconfirmed_at timestamptz(?! not null)\b/,
      postponed_payout_date: /\bpostponed_payout_date date(?! not null)\b/,
      promoter_ids: /[(,] ?promoter_ids jsonb(?! not null)\b/,
      notify_required: /\bnotify_required boolean not null default false\b/,
      notify_claimed_until: /\bnotify_claimed_until timestamptz(?! not null)\b/,
      delivered_promoter_ids: /\bdelivered_promoter_ids jsonb not null default '\[\]'::jsonb/,
      alerted_at: /\balerted_at timestamptz(?! not null)\b/,
      notified_at: /\bnotified_at timestamptz(?! not null)\b/,
    };
    expect(Object.keys(columns)).toHaveLength(17);
    expect(Object.entries(columns).filter(([, want]) => !want.test(table)).map(([name]) => name)).toEqual([]);
    // 다른 서비스·승인 표에 외래키를 걸지 않는다(docs/data.md approval_id '외래키 없음')
    expect(table).not.toContain('references');
  });

  test('F-06-3 IR-02 J-T44 ③ U-21 모르는 상태·실패 이름·빈 확인·배열 아닌 목록·맡지 않은 끝을 CHECK가 막는다', () => {
    for (const name of ['pg', 'status', 'attempts', 'last_error', 'confirmed', 'lists', 'notified']) expect(table).toContain(`constraint payout_expiry_attempt_${name}_check check`);
    expect(table).toMatch(/status in \('requested', 'confirmed', 'refused'\)/);
    expect(table).toMatch(/last_error in \('no_response', 'unavailable', 'rejected', 'bad_reply', 'notify_failed', 'alert_failed'\)/);
  });

  test('F-06-3 IR-02 J-T44 ③ U-21 ops_app은 읽기·넣기·고치기만 하고 ops_partner는 아무것도 못 하며 이미 있는 표는 바꾸지 않는다', () => {
    const rest = statements.filter((s) => s !== table);
    expect(rest).toEqual([
      'grant select, insert, update on payout_expiry_attempt to ops_app',
      'revoke delete, truncate on payout_expiry_attempt from ops_app',
      'revoke all on payout_expiry_attempt from ops_partner',
    ]);
    // 보통 트랜잭션 파일이다(계획 §2.2)
    expect(sql).not.toContain('peaket:no-transaction');
  });
});
