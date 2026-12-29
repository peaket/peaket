// 로딩 표시와 선택 조작(스위치·체크·라디오·세그먼트·칩)의 움직임, 예매 줄 hover 공통화를 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const kit = readFileSync(new URL('../src/styles/kit.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ds = readFileSync(new URL('../src/styles/ds.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const flat = (css) => css.replace(/\s+/g, ' ');

test('로딩 스피너와 불확정 진행 막대가 움직이고, 움직임 줄이기 설정에서는 멈춘다', () => {
  assert.match(kit, /\.spinner\{[^}]*animation:pk-spin \.8s linear infinite/);
  assert.match(kit, /@keyframes pk-spin\{to\{transform:rotate\(360deg\)\}\}/);
  assert.match(kit, /\.progress\.indet>span\{[^}]*animation:pk-indet 1\.4s ease-in-out infinite/);
  assert.match(kit, /@keyframes pk-indet\{from\{transform:translateX\(-110%\)\}to\{transform:translateX\(160%\)\}\}/);
  assert.match(kit, /@media \(prefers-reduced-motion:reduce\)\{[^}]*\{animation:none\}/);
  const reduced = flat(kit).slice(flat(kit).indexOf('@media (prefers-reduced-motion:reduce)'));
  assert.ok(reduced.includes('.cb,.rd,.sw,.btn,.icon-btn,.chip,.tab,.seg-item{transition:none}'));
});

test('스위치 손잡이는 위치가 움직이고, 체크·라디오·세그먼트·칩 상태도 전환된다', () => {
  assert.match(kit, /\.sw\{[^}]*background-position:0 50%[^}]*transition:background-color [^}]*background-position/);
  assert.match(kit, /\.sw:checked\{[^}]*background-position:100% 50%/);
  assert.match(kit, /\.cb\{[^}]*transition:border-color [^}]*background-size/);
  assert.match(kit, /\.rd:checked\{[^}]*background-color:var\(--primary\)/);
  assert.match(kit, /\.seg-item\{[^}]*transition:background-color/);
  assert.match(kit, /\.chip\{[^}]*transition:background-color/);
  assert.match(kit, /\.tab\{[^}]*transition:color/);
});

test('예매 줄(.booking-bar)도 기본 머리(.wh)와 같은 hover·색 전환 반응을 쓴다', () => {
  const css = flat(ds);
  assert.match(css, /\.pk :is\(\.wh, \.booking-bar\) :is\(\.btn, \.icon-btn, \.acct, \.logo\)/);
  assert.match(css, /\.pk :is\(\.wh, \.booking-bar\) \.icon-btn:hover:not\(:disabled, \[aria-disabled="true"\]\), \.pk :is\(\.wh, \.booking-bar\) \.btn:hover/);
  assert.match(css, /\.pk :is\(\.wh, \.booking-bar\) \.acct:hover/);
  assert.match(css, /\.pk :is\(\.wh, \.booking-bar\) \.icon-btn:hover \.ic/);
});
