// SCR-045 문의 닫기와 보전 표시 화면(FR-069, ADR-0551).
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { InquiryRetentionPanel } = await import('./InquiryRetentionPanel.tsx');
const { canSetHold, holdProblem, inquiryRetentionOf } = await import('../model/inquiry-retention.ts');
const page = pageSource(new URL('../', import.meta.url));
const render = (over = {}) => renderToString(createElement(InquiryRetentionPanel, { retention: { hold: null, purgeText: null }, editable: true, busy: false, error: null, onSave: () => undefined, ...over }));

test('R-T27 화면 ① 서버의 보전 칸을 옮기고, 칸이 없거나 모르는 까닭이면 패널을 그리지 않게 null이다', () => {
  assert.deepEqual(inquiryRetentionOf({ hold: null, purgeAt: null }), { hold: null, purgeText: null });
  const held = inquiryRetentionOf({ hold: 'DISPUTE', purgeAt: '2031-12-24T00:00:00Z' });
  assert.equal(held.hold, 'DISPUTE');
  assert.match(held.purgeText, /2031.*12.*24/);
  for (const raw of [undefined, null, {}, { hold: 'OTHER' }]) assert.equal(inquiryRetentionOf(raw), null);
});

test('R-T27 화면 ② 보전 중이면 까닭을, 닫힌 문의면 지우는 날을 보이고, 고칠 수 없는 사람에게는 고르는 칸이 없다', () => {
  assert.match(textOf(render({ retention: { hold: 'INVESTIGATION', purgeText: '날짜' } })), /지우지 않고 보전합니다.*수사기관이나 법원/);
  assert.match(textOf(render({ retention: { hold: null, purgeText: '2031. 12. 24.' }, editable: false })), /2031\. 12\. 24\.이 지나면 지웁니다/);
  assert.doesNotMatch(render({ editable: false }), /<select/);
  assert.deepEqual([canSetHold('cs_agent', false), canSetHold('cs_lead', false), canSetHold('operator', false), canSetHold('cs_agent', true)], [true, true, false, false]);
  assert.match(holdProblem({ status: 404 }), /이미 지웠을/);
});

test('R-T27 화면 ③ 일반 문의 확인은 문의 건에서 체크했을 때만 보내고, 문의가 이어진 건의 단추는 문의도 닫는다고 말한다', () => {
  assert.match(page, /c\.kind === 'INQUIRY' && general \? \{ inquiryGeneral: true \} : \{\}/);
  assert.match(page, /isInquiryLinked\(inquiryKindOf\(c\)\) \? '문의 닫고 해결하기' : '해결로 닫기'/);
  assert.match(page, /putOpsCaseInquiryHold\(c\.caseId, \{ hold \}, \{ headers: \{ 'If-Match': ifMatchOf\(version\) \} \}\)/);
});
