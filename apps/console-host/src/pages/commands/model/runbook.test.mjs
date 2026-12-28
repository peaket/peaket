// 런북 CLI 한 줄 시험(F-03-7 T20, C-T7 ③). 줄은 서버가 만든다(CommandState.runbookCommand, ops-svc runbook-command-line.ts). 화면은 그대로 보이고 복사하게 한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';
import { C1, E, commandState } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const LINE = `peaket-runbook draft sale-pause --event ${E} --reason "결제사 지연" --command-id ${C1} --out runbook-${C1}.json`;

test('F-03-7 T20 C-T7 ③ FAILED 명령은 서버가 채운 런북 한 줄을 고치지 않고 [복사]와 함께 보이고, 서버가 주지 않으면 화면이 지어내지 않는다', async () => {
  const { createElement } = await import('react');
  const { renderToString } = await import('react-dom/server');
  const { MemoryRouter } = await import('../../dashboard/ui/board.test.app.mjs');
  const { CommandCard } = await import('../ui/connected/CommandCard.tsx');
  const { commandCardState } = await import('./card-state.ts');
  const noop = () => undefined;
  const draw = (detail) => renderToString(createElement(MemoryRouter, null, createElement(CommandCard, { detail, state: commandCardState(detail, { nowMs: 0 }), role: 'commander', onApprove: noop, onReject: noop, onRetry: noop, onRevert: noop })));
  const failed = commandState({ state: 'FAILED', lastError: 'ack-timeout:purchase-svc' });
  const text = textOf(draw({ ...failed, runbookCommand: LINE }));
  assert.ok(text.includes(LINE), text);
  assert.ok(text.includes('복사'));
  assert.equal(textOf(draw(failed)).includes('peaket-runbook'), false);
  assert.equal(textOf(draw({ ...failed, state: 'ACKED', runbookCommand: LINE })).includes('peaket-runbook'), false, '실패했을 때만 보인다');
});
