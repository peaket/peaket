import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matcherOf, pathsIn, readOperations } from './coverage.mjs';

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

test('상수에 앞부분을 두고 이어 붙인 주소도 찾는다', () => {
  assert.deepEqual(pathsIn("const LIST_URL = '/v1/things';\nfetch(LIST_URL);\nfetch(`${LIST_URL}/${encodeURIComponent(id)}`);"), ['/v1/things', '/v1/things/${encodeURIComponent(id)}']);
  assert.deepEqual(pathsIn("const BASE: string = '/v1/things'; call(BASE + '/' + id); call(BASE + '/mine');"), ['/v1/things', '/v1/things/{}', '/v1/things/mine']);
  assert.deepEqual(pathsIn('const other = 1; `${other}/v2`'), []);
});
