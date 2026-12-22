// 파트너 긴급 공지(UN-01~UN-06·UN-11, ADR-0518, SCR-062): 메모리 조립이 공용 계약 사례를 지킨다.
// 같은 사례를 실제 PostgreSQL이 test-int/partner-urgent-notice.int.test.ts에서 돈다. 동시 요청·반쪽 실패·지표·마이그레이션도 그쪽이 본다.
import { afterEach, describe, expect, test } from 'vitest';
import { memoryStage, type Stage } from './partner-inbox-support.js';
import { urgentCases } from './partner-urgent-notice-contract.js';
import { urgentDriverOf } from './partner-urgent-notice-support.js';

let stage: Stage | undefined;
afterEach(async () => {
  await stage?.svc.close();
  stage = undefined;
});

describe('파트너 긴급 공지(메모리)', () => {
  test('UN-01~UN-11 공용 계약 사례가 비어 있지 않다', () => {
    expect(urgentCases).toHaveLength(21);
  });

  test.each(urgentCases)('$name', async ({ run }) => {
    stage = await memoryStage();
    await run(urgentDriverOf(stage));
  });
});
