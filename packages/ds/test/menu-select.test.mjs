// MenuSelect(목록 상자 선택 UI)가 키보드·포커스·목록 역할과 디자인 시스템 메뉴 모양을 쓰는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const component = readFileSync(new URL('../src/components/MenuSelect/MenuSelect.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles/ds.css', import.meta.url), 'utf8');

test('DS-MENUSELECT ① 트리거와 목록은 combobox·listbox·option 역할과 aria 상태를 갖춘다', () => {
  assert.match(component, /role="combobox"/);
  assert.match(component, /aria-haspopup="listbox"/);
  assert.match(component, /aria-expanded=\{open\}/);
  assert.match(component, /aria-activedescendant=\{activeId\}/);
  assert.match(component, /role="listbox"/);
  assert.match(component, /role="option"/);
  assert.match(component, /aria-selected=\{o\.value === current\}/);
  assert.match(component, /aria-disabled=\{o\.disabled \|\| undefined\}/);
});

test('DS-MENUSELECT ② 키보드로 열고 닫고 옮기고 고른다', () => {
  for (const key of ["'ArrowDown'", "'ArrowUp'", "'Home'", "'End'", "'Enter'", "'Escape'", "'Tab'"]) {
    assert.ok(component.includes(key), `${key} 키 처리가 없다`);
  }
  assert.match(component, /e\.stopPropagation\(\)/);
  assert.match(component, /triggerRef\.current\?\.focus\(\)/);
});

test('DS-MENUSELECT ③ 목록은 화면 최상위 층에 포털로 띄우고 화면 밖 누르기·스크롤·크기 변화에 맞춘다', () => {
  assert.match(component, /createPortal\(/);
  assert.match(component, /getBoundingClientRect\(\)/);
  assert.match(component, /addEventListener\('scroll', measure, true\)/);
  assert.match(component, /addEventListener\('pointerdown', onPointerDown, true\)/);
  assert.match(component, /className="menu fixed z-\[1000\]"/);
});

test('DS-MENUSELECT ④ .input-group 안의 버튼 트리거와 .menu-item 목록을 기존 키트 모양으로 그린다', () => {
  assert.match(css, /\.input-group > button\[role="combobox"\]/);
  assert.match(css, /:is\(input, select, button\[role="combobox"\]\):focus-visible/);
  assert.match(component, /'menu-item'/);
});

test('DS-MENUSELECT ⑤ 목록은 안쪽 버튼이 아니라 보이는 입력 상자의 왼쪽·너비에 맞춘다', () => {
  assert.match(component, /boxRef\.current \?\? triggerRef\.current/);
  assert.match(component, /ref=\{boxRef\}/);
  assert.match(component, /minWidth: pos\.width/);
});
