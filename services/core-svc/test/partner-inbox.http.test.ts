// 파트너 콘솔 알림함(PI-01~PI-09·PI-11, ADR-0509, SCR-062): 메모리 조립이 공용 계약 사례를 지킨다.
// 같은 사례를 실제 PostgreSQL이 test-int/partner-inbox.int.test.ts에서 돈다. 되돌림·동시 요청·행 보안·권한도 그쪽이 본다.
import { afterEach, describe, expect, test } from 'vitest';
import { partnerInboxCases } from './partner-inbox-contract.js';
import { driverOf, memoryStage, type Stage } from './partner-inbox-support.js';

let stage: Stage | undefined;
afterEach(async () => {
  await stage?.svc.close();
  stage = undefined;
});

describe('파트너 알림함(메모리)', () => {
  test('PI-01~PI-11 공용 계약 사례가 비어 있지 않다', () => {
    expect(partnerInboxCases).toHaveLength(26);
  });

  test.each(partnerInboxCases)('$name', async ({ run }) => {
    stage = await memoryStage();
    await run(driverOf(stage));
  });
});
