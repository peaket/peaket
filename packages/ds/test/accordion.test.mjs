// 아코디언 모션(키트 .acc-panel): 닫힘 0fr→열림 1fr 그리드 행 전환과 움직임 줄이기 해제를 정적으로 막는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const css = strip(readFileSync(new URL('../src/styles/kit.css', import.meta.url), 'utf8'));

test('DS-ACC ① .acc-panel은 0fr↔1fr 그리드 행과 투명도·보이기 전환으로 접고 펼친다', () => {
  const closed = /\.acc-panel\{([^}]*)\}/.exec(css);
  assert.ok(closed, '.acc-panel 규칙이 없다');
  assert.match(closed[1], /display:grid/);
  assert.match(closed[1], /grid-template-rows:0fr/);
  assert.match(closed[1], /visibility:hidden/);
  assert.match(closed[1], /transition:[^;]*grid-template-rows/);
  const open = /\.acc-panel\.is-open\{([^}]*)\}/.exec(css);
  assert.ok(open, '.acc-panel.is-open 규칙이 없다');
  assert.match(open[1], /grid-template-rows:1fr/);
  assert.match(open[1], /visibility:visible/);
  const inner = /\.acc-panel-inner\{([^}]*)\}/.exec(css);
  assert.ok(inner, '.acc-panel-inner 규칙이 없다(높이 0으로 접을 안쪽 상자)');
  assert.match(inner[1], /min-height:0/);
  assert.match(inner[1], /overflow:hidden/);
});

test('DS-ACC ② 움직임 줄이기 설정에서는 아코디언 전환을 끈다', () => {
  const media = /@media \(prefers-reduced-motion:reduce\)\{.*?\.acc-panel,\.acc-panel\.is-open\{transition:none/.exec(css.replace(/\s+/g, ' '));
  assert.ok(media, 'prefers-reduced-motion 해제 블록이 없다');
});
