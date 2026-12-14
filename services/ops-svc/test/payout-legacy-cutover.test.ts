// F-06-3-s2b2 판 A: 앱이 옛 지급 승인 표를 더는 부르지 않고, 따라쓰기 마이그레이션이 옛 표를 지우거나 바꾸지 않는지 원문으로 본다.
// 실제로 도는 뜻은 test-int/payout-approval-cutover·audit-payout-source가 실제 PostgreSQL에서 본다.
// 정본: docs/review/plans/F-06-3-s2b2.md §3·§5.1, ADR-0465 결정 1·2·6, docs/data.md '지급 승인 공용 경로'.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const MIGRATIONS = join(ROOT, 'services/ops-svc/migrations');

const sourcesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|mjs|js|sql)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));

/** 번호가 아니라 이름 끝으로 찾는다. 없으면 빈 글자라 내용 단언이 빨강이다(모듈 적재 오류가 아니다) */
const followSql = (): string => {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('_payout_approval_follow.sql'));
  expect(files, '따라쓰기 마이그레이션은 하나다').toHaveLength(1);
  // 줄 주석을 빼고 빈칸을 모은다. 주석에 적힌 금지 낱말을 코드로 오해하지 않는다
  return readFileSync(join(MIGRATIONS, files[0]!), 'utf8')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
};

describe('F-06-3 S2B2-U 옛 지급 승인 표를 떠나는 판 A(정적)', () => {
  test('F-06-3 S2B2-U01 ops-svc·payment-svc의 앱 원본은 주석까지 옛 표 이름 payout_approval을 부르지 않는다', () => {
    const files = ['services/ops-svc/src', 'services/payment-svc/src'].flatMap((d) => sourcesUnder(join(ROOT, d)));
    // 찾는 폴더가 비어 거짓 초록이 되지 않게, 옛 표를 쓰던 두 파일이 찾은 목록에 있는지 먼저 본다
    const names = files.map((f) => relative(ROOT, f).replaceAll('\\', '/'));
    expect(names).toEqual(expect.arrayContaining(['services/ops-svc/src/modules/payouts/adapters/db/drizzle-store.ts', 'services/ops-svc/src/modules/audit/checkpoint.ts']));
    const hits = files.flatMap((f, i) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .flatMap((line, n) => (/\bpayout_approval\b/.test(line) ? [`${names[i]}:${n + 1}`] : [])),
    );
    expect(hits).toEqual([]);
  });

  test('F-06-3 S2B2-U02 따라쓰기 마이그레이션은 옛 표부터 잠그고, 지급 행 제약을 NOT VALID 뒤 검증하며, 두 트리거 모두 사람이나 앱이 직접 쓴 때만 움직인다', () => {
    const sql = followSql();
    // ① 첫 문장이 잠금이고 옛 표 → 공용 표 차례다(v1.0.0이 잠그는 차례와 같아야 교착이 없다)
    expect(sql).toMatch(/^lock table payout_approval, approval_request, payout_batch_approval in access exclusive mode;/);
    // ② 제약: 지급 종류에만, NOT VALID로 더한 뒤 검증한다
    const added = sql.indexOf('add constraint approval_request_payout_batch_check');
    const validated = sql.indexOf('validate constraint approval_request_payout_batch_check');
    expect(added).toBeGreaterThan(0);
    expect(sql.slice(added, sql.indexOf(';', added))).toMatch(/not valid$/);
    expect(validated).toBeGreaterThan(added);
    // ③ 트리거 둘: 표·때·조건·함수까지 본다
    const created = [...sql.matchAll(/create (?:or replace )?trigger (\w+) (.*?);/g)].map((m) => [m[1], m[2]!.replaceAll('"', '')]);
    expect(created.map(([name]) => name).sort()).toEqual(['payout_approval_follow_trg', 'payout_approval_mirror_trg']);
    const direct = String.raw`for each row when \( ?\(?pg_trigger_depth\(\) = 0\)? ?\) execute function`;
    expect(created.find(([n]) => n === 'payout_approval_mirror_trg')![1]).toMatch(new RegExp(String.raw`^after insert or update on payout_approval ${direct} payout_approval_mirror\(\)$`));
    expect(created.find(([n]) => n === 'payout_approval_follow_trg')![1]).toMatch(new RegExp(String.raw`^after insert or update on payout_batch_approval ${direct} payout_approval_follow\(\)$`));
    // ④ 옛 표의 이름·칸·행을 바꾸지 않는다(v1.0.0이 계속 쓴다). 공용 표·투표·감사의 행도 다시 쓰지 않는다
    expect(sql).not.toMatch(/\bdrop table\b|\brename\b|\bdrop column\b|\btruncate\b|\bdelete from\b/);
    expect(sql).not.toMatch(/alter table (?:only )?"?payout_approval"?(?: |;)/);
    const outsideFunctions = sql.replace(/\$(\w*)\$.*?\$\1\$/g, ' ');
    expect(outsideFunctions).not.toMatch(/\binsert into\b|\bupdate (?!on\b|or\b)/);
  });
});
