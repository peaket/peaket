// 서비스가 쓰는 오류 이름 표(src/gen/problem-types.ts)가 계약의 목록(openapi x-peaket-problem-types)과 같은지 본다
// (docs/api/guidelines.md §2 '한 type은 언제나 같은 상태 코드와 같은 title', ADR-0723 결정 1).
// 서비스 코드가 목록에 있는 이름만 쓰고 상태 코드·제목을 따로 적지 않는 것은 형 검사(ProblemType)와 린트(peaket-service/no-handmade-problem)가 막는다.
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { PROBLEM_TYPE_BASE, PROBLEM_TYPES } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface ProblemTypeList {
  base: string;
  types: Record<string, { status: number; title: string }>;
}

test('PRF192 ADR0723_서비스의오류이름표는_계약의목록과같다', async () => {
  const { readContract } = await import(`${ROOT.replace(/\\/g, '/')}tools/ci/service-openapi.mjs`);
  const contract = (readContract(ROOT) as { 'x-peaket-problem-types': ProblemTypeList })['x-peaket-problem-types'];
  expect(Object.keys(contract.types).length).toBeGreaterThan(700);
  expect(PROBLEM_TYPES).toEqual(contract.types);
  expect(PROBLEM_TYPE_BASE).toBe(contract.base);
  // 정본 openapi 전체를 읽어 몰리는 러너에서 기본 5초를 넘긴다(CI 42529879827)
}, 30_000);
