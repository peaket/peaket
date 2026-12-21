// 등록 정보 고치기의 이미지 올리기(ADR-0507 결정 4, ADR-0257 결정 4, 계획 WI-18). 올리기는 등록 화면과 같은 함수를 쓰고, 이미 있는 장수만 더 안다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detailSlotsLeft } from './edit-images.ts';
import * as upload from './image-upload.ts';
import { placePicked, runUploads } from './images.ts';

const have = (details, poster = true) => [...(poster ? [{ kind: 'POSTER' }] : []), ...Array.from({ length: details }, () => ({ kind: 'DETAIL' }))];
const row = (key, kind = 'DETAIL') => ({ key, kind, alt: key });
const fileOf = (key) => ({ name: key });

test('WI-18 ① 남은 상세 장수는 10에서 올라간 상세 수를 뺀 값이고 포스터는 세지 않는다', () => {
  assert.deepEqual([[0, false], [0, true], [3, true], [9, false], [10, true], [11, true]].map(([n, p]) => detailSlotsLeft(have(n, p))), [10, 10, 7, 1, 0, 0]);
});

test('WI-18 ② 새로 고르는 상세는 남은 장수까지만 놓고 나머지는 넘친 수로 알린다. 포스터는 상세가 꽉 차도 고른다', () => {
  let n = 0;
  const key = () => `n${++n}`;
  assert.deepEqual(placePicked([], 'DETAIL', 3, key, 2), { list: [{ key: 'n1', kind: 'DETAIL', alt: '' }, { key: 'n2', kind: 'DETAIL', alt: '' }], assigned: ['n1', 'n2'], overflow: 1 });
  // 이미 고른 줄도 남은 장수에 든다
  assert.deepEqual(placePicked([row('a')], 'DETAIL', 2, () => 'b', 2), { list: [row('a'), { key: 'b', kind: 'DETAIL', alt: '' }], assigned: ['b'], overflow: 1 });
  assert.deepEqual(placePicked([], 'DETAIL', 1, key, 0), { list: [], assigned: [], overflow: 1 });
  assert.deepEqual(placePicked([], 'POSTER', 1, () => 'p', 0), { list: [{ key: 'p', kind: 'POSTER', alt: '' }], assigned: ['p'], overflow: 0 });
});

/** 서버 흉내(짝: openapi createPartnerProductionImage): 상세를 order 자리에 넣고, 포스터는 바꾼다 */
function server(details, fail = new Set()) {
  const orders = [];
  const send = async (_id, item, file) => {
    if (fail.has(file.name)) throw { status: 500, type: 'about:blank', extensions: {} };
    orders.push([file.name, item.order]);
    if (item.kind === 'DETAIL') details.splice(item.order, 0, file.name);
  };
  return { details, orders, send, fail };
}
const run = (s, images, o = {}) => runUploads({ load: async () => upload, productionId: 'P1', images, fileOf, send: s.send, detailBase: 3, ...o });

test('WI-18 ③ 상세의 order는 이미 있는 장수 뒤에서 이어지고 포스터에는 order가 없다', async () => {
  const s = server(['x', 'y', 'z']);
  const out = await run(s, [row('a'), row('p', 'POSTER'), row('b')]);
  assert.deepEqual(s.orders, [['p', undefined], ['a', 3], ['b', 4]]);
  assert.deepEqual(s.details, ['x', 'y', 'z', 'a', 'b']);
  assert.deepEqual(out.map((r) => [r.key, r.status]), [['p', 'done'], ['a', 'done'], ['b', 'done']]);
});

test('WI-18 ④ 앞 장이 실패한 뒤 [다시 올리기]해도 이미 있던 장 뒤에서 고른 차례대로 놓인다', async () => {
  const s = server(['x', 'y', 'z'], new Set(['a']));
  const images = [row('a'), row('b')];
  await run(s, images);
  assert.deepEqual(s.details, ['x', 'y', 'z', 'b']);
  s.fail.clear();
  await run(s, images, { only: ['a'], done: ['b'] });
  assert.deepEqual(s.details, ['x', 'y', 'z', 'a', 'b']);
});
