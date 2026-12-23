// BAT-615 리뷰 2 RV-14: 0033이 `idempotency_record_operation_check`를 drop/re-add하면서 BAT-425(0032)가 더한
// `SHOP_CANCEL_REFUND_ACCOUNT`를 빠뜨리면 굿즈 지연 환급 계좌 다시 받기 경로의 멱등 기록 INSERT가 23514로 500이 된다.
// 0033은 그때의 목록을 지키고, 지금 스키마(`schema.ts`의 `idempotencyRecord`)와는 마지막으로 CHECK를 다시 만든
// 마이그레이션(현재 0093)이 같은지 본다. 뒤 마이그레이션이 앞 목록을 빠뜨리지 않는지도 함께 본다.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

/** 한 줄에서 작은따옴표로 감싼 작업 이름만 고른다 */
const operationsIn = (line: string): string[] => [...line.matchAll(/'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]!);

/** 마이그레이션에서 멱등 작업 CHECK의 ADD CONSTRAINT 줄을 찾는다 */
const checkLine = (sql: string): string => {
  const line = sql.split('\n').find((l) => l.includes('ADD CONSTRAINT "idempotency_record_operation_check"'));
  if (!line) throw new Error('idempotency_record_operation_check ADD CONSTRAINT 줄이 없다');
  return line;
};

const sql32 = read('migrations/0032_merch_refund_replaces.sql');
const sql33 = read('migrations/0033_promoter_contract.sql');
const schema = read('src/modules/catalog/adapters/db/schema.ts');
const schemaStart = schema.indexOf('export const idempotencyRecord = idempotencyRecordTable([');
const schemaEnd = schema.indexOf(']);', schemaStart);
const schemaOps = operationsIn(schema.slice(schemaStart, schemaEnd));
const ops32 = operationsIn(checkLine(sql32));
const ops33 = operationsIn(checkLine(sql33));
/** 지금까지 마이그레이션 가운데 멱등 작업 CHECK를 마지막으로 다시 만든 파일의 목록 */
const latestCheckFile = readdirSync(join(ROOT, 'migrations'))
  .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  .sort()
  .reverse()
  .find((name) => read(`migrations/${name}`).includes('ADD CONSTRAINT "idempotency_record_operation_check"'));
if (!latestCheckFile) throw new Error('멱등 작업 CHECK를 만드는 마이그레이션이 없다');
const latestOps = operationsIn(checkLine(read(`migrations/${latestCheckFile}`)));

describe('BAT-615 promoter_contract 마이그레이션', () => {
  test('스키마의 멱등 작업 목록에 BAT-425 환급 계좌 작업이 있다', () => {
    expect(schemaStart).toBeGreaterThanOrEqual(0);
    expect(schemaEnd).toBeGreaterThan(schemaStart);
    expect(schemaOps).toContain('SHOP_CANCEL_REFUND_ACCOUNT');
  });

  test('마지막으로 CHECK를 다시 만든 마이그레이션의 작업 목록이 스키마와 같다(RV-14)', () => {
    // 0093(상품 만들기 멱등 작업, ADR-0525 결정 5)이 마지막으로 다시 만들었다. 0072(후기 쓰기·신고)의 작업 열일곱에 하나를 더했다
    expect(latestCheckFile).toBe('0093_partner_product_idempotency.sql');
    expect(latestOps).toEqual(schemaOps);
  });

  test('뒤 마이그레이션은 0033이 담은 작업을 빠뜨리지 않는다(RV-14)', () => {
    expect(ops33).toEqual(expect.arrayContaining(ops32));
    expect(latestOps).toEqual(expect.arrayContaining(ops33));
  });
});
