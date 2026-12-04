// F-05-11-merge ticket-svc 마이그레이션 0025의 정적 검사(감독 결정 D-1 (가): 흡수 계정 판정이 결제자 칸도 보므로 결제자 인덱스를 더한다).
// 계획 docs/review/plans/F-05-11-merge.md '감독 결정 자리' D-1·§5 T10. 본보기 test/migration-0022.test.ts.
// 인덱스 만들기 방식(트랜잭션 안 CREATE INDEX인지 no-transaction 파일의 CONCURRENTLY인지)은 감독 결정이 구현 리뷰에 맡겼으므로 둘 다 받는다.
// 실제 적용 결과(pg_indexes)는 test-int/account-merge-reads.int.test.ts T7-⑧이 본다.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const FILE = new URL('../migrations/0025_ticket_payer_account_idx.sql', import.meta.url);

describe('F-05-11-merge ticket-svc 마이그레이션 0025', () => {
  test('F-05-11-merge T10-① I-T31 마이그레이션 0025는 ticket(payer_account_id …) 인덱스 ticket_payer_account_idx를 만든다', () => {
    // 파일이 없으면 읽기 오류가 아니라 단언 실패로 끝난다
    expect(existsSync(FILE), 'migrations/0025_ticket_payer_account_idx.sql').toBe(true);
    const text = readFileSync(FILE, 'utf8');
    expect(text).toMatch(/CREATE INDEX (CONCURRENTLY )?IF NOT EXISTS ticket_payer_account_idx/i);
    expect(text).toMatch(/ON ticket \(payer_account_id[,)]/i);
  });
});
