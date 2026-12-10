// F-06-3-s2b 1단계: ops 0061이 지급 승인을 공용 승인 표(approval_request·approval_vote·payout_batch_approval)로
// 옮기는 계약을 SQL 원문으로 본다. 실제 backfill·트리거·사전 점검의 실행 의미는
// test-int/payout-approval-migration.int.test.ts가 실제 PostgreSQL에서 본다.
// 정본: docs/review/plans/F-06-3-s2b.md §3, docs/features/settlement.md §5.1, docs/data.md approval_request·approval_vote,
// docs/devops.md §7.1(N-1 호환·확장→이전→축소).
// 파일이 아직 없으면(기준 트리) 빈 문자열로 읽어 내용 단언이 실패한다(모듈 적재 오류가 아니다).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILE = 'migrations/0061_payout_approval_shared.sql';
const sql = existsSync(join(ROOT, FILE)) ? readFileSync(join(ROOT, FILE), 'utf8') : '';
/** 줄 주석을 뺀 SQL 본문. 주석에 적힌 금지 낱말·상태 이름을 코드로 오해하지 않는다 */
const body = sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
const lower = body.toLowerCase();
const count = (re: RegExp): number => (lower.match(re) ?? []).length;

describe('S2B-M 0061 지급 승인 공용 표 마이그레이션(정적)', () => {
  test('S2B-M01 0061이 payout_batch_approval·미러 트리거·backfill·색인·권한을 만든다', () => {
    expect(sql.trim(), `${FILE}이 있어야 한다`).not.toBe('');
    // 자식 표와 칸(§3.2). 시각 칸은 timestamp with time zone과 timestamptz 둘 다 받는다
    expect(lower, '자식 표').toContain('create table if not exists payout_batch_approval');
    expect(lower).toMatch(/approval_id\s+uuid\s+primary key\s+references\s+approval_request\s*\(\s*id\s*\)/);
    expect(lower).toMatch(/\bbatch_id\s+uuid\s+not null\b/);
    expect(lower).toMatch(/\bpg\s+text\s+not null\b/);
    expect(lower).toMatch(/\bpg_store\s+text\s+not null\b/);
    expect(lower).toMatch(/\bpayout_date\s+date\s+not null\b/);
    expect(lower).toMatch(/\bstatement_count\s+integer\s+not null\b/);
    expect(lower).toMatch(/\bpayee_digest\s+text\b/);
    expect(lower).toMatch(/\bfailure\s+text\b/);
    expect(lower).toMatch(/\bapproved_at\s+(?:timestamp with time zone|timestamptz)\b/);
    expect(lower).toMatch(/\bexecuted_at\s+(?:timestamp with time zone|timestamptz)\b/);
    // 지급일 전 영업일 15시 계산은 함수 하나에만 둔다
    expect(lower).toMatch(/create or replace function ops_payout_approval_due_at\s*\(\s*payout_date\s+date\s*\)/);
    // 옛 표 → 공용 표 미러 트리거(§3.3)
    expect(lower).toMatch(
      /create trigger payout_approval_mirror_trg\s+after insert or update on payout_approval\s+for each row execute function payout_approval_mirror\s*\(\s*\)/,
    );
    // 트리거와 backfill이 둘 다 공용 표·투표를 쓴다
    expect(count(/insert\s+into\s+approval_request\b/g)).toBeGreaterThanOrEqual(2);
    expect(count(/insert\s+into\s+approval_vote\b/g)).toBeGreaterThanOrEqual(2);
    expect(count(/from payout_approval\b/g)).toBeGreaterThanOrEqual(3);
    // 목록·만료 색인과 자식 표 batch 색인(§3.2)
    expect(lower).toMatch(
      /create index if not exists approval_request_payout_idx on approval_request\s*\(\s*status\s*,\s*created_at\s*\)\s+where kind = 'payout_batch'/,
    );
    expect(lower).toMatch(/create index if not exists payout_batch_approval_batch_idx on payout_batch_approval\s*\(\s*batch_id\s*\)/);
    expect(lower).toMatch(/grant select, insert, update on payout_batch_approval to ops_app/);
    expect(lower).toMatch(/grant execute on function ops_payout_approval_due_at\s*\(\s*date\s*\) to ops_app/);
  });

  test('S2B-M02 0061이 옛 payout_approval을 이름 바꾸거나 지우거나 NOT NULL로 조이지 않는다', () => {
    expect(sql.trim(), `${FILE}이 있어야 금지 패턴 부재를 확인할 수 있다`).not.toBe('');
    // 파일 전체가 한 트랜잭션이다(§3.1). 자식 표 생성·트리거·backfill이 원자적이어야 한다
    expect(sql.split('\n', 1)[0]?.trim()).not.toBe('-- peaket:no-transaction');
    expect(lower).not.toContain('create index concurrently');
    // 1단계는 N-1 코드·감사 체크포인트가 옛 표를 그대로 쓴다(되돌리기 보장)
    expect(lower).not.toMatch(/alter\s+table\s+(?:if\s+exists\s+)?(?:"?public"?\.)?"?payout_approval"?\s+rename\b/);
    expect(lower).not.toMatch(/drop\s+table\s+(?:if\s+exists\s+)?(?:"?public"?\.)?"?payout_approval"?/);
    expect(lower).not.toMatch(/\bdrop\s+column\b/);
    expect(lower).not.toMatch(/alter\s+column\b[^;]{0,120}?\bset\s+not\s+null\b/);
    expect(lower).not.toMatch(/alter\s+table\s+(?:if\s+exists\s+)?(?:"?public"?\.)?"?payout_approval"?\s+add\s+column\b[^;]*\bnot\s+null\b/);
    // 옛 표는 미러 트리거의 원본으로 남아 있어야 한다
    expect(lower).toMatch(/on payout_approval\s+for each row/);
  });

  test('S2B-M03 0061의 backfill은 승인임이 확실한 상태만 투표로 넣고, 트리거는 PENDING·FAILED에서 EXECUTING으로 갈 때만 넣는다', () => {
    expect(sql.trim(), `${FILE}이 있어야 투표 backfill 조건을 확인할 수 있다`).not.toBe('');
    // approval_vote INSERT 문장마다. backfill은 WHERE status IN (...)을 가진 쪽이다
    const votes = [...lower.matchAll(/insert\s+into\s+approval_vote\b([\s\S]*?)(?=;|$)/g)].map((m) => m[1] ?? '');
    const backfill = votes.find((part) => /where\s+status\s+in\s*\(/.test(part));
    expect(backfill, 'backfill의 approval_vote INSERT를 찾지 못했다').toBeDefined();
    const statuses = (backfill!.match(/where\s+status\s+in\s*\(([^)]*)\)/)?.[1] ?? '')
      .split(',')
      .map((s) => s.trim().replace(/^'|'$/g, ''));
    // EXECUTING·DONE·FAILED·APPROVED 넷만. REJECTED는 approver_id가 반려자로 덮여 있어 승인자가 아니다
    expect(statuses).toEqual(['executing', 'done', 'failed', 'approved']);
    expect(backfill).not.toContain("'rejected'");
    expect(backfill, '승인자·승인 시각이 있는 행만 투표로 넣는다').toMatch(/approver_id\s+is\s+not\s+null/);
    expect(backfill).toMatch(/approved_at\s+is\s+not\s+null/);
    expect(backfill).toMatch(/on\s+conflict\s+do\s+nothing/);
    // 트리거와 backfill 두 INSERT 모두 같은 요청에 같은 승인자를 두 번 넣지 않는다
    expect(votes.length).toBeGreaterThanOrEqual(2);
    expect(votes.every((part) => /on\s+conflict\s+do\s+nothing/.test(part))).toBe(true);
    // 트리거의 투표는 PENDING_APPROVAL|FAILED → EXECUTING 전이에서만 넣는다
    expect(lower).toMatch(
      /if\s+old\.status\s+in\s*\(\s*'pending_approval'\s*,\s*'failed'\s*\)\s+and\s+new\.status\s*=\s*'executing'\s+and\s+new\.approver_id\s+is\s+not\s+null\s+and\s+new\.approved_at\s+is\s+not\s+null/i,
    );
  });
});
