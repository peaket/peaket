// 관제 콘솔 헤더의 다크/화이트 모드 전환 버튼 배선을 소스로 확인한다(SCR-029·028 공통 셸).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const layout = read('./ConsoleLayout.tsx');
const shell = read('../../../../../packages/ds/src/components/ConsoleShell/ConsoleShell.tsx');
const icons = read('../../../../../packages/ds/src/icons/index.tsx');
const kit = read('../../../../../packages/ds/src/styles/kit.css');

test('관제 콘솔 헤더는 지금 테마에 따라 다크/화이트 전환 버튼을 보이고 누르면 설정을 바꾼다', () => {
  assert.match(layout, /setTheme\(next\)/);
  assert.match(layout, /theme=\{theme\}/);
  assert.match(layout, /onToggleTheme=\{toggleTheme\}/);
  assert.match(shell, /aria-label=\{props\.theme === 'dark' \? '화이트 모드로 전환' : '다크 모드로 전환'\}/);
  assert.match(shell, /props\.theme === 'dark' \? 'sun' : 'moon'/);
  assert.match(shell, /\{themeToggle\}/);
  assert.match(icons, /'sun', 'moon'/);
  assert.match(kit, /\.ic-moon\{--i:url/);
});
