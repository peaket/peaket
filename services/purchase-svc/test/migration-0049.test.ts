// F-05-11-merge-purchase purchase-svc 마이그레이션 0049(홀드 원장 계정 인덱스)의 정적 검사. 감독 결정 D-2 (가): 트랜잭션 파일 하나에
// 부모 seat_hold에 CREATE INDEX IF NOT EXISTS "seat_hold_account_held_idx" ("account_id","held_at")(있는 파티션마다 만들어진다) + Squawk 예외 한 줄.
// 계획 docs/review/plans/F-05-11-merge-purchase.md '감독 결정 자리' D-2·§5 T12, 표본 M18(부모에 ON ONLY만 걸어 파티션에 붙이지 않음).
// 정본: docs/devops.md §7.2 '파티션 표의 인덱스'·§7.3 Squawk, docs/data.md §5.1 '쓰기가 많은 표는 인덱스를 아낀다'(0028과 같은 예외).
// 실제 적용 결과(pg_indexes·indisvalid·파티션마다 이어짐)는 test-int/account-merge-reads.int.test.ts T9-⑨⑩이 본다. 본보기 services/ticket-svc/test/migration-0025.test.ts.
// 번호는 구현 직전 develop의 purchase 마지막 번호 다음으로 다시 확인한다(D-2). 번호가 바뀌면 이 파일의 NAME과 파일 이름을 함께 바꾼다.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from '@peaket/platform/migrations';
import { describe, expect, test } from 'vitest';

const STEM = '0049_seat_hold_account_held_idx';
const NAME = `${STEM}.sql`;
const FILE = new URL(`../migrations/${NAME}`, import.meta.url);
const DIR = fileURLToPath(new URL('../migrations', import.meta.url));
const ROOT = new URL('../../../', import.meta.url);

/** 줄 주석(-- …)을 빼고 공백을 하나로 모은 문장 */
const bare = (statement: string): string =>
  statement
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('F-05-11-merge-purchase purchase-svc 마이그레이션 0049', () => {
  test('F-05-11-merge-purchase T12-① I-T31 0049는 트랜잭션 파일이고 부모 seat_hold에 (account_id, held_at) 인덱스를 ON ONLY·CONCURRENTLY 없이 만든다', async () => {
    // 파일이 없으면 읽기 오류가 아니라 단언 실패로 끝난다
    expect(existsSync(FILE), `migrations/${NAME}`).toBe(true);
    const firstLine = readFileSync(FILE, 'utf8').split('\n', 1)[0]!.trim();
    expect(firstLine, '첫 줄이 -- peaket:no-transaction이 아니다(트랜잭션 안, D-2 (가))').not.toBe('-- peaket:no-transaction');
    const file = (await readMigrationFiles(DIR)).find((f) => f.name === NAME);
    expect(file?.name, NAME).toBe(NAME);
    expect(file!.noTransaction).toBe(false);
    const statements = file!.statements.map(bare).filter((s) => s.length > 0);
    const create = statements.filter((s) => /CREATE INDEX/i.test(s));
    expect(create, '인덱스 만들기 문장 하나').toHaveLength(1);
    expect(create[0]).toMatch(/^CREATE INDEX IF NOT EXISTS "seat_hold_account_held_idx" ON "seat_hold" (?:USING btree )?\("account_id",\s?"held_at"\);?$/);
    for (const s of statements) {
      expect(s, '부모에만 거는 ON ONLY를 쓰지 않는다(M18)').not.toMatch(/\bON ONLY\b/i);
      expect(s, '파티션 표 부모에는 CONCURRENTLY를 쓸 수 없다').not.toMatch(/\bCONCURRENTLY\b/i);
    }
  });

  test('F-05-11-merge-purchase T12-② I-T31 meta/_journal.json에 0049_seat_hold_account_held_idx 태그가 있다', () => {
    const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { tag: string }[] };
    expect(journal.entries.map((e) => e.tag)).toContain(STEM);
  });

  test('F-05-11-merge-purchase T12-③ I-T31 schema.ts의 seat_hold 선언이 같은 인덱스를 두고, Squawk 예외에 0049의 require-concurrent-index-creation과 expiresAt이 있다', () => {
    const schema = readFileSync(new URL('../src/modules/inventory/adapters/db/schema.ts', import.meta.url), 'utf8');
    expect(schema).toMatch(/index\('seat_hold_account_held_idx'\)\s*\.on\(t\.accountId,\s*t\.heldAt\)/);
    const exceptions = JSON.parse(readFileSync(new URL('tools/ci/squawk-exceptions.json', ROOT), 'utf8')) as Record<string, { rules?: string[]; reason?: string; expiresAt?: string }>;
    const entry = exceptions[`services/purchase-svc/migrations/${NAME}`];
    expect(entry, `squawk-exceptions.json의 ${NAME}`).toBeDefined();
    expect(entry!.rules).toContain('require-concurrent-index-creation');
    expect(entry!.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((entry!.reason ?? '').length, '까닭').toBeGreaterThan(0);
  });
});
