import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matcherOf, readOperations } from './coverage.mjs';

const TEXT = `
  listThings: {operationId: "listThings",method: "GET",path: "/v1/things",host: "api"},
  getThing: {operationId: "getThing",method: "GET",path: "/v1/things/{thingId}",host: "api"},
  getMine: {operationId: "getMine",method: "GET",path: "/v1/things/mine",host: "api"},
`;

test('요청을 계약의 동작으로 바꾼다: 글자가 정해진 경로가 변수 경로보다 먼저다', () => {
  const match = matcherOf(readOperations(TEXT));
  assert.equal(match({ method: 'GET', path: '/v1/things/mine' }), 'getMine');
  assert.equal(match({ method: 'GET', path: '/v1/things/42' }), 'getThing');
  assert.equal(match({ method: 'GET', path: '/v1/things' }), 'listThings');
  assert.equal(match({ method: 'POST', path: '/v1/things' }), undefined);
  assert.equal(match({ method: 'GET', path: '/v1/things/42/more' }), undefined);
});
