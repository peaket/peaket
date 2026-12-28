// 콘솔의 은행 이름이 정본(packages/validation의 REFUND_BANKS)과 같은지 본다(ADR-0162 결정 5, SCR-049, SCR-065).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { accountText, bankName } from './bank-name.ts';

test('SCR-049 은행 이름은 정본의 코드와 이름 그대로이고, 모르는 코드는 보이지 않는다', () => {
  const source = readFileSync(new URL('../../../../../packages/validation/src/refund-account/index.ts', import.meta.url), 'utf8');
  const banks = [...source.matchAll(/\{ code: '(\d+)', label: '([^']+)' \}/g)].map(([, code, label]) => ({ code, label }));
  assert.ok(banks.length > 20, '정본의 은행 목록을 읽지 못했다');
  for (const { code, label } of banks) assert.equal(bankName(code), label);
  assert.equal(bankName('99'), '은행 확인 필요');
  assert.equal(accountText('020', '1234'), '우리은행 ****1234');
});
