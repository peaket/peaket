// 관제 키보드 시나리오의 모델·배선 시험(F-03-7 T26, FE-T18 자동 몫, WCAG 2.1.4·2.4.11, 시험 먼저).
// 정본: d5 §3.3 '단축키'(한 글자 단축키는 처음에 꺼짐·/me 스위치·입력 칸에 초점이 있으면 동작 0, Space는 리플레이 플레이어에 초점이 있을 때만),
// docs/design/d4 #21·#22(초점 가림·초점 가두기), docs/frontend.md FE-T18.
// 브라우저 세 엔진 완주는 Docker 무대가 필요해 이번 동결 로컬에서 돌리지 않는다(계획 §9). 여기서는 실제 코드 경로와 순수 판정을 본다.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('F-03-7 T26-1 Space는 리플레이 플레이어에 초점이 있고 조작 요소에 있지 않을 때만 재생·정지를 바꾼다', async () => {
  const { replayKeyToggles } = await import('./replay.ts');
  assert.equal(replayKeyToggles({ key: ' ', target: { tagName: 'SECTION' } }), true);
  assert.equal(replayKeyToggles({ key: 'Spacebar', target: { tagName: 'DIV' } }), true);
  for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'BUTTON' }, { tagName: 'A', isContentEditable: false }, { tagName: 'DIV', isContentEditable: true }]) {
    assert.equal(replayKeyToggles({ key: ' ', target }), false, JSON.stringify(target));
  }
  assert.equal(replayKeyToggles({ key: ' ', target: { tagName: 'SECTION' }, isComposing: true }), false, 'IME 조합 중에는 받지 않는다');
  assert.equal(replayKeyToggles({ key: 'Enter', target: { tagName: 'SECTION' } }), false);

  const player = READ('../ui/connected/ReplayPlayer.tsx');
  assert.ok(player.includes('onKeyDown'), '플레이어에 키 처리기가 없다');
  assert.ok(player.includes('aria-keyshortcuts="Space"'), 'Space 단축키를 알리지 않는다');
  assert.ok(player.includes('tabIndex={0}'), '플레이어가 초점을 받지 못한다');
  assert.ok(player.includes('replayKeyToggles'), '조작 요소를 거르지 않는다');
});

test('F-03-7 T26-2 한 글자 단축키 ?는 처음에 꺼져 있고 /me 스위치로 켜며, 입력 칸·선택 상자·편집 영역에 초점이 있으면 동작하지 않는다', () => {
  const layout = READ('../../../app/layout/ConsoleLayout.tsx');
  assert.ok(layout.includes('useUiPrefs((s) => s.singleKey)'), '스위치 값을 읽지 않는다');
  assert.match(layout, /if \(!singleKey\) return;/, '꺼져 있으면 처리기를 걸지 않는다');
  assert.ok(layout.includes("e.key === '?'"), '? 키를 보지 않는다');
  assert.ok(layout.includes("t.closest('input, select, textarea, [contenteditable=\"true\"]')"), '입력 칸을 거르지 않는다');
  assert.ok(layout.includes('t.isContentEditable'), '편집 영역을 거르지 않는다');
  assert.ok(layout.includes('<ShortcutsDialog'), '안내 대화상자를 열지 않는다');
  const dialog = READ('../../../app/layout/ShortcutsDialog.tsx');
  assert.ok(dialog.includes('<kbd className="mono">?</kbd>'));
  assert.ok(dialog.includes('<kbd className="mono">Space</kbd>'));
});

test('F-03-7 T26-3 대화상자 틀은 Tab을 가두고 Esc·바깥 누름으로 닫으며 닫을 때 초점을 돌려준다', () => {
  const overlay = READ('../../../shared/ui/Overlay.tsx');
  assert.ok(overlay.includes("e.key === 'Escape'"), 'Esc로 닫지 않는다');
  assert.ok(overlay.includes("e.key === 'Tab'"), 'Tab을 가두지 않는다');
  assert.ok(overlay.includes('FOCUSABLE'), '초점 받을 요소를 찾지 않는다');
  assert.ok(overlay.includes('e.shiftKey'), 'Shift+Tab을 처리하지 않는다');
  assert.ok(overlay.includes('prev?.focus'), '닫을 때 초점을 돌려주지 않는다');
  assert.ok(overlay.includes('onMouseDown'), '바깥 누름을 처리하지 않는다');
  const autoResume = READ('../../commands/ui/connected/CommandExtras.tsx');
  assert.ok(autoResume.includes('<Overlay'), '자동 조절 복귀 대화상자가 초점을 가두지 않는다');
});
