// F-05-11-merge ticket-svc 마이그레이션 0025의 정적 검사(감독 결정 D-1 (가): 흡수 계정 판정이 결제자 칸도 보므로 결제자 인덱스를 더한다).
// 계획 docs/review/plans/F-05-11-merge.md '감독 결정 자리' D-1·§5 T10, 구현 리뷰 IR-01·IR-02. 본보기 test/migration-0022.test.ts.
// - IR-02: 인덱스는 data.md §5.1 '후기 자격(ticket)' 줄이 이미 정한 두 칸 ticket (payer_account_id, event_id) 하나로 한다(이름은 ticket_payer_account_idx 그대로).
// - IR-01: 동시 생성(CONCURRENTLY)이 끊겨 INVALID 인덱스가 남으면 IF NOT EXISTS가 다시 돌 때 건너뛴다. 같은 파일에서 DROP INDEX CONCURRENTLY IF EXISTS를
//   먼저, 따로 된 문장으로 둔다. 실행기(@peaket/platform/migrations)는 no-transaction 파일을 '--> statement-breakpoint'로 나눠 문장마다 따로 보내므로
//   (한 문자열에 두 문장을 보내면 PostgreSQL이 암묵 트랜잭션으로 묶어 CONCURRENTLY가 실패한다) 실행기가 읽은 문장 목록으로 본다.
// 실제 적용 결과(pg_indexes·pg_index.indisvalid)는 test-int/account-merge-reads.int.test.ts T7-⑧·IR-01 ②가 본다.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from '@peaket/platform/migrations';
import { describe, expect, test } from 'vitest';

const NAME = '0025_ticket_payer_account_idx.sql';
const FILE = new URL(`../migrations/${NAME}`, import.meta.url);
const DIR = fileURLToPath(new URL('../migrations', import.meta.url));

/** 줄 주석(-- …)을 빼고 공백을 하나로 모은 문장 */
const bare = (statement: string): string =>
  statement
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('F-05-11-merge ticket-svc 마이그레이션 0025', () => {
  test('F-05-11-merge T10-① I-T31 마이그레이션 0025는 ticket(payer_account_id, event_id) 인덱스 ticket_payer_account_idx를 만든다', () => {
    // 파일이 없으면 읽기 오류가 아니라 단언 실패로 끝난다
    expect(existsSync(FILE), `migrations/${NAME}`).toBe(true);
    const text = readFileSync(FILE, 'utf8');
    expect(text).toMatch(/CREATE INDEX (CONCURRENTLY )?IF NOT EXISTS ticket_payer_account_idx/i);
    // IR-02로 좁힘: 첫 칸 payer_account_id, 둘째 칸 event_id, 그뿐
    expect(text).toMatch(/ON (public\.)?ticket \(payer_account_id, event_id\)/i);
  });

  test('F-05-11-merge IR-01 ① I-T31 0025는 트랜잭션 밖 파일이고 DROP INDEX CONCURRENTLY IF EXISTS가 CREATE보다 앞선 따로 된 문장이다', async () => {
    const file = (await readMigrationFiles(DIR)).find((f) => f.name === NAME);
    expect(file?.name, NAME).toBe(NAME);
    expect(file!.noTransaction, '-- peaket:no-transaction 첫 줄').toBe(true);
    const statements = file!.statements.map(bare);
    const dropAt = statements.findIndex((s) => /^DROP INDEX CONCURRENTLY IF EXISTS (public\.)?ticket_payer_account_idx;?$/i.test(s));
    const createAt = statements.findIndex((s) =>
      /^CREATE INDEX CONCURRENTLY IF NOT EXISTS ticket_payer_account_idx ON (public\.)?ticket( USING btree)? \(payer_account_id, event_id\);?$/i.test(s),
    );
    // 두 문장이 각각 홀로 한 문장이어야 찾힌다('--> statement-breakpoint'로 나뉘지 않으면 둘 다 못 찾는다)
    expect({ dropAt: dropAt >= 0, createAt: createAt >= 0 }, JSON.stringify(statements)).toEqual({ dropAt: true, createAt: true });
    expect(dropAt).toBeLessThan(createAt);
  });

  test('F-05-11-merge IR-02 ① I-T31 schema.ts의 ticket_payer_account_idx 선언도 (payerAccountId, eventId) 두 칸이다', () => {
    const schema = readFileSync(new URL('../src/modules/ticket/adapters/db/schema.ts', import.meta.url), 'utf8');
    expect(schema).toMatch(/index\('ticket_payer_account_idx'\)\.on\(\s*t\.payerAccountId\s*,\s*t\.eventId\s*\)/);
  });
});
