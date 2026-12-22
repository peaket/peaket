// 공연 화면 시험의 서버 대역이 계약과 같은 꼴인가(계획 FEAT-partner-event-truth-2026-12-23 §5). 대역이 계약과 다르면 화면 시험이 틀린 서버에 맞춰진다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractOf } from './render.test.auth.mjs';
import { detailOf, draftOf, layoutOf } from './render.test.event.mjs';
import { CREW, FAN, NO_SAND, policyServer, PRESALE, REFUND } from './render.test.policy.mjs';

for (const [n, name, value] of [
  ['①', 'PartnerProductionDetail', detailOf()],
  ['②', 'PartnerProductionDetail', draftOf()],
  ['③', 'SeatMapLayout', layoutOf()],
  ['④', 'SaleEligibilityListPage', { items: [FAN, CREW] }],
  ['⑤', 'SalePolicyDocument', { rules: [PRESALE, NO_SAND, REFUND], version: 7, pending: false }],
  ['⑥', 'SalePolicyPut', { rules: [PRESALE, NO_SAND, REFUND] }],
]) {
  test(`ET 준비 ${n} 대역의 ${name}이(가) 계약과 같다`, async () => {
    (await contractOf(name)).parse(value);
  });
}

test('ET 준비 ⑦ 판매 정책 서버 대역은 판이 다르면 412, 모르는 등급이면 422(규칙 차례·경로·코드), 맞으면 새 판을 준다', async () => {
  const { db, routes } = policyServer();
  const put = async (rules, version) => routes[Object.keys(routes).find((k) => k.startsWith('PUT'))]({ body: JSON.stringify({ rules }), headers: { 'if-match': `"${version}"` } });
  assert.equal((await put([REFUND], 6)).status, 412);
  const refused = await put([REFUND, { ...NO_SAND, rule: { ...NO_SAND.rule, if: { fact: 'grade', eq: 'A' } } }], 7);
  const problem = await refused.json();
  assert.deepEqual([refused.status, problem.errors], [422, [{ rule: 1, path: '/rule/if/eq', code: 'UNKNOWN_GRADE' }]]);
  (await contractOf('PutPartnerSalePolicy422')).parse(problem);
  const saved = await put([REFUND, NO_SAND], 7);
  assert.deepEqual([saved.status, await saved.json(), db.saves.length], [200, { version: 8, pending: false }, 1]);
});
