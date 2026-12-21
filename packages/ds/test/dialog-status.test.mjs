// 상태 알림 대화상자 정렬을 소스로 확인한다.
// 정본: docs/design/d2-design-system.md §3.4, docs/design/d5 §3.1.
// 휴대폰 아래 시트에서만 아이콘·제목을 가운데로 모으고, 태블릿·데스크톱은 기본 대화상자 정렬(왼쪽 글·오른쪽 단추)을 따른다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const dialog = read('../src/components/Dialog/Dialog.tsx');
const webModal = read('../src/components/WebShell/WebShellModal.tsx');
const css = read('../src/styles/ds.css');

test('상태 알림 대화상자는 휴대폰 시트에서만 가운데 정렬하고 데스크톱은 기본 대화상자 정렬을 따른다', () => {
  // 공용 대화상자·시트 기본 정렬(왼쪽 글)은 유지한다
  assert.match(css, /\.dialog,\s*\.sheet\s*\{\s*align-items:\s*stretch;\s*text-align:\s*left;/);
  // 가운데 정렬은 768px 미만 시트에만 건다
  assert.match(css, /@media \(max-width: 767\.98px\) \{\s*\.sheet\.is-status \{\s*text-align: center;/);
  assert.match(css, /@media \(max-width: 767\.98px\) \{[\s\S]*?\.sheet\.is-status > \.state-icon \{\s*align-self: center;/);
  assert.match(css, /@media \(max-width: 767\.98px\) \{[\s\S]*?\.sheet\.is-status > \.dialog-title \{\s*text-align: center;/);
  // 데스크톱 대화상자를 가운데로 모으거나 단추를 강제로 늘리지 않는다
  assert.doesNotMatch(css, /\.dialog\.is-status/);
  assert.doesNotMatch(css, /is-status-actions/);
  // 아이콘은 과하게 키우지 않고 기본 크기(56px)를 쓴다
  assert.match(dialog, /const iconSize = iconPlacement === 'inline' \? 44 : 56;/);
  assert.match(dialog, /const center = align === 'center' \|\| \(align === undefined && Boolean\(icon\) && iconPlacement === 'stack'\)/);
  assert.match(dialog, /center && 'is-status'/);
  assert.doesNotMatch(dialog, /is-status-actions/);
  assert.match(webModal, /const centered = align === "center" \|\| \(align === undefined && Boolean\(icon\) && eyebrow == null\)/);
  assert.match(webModal, /centered && "is-status"/);
  assert.match(webModal, /style=\{\{ width: 56, height: 56/);
  assert.doesNotMatch(webModal, /is-status-actions/);
});
