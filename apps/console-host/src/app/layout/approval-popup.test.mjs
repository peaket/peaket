// 2인 승인 요청이 오면 어느 화면에서든 뜨는 알림(d5 §3.3, control-tower §12).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openConsolePage, serverOf } from '../../shared/lib/test-render.mjs';

const { hostActions } = await import('../../shared/model/live-host.ts');
const request = (commandId, over = {}) => ({ commandId, type: 'BOT_LEVEL', state: 'PENDING_APPROVAL', ...over });

async function openShell(t, url = '/dashboard') {
  t.after(() => hostActions.forgetPerson());
  hostActions.replacePending([request('old')]);
  const s = await openConsolePage(t, { server: serverOf({}), module: 'app/layout/ApprovalPopup.tsx', name: 'ApprovalPopup', url });
  await s.settle();
  return s;
}

test('SCR-030-popup ① 이미 기다리던 요청은 알리지 않고, 새로 온 요청만 무엇인지 알린다', async (t) => {
  const s = await openShell(t);
  assert.equal(s.text(), '');
  hostActions.approval(request('new'));
  await s.until(() => s.text().includes('승인 요청: 봇 판정 강도'), '알림');
  assert.equal(s.buttons('검토하기').length, 1);
  await s.click(s.button('나중에'));
  assert.equal(s.text(), '');
});

test('SCR-030-popup ② 다른 사람이 먼저 승인하면 알림이 사라진다', async (t) => {
  const s = await openShell(t);
  hostActions.approval(request('new'));
  await s.until(() => s.buttons('검토하기').length === 1, '알림');
  hostActions.command('new', 'ACKED');
  await s.until(() => s.text() === '', '사라짐');
});

test('SCR-030-popup ③ 그 명령을 이미 열어 보고 있으면 가리지 않는다', async (t) => {
  const s = await openShell(t, '/commands/new');
  hostActions.approval(request('new'));
  await s.settle();
  assert.equal(s.text(), '');
});
