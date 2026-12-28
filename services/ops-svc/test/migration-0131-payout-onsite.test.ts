// ops 0131·0132: 지급 묶음 승인의 결제 상점에 매표소 단말기(ONSITE)를 더한다(정적, ADR-0648, BX-T11). 실제 적용과 트리거는 test-int/payout-approval-shared.int.test.ts 쪽에서 본다.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const sql = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8').replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ');

describe('ops 0131 지급 승인의 결제 상점', () => {
  // 공용 표에 쓴 행을 0069의 트리거가 옛 표에도 쓴다. 한쪽만 넓히면 ONSITE 승인 요청이 옛 표의 검사에 걸린다
  test.each(['payout_approval', 'payout_batch_approval'])('BX-T11 ⑯ %s가 ONSITE를 받고 옛 줄은 0132가 검증한다', (table) => {
    expect(sql('0131_payout_onsite_pg_store.sql')).toContain(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_pg_store_check, ADD CONSTRAINT ${table}_pg_store_check CHECK (pg_store IN ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;`);
    expect(sql('0132_payout_onsite_pg_store_validate.sql')).toContain(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${table}_pg_store_check;`);
  });
});
