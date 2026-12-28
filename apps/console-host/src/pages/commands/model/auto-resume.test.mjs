// 자동 조절 복귀 확인 시험(F-03-7 T6, C-T31 ③, 시험 먼저).
// 정본: docs/features/control-tower.md §6의 6(입력 없음이 풀린 뒤 확인해야 자동 증액), C-T31 ③.
// 서버 확인 경로가 없어, 화면은 눌리지 않는 [확인] 대신 명령 1로 목표를 정하는 길을 연다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

test('F-03-7 T6 C-T31 ③-1 입력 없음이 풀려 정상·일시정지로 돌아오면 복귀 안내가 열리고, 그 밖에는 열리지 않는다', async () => {
  const { shouldPromptResume } = await import('./auto-resume.ts');
  assert.equal(shouldPromptResume('no-input', 'ok'), true);
  assert.equal(shouldPromptResume('no-input', 'paused'), true);
  assert.equal(shouldPromptResume('no-input', 'no-input'), false);
  assert.equal(shouldPromptResume('no-input', 'unknown'), false);
  assert.equal(shouldPromptResume('ok', 'no-input'), false);
  assert.equal(shouldPromptResume('paused', 'no-input'), false);
  assert.equal(shouldPromptResume('unknown', 'ok'), false);
});

test('F-03-7 T6 C-T31 ③-2 안내 창에는 눌리지 않는 단추가 없고, 목표를 정할 수 있는 사람에게만 명령 1로 가는 단추가 있다', async () => {
  const { createElement } = await import('react');
  const { renderToString } = await import('react-dom/server');
  const { AutoResumeDialog } = await import('../ui/connected/CommandExtras.tsx');
  const draw = (onSetTarget) => renderToString(createElement(AutoResumeDialog, { onSetTarget, onClose: () => undefined }));
  const mine = draw(() => undefined);
  assert.ok(textOf(mine).includes('저절로 다시 오르지 않습니다'));
  assert.ok(textOf(mine).includes('동시 입장 목표 정하기'));
  assert.doesNotMatch(mine, /\sdisabled/);
  assert.equal(textOf(draw(null)).includes('동시 입장 목표 정하기'), false);
});
