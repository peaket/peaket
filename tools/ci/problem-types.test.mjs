// 오류 이름 생성기(ADR-0723 결정 1·8)의 시험
import assert from 'node:assert/strict';
import test from 'node:test';
import { outputsOf, problemTypesOf } from './problem-types.mjs';

const spec = (types, paths = {}) => ({ 'x-peaket-problem-types': { base: 'https://peaket.example/problems/', types }, paths });

test('ADR-0723 목록을 이름순 표로 만들고 글의 따옴표를 지킨다', () => {
  const module = outputsOf(spec({ 'sold-out': { status: 410, title: '매진되었습니다' }, 'a-b': { status: 409, title: "'가'를 먼저" } })).get('packages/platform/src/gen/problem-types.ts');
  assert.match(module, /'a-b': \{ status: 409, title: '\\'가\\'를 먼저' \},\n {2}'sold-out': \{ status: 410, title: '매진되었습니다' \},/);
});

test('ADR-0723 문서는 상태 코드마다 나누고 응답 설명에 이름을 적은 작업을 싣는다', () => {
  const paths = { '/v1/orders': { post: { operationId: 'createOrder', responses: { 200: { description: 'sold-out이 아니다' }, 410: { description: '매진(sold-out)' } } } } };
  const doc = outputsOf(spec({ 'sold-out': { status: 410, title: '매진되었습니다' }, 'not-used': { status: 409, title: '안 씀' } }, paths)).get('docs/api/problem-types.md');
  assert.match(doc, /## 409[\s\S]*\| `not-used` \| 안 씀 \| - \|[\s\S]*## 410[\s\S]*\| `sold-out` \| 매진되었습니다 \| `createOrder` \|/);
});

for (const [what, types, error] of [
  ['케밥이 아닌 이름', { Sold_Out: { status: 410, title: '매진' } }, /케밥/],
  ['오류가 아닌 상태', { 'sold-out': { status: 200, title: '매진' } }, /4xx·5xx/],
  ['빈 제목', { 'sold-out': { status: 410, title: '' } }, /제목/],
]) {
  test(`ADR-0723 ${what}은 만들지 않는다`, () => assert.throws(() => problemTypesOf(spec(types)), error));
}
