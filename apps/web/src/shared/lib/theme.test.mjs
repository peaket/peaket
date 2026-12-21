import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { themeFromScheme, readStoredTheme, currentTheme, writeThemeMode, THEME_STORAGE_KEY, THEME_EVENT } from './theme.ts';

test('테마 선택은 저장값과 운영체제 값 가운데 저장된 선택을 먼저 쓰고, 없으면 현재 색 모드를 따른다', () => {
  assert.equal(themeFromScheme('dark'), 'dark');
  assert.equal(themeFromScheme('light'), 'light');
  assert.equal(themeFromScheme(undefined), 'light');
  assert.equal(themeFromScheme('weird', 'dark'), 'dark');
  assert.equal(readStoredTheme({ getItem: () => 'dark' }), 'dark');
  assert.equal(readStoredTheme({ getItem: () => 'light' }), 'light');
  assert.equal(readStoredTheme({ getItem: () => 'other' }), null);
  assert.equal(readStoredTheme({ getItem: () => { throw new Error('blocked'); } }), null);
  assert.equal(readStoredTheme(null), null);
});

test('테마를 바꾸면 html의 색 모드 속성·저장소·다른 컴포넌트 알림이 함께 바뀐다', () => {
  const events = [];
  const stored = new Map();
  globalThis.document = { documentElement: { dataset: { seedUserColorScheme: 'light' } } };
  globalThis.window = {
    localStorage: { setItem: (k, v) => stored.set(k, v) },
    dispatchEvent: (e) => events.push(e.type),
  };
  assert.equal(currentTheme(), 'light');
  writeThemeMode('dark');
  assert.equal(globalThis.document.documentElement.dataset.seedUserColorScheme, 'dark');
  assert.equal(stored.get(THEME_STORAGE_KEY), 'dark');
  assert.deepEqual(events, [THEME_EVENT]);
  assert.equal(currentTheme(), 'dark');
  delete globalThis.document;
  delete globalThis.window;
});

test('푸터 다크 모드 스위치는 언어 메뉴 바로 아래에 있고 AppShell이 실제 테마와 저장 동작을 넘긴다', () => {
  const footer = readFileSync(new URL('../../../../../packages/ds/src/components/WebShell/WebFooter.tsx', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../../../../../packages/ds/src/components/WebShell/WebShell.tsx', import.meta.url), 'utf8');
  const appShell = readFileSync(new URL('../../widgets/app-shell/AppShell.tsx', import.meta.url), 'utf8');
  const locale = footer.indexOf('<LocaleLinks');
  const toggle = footer.indexOf('role="switch"');
  assert.ok(locale >= 0 && toggle > locale, '다크 모드 스위치는 언어 메뉴 뒤에 있어야 한다');
  assert.match(footer, /onChange=\{onToggleTheme\}/);
  assert.match(footer, /checked=\{theme === "dark"\}/);
  assert.match(shell, /theme=\{theme\}/);
  assert.match(shell, /onToggleTheme=\{onToggleTheme\}/);
  assert.match(appShell, /useThemeMode\(\)/);
  assert.match(appShell, /onToggleTheme=\{toggleTheme\}/);
});
