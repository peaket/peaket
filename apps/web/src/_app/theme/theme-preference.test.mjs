import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const scriptUrl = new URL('../../../public/theme-preference.js', import.meta.url);
const sriUrl = new URL('./theme-preference-sri.ts', import.meta.url);
const rootDocument = readFileSync(new URL('../layouts/RootDocument.tsx', import.meta.url), 'utf8');
const script = readFileSync(scriptUrl, 'utf8');

function runScript({ stored = null, scheme = 'light', dark = false } = {}) {
  const listeners = [];
  const html = { dataset: { seedUserColorScheme: scheme } };
  const media = { matches: dark, addEventListener: (_type, fn) => listeners.push(fn) };
  const window = { localStorage: { getItem: () => stored }, matchMedia: () => media };
  runInNewContext(script, { window, document: { documentElement: html } });
  return { html, media, listeners };
}

test('theme-preference.js는 저장한 밝게/어둡게 선택을 첫 그림 전에 색 모드 속성에 입히고, OS 테마가 바뀐 뒤에도 다시 입힌다', () => {
  const dark = runScript({ stored: 'dark', scheme: 'light' });
  assert.equal(dark.html.dataset.seedUserColorScheme, 'dark');
  assert.equal(dark.listeners.length, 1);
  dark.html.dataset.seedUserColorScheme = 'light';
  dark.listeners[0]();
  assert.equal(dark.html.dataset.seedUserColorScheme, 'dark');

  const light = runScript({ stored: 'light', scheme: 'dark' });
  assert.equal(light.html.dataset.seedUserColorScheme, 'light');

  const system = runScript({ stored: null, scheme: 'dark', dark: true });
  assert.equal(system.html.dataset.seedUserColorScheme, 'dark');
  system.html.dataset.seedUserColorScheme = 'light';
  system.listeners[0]();
  assert.equal(system.html.dataset.seedUserColorScheme, 'dark');
});

test('theme-preference.js의 SRI 상수와 루트 문서 태그가 파일 바이트와 같다', () => {
  const source = readFileSync(sriUrl, 'utf8');
  const value = /export const THEME_PREFERENCE_SRI = '([^']*)';/.exec(source)?.[1];
  const want = `sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}`;
  assert.equal(value, want);
  const tag = /<script\b[^>]*src="\/theme-preference\.js"[^>]*>/.exec(rootDocument)?.[0] ?? '';
  assert.ok(tag, '루트 문서에 theme-preference 스크립트 태그가 없다');
  assert.match(tag, /\bnonce=\{nonce\}/);
  assert.match(tag, /\bintegrity=\{THEME_PREFERENCE_SRI\}/);
  assert.match(rootDocument, /import \{ THEME_PREFERENCE_SRI \} from '\.\.\/theme\/theme-preference-sri';/);
  assert.ok(rootDocument.indexOf('/seed-color-mode.js') < rootDocument.indexOf('/theme-preference.js'));
});
