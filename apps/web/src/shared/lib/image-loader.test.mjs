// 파생본 주소(docs/frontend.md §5.14.1, ADR-0257 결정 3). 원본보다 넓은 파생본은 만들지 않으므로, 없는 파일을 부르면 그림이 깨진다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { derivativeSrcSet, derivativeUrl } from './image-loader.ts';

const BASE = 'https://img.peaket.example/production/a';
const widths = (srcSet) => srcSet.split(', ').map((s) => s.split(' ')[1]);

test('SCR-002 그림마다 만들어진 폭까지만 부른다', () => {
  assert.deepEqual(widths(derivativeSrcSet(BASE, 'avif', 640)), ['320w', '640w']);
  assert.deepEqual(widths(derivativeSrcSet(BASE, 'avif', 960)), ['320w', '640w', '960w']);
  assert.deepEqual(widths(derivativeSrcSet(BASE, 'webp', 1280)), ['320w', '640w', '960w', '1280w']);
  assert.equal(derivativeUrl(BASE, 960, 'webp', 640), `${BASE}/640.webp`);
  assert.equal(derivativeUrl(BASE, 1280, 'webp', 960), `${BASE}/960.webp`);
  assert.equal(derivativeUrl(`${BASE}/`, 700, 'avif', 1280), `${BASE}/960.avif`);
});

test('SCR-002 만들어진 폭을 모르면 모든 그림에 있는 폭까지만 부른다', () => {
  assert.deepEqual(widths(derivativeSrcSet(BASE, 'webp')), ['320w', '640w']);
  assert.equal(derivativeUrl(BASE, 1280, 'webp'), `${BASE}/640.webp`);
});
