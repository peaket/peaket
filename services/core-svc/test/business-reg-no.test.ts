// 사업자등록번호의 저장 꼴(ADR-0656). 자릿수는 받는 층이 400으로 거절하고(ops-promoter.http.test.ts), 검산은 하지 않는다.
import { expect, test } from 'vitest';
import { formatBusinessRegNo } from '../src/modules/catalog/domain/seller-profile.js';

test.each([
  ['123-45-67890', '123-45-67890'],
  ['1234567890', '123-45-67890'],
  ['123-4567890', '123-45-67890'],
  ['0000000000', '000-00-00000'],
])('J-T29 ①_ADR-0656_%s는 %s로 맞춘다', (value, stored) => {
  expect(formatBusinessRegNo(value)).toBe(stored);
});
