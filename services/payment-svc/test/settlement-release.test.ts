// F-06-3 IR-02 L-07: 메모리 저장소의 묶음 풀기가 공용 계약 사례를 지킨다(시험 담당, 2026-12-14).
// 같은 사례를 실제 PostgreSQL 저장소가 test-int/settlement-release-race.int.test.ts에서 돈다. 이미 있는 뜻을 굳히는 시험이라 기준 트리에서 통과한다.
import { describe, expect, test } from 'vitest';
import { MemorySettlementStore } from '../src/modules/settlement/index.js';
import { releaseCases } from './settlement-release-contract.js';

describe('F-06-3 IR-02 묶음 풀기(메모리)', () => {
  test('F-06-3 IR-02 J-T44 ⑧ L-07 공용 계약 사례가 비어 있지 않다', () => {
    expect(releaseCases).toHaveLength(9);
  });

  test.each(releaseCases)('F-06-3 IR-02 J-T44 ⑧ L-07 $name', async ({ run }) => {
    await run(new MemorySettlementStore());
  });
});
