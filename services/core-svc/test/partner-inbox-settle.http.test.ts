// 정산·회차 취소 판정 알림(PS-01~PS-06·PS-11·PS-12, ADR-0517, SCR-062): 메모리 조립이 공용 계약 사례를 지킨다.
// 같은 사례를 실제 PostgreSQL이 test-int/partner-inbox-settle.int.test.ts에서 돈다. 동시 요청·일시 장애·마이그레이션·시작 조립도 그쪽이 본다.
import { afterEach, describe, expect, test } from 'vitest';
import { memoryStage, type Stage } from './partner-inbox-support.js';
import { settleCases } from './partner-inbox-settle-contract.js';
import { settleDriverOf } from './partner-inbox-settle-support.js';

let stage: Stage | undefined;
afterEach(async () => {
  await stage?.svc.close();
  stage = undefined;
});

describe('정산·회차 취소 판정 알림(메모리)', () => {
  test('PS-01~PS-12 공용 계약 사례가 비어 있지 않다', () => {
    expect(settleCases).toHaveLength(18);
  });

  test.each(settleCases)('$name', async ({ run }) => {
    stage = await memoryStage();
    await run(settleDriverOf(stage));
  });
});
