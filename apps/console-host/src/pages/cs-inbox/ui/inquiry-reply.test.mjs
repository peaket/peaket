// SCR-045 문의 답변 칸의 시험(FR-069, d5 §7.6 '문의 답변', openapi createOpsCaseReply, docs/planning/03 §3 '고객 문의' 행).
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
const { InquiryReplyForm } = await import('./InquiryReplyForm.tsx');
const { replyAvailability, replyIssue, replyLength, replyProblem } = await import('../model/inquiry-reply.ts');

const noop = () => undefined;
const render = (over = {}) => renderToString(createElement(InquiryReplyForm, { availability: { state: 'open' }, body: '', busy: false, error: null, onBody: noop, onSend: noop, ...over }));
const at = (over = {}) => replyAvailability({ kind: 'INQUIRY', status: 'OPEN', role: 'cs_agent', phone: false, ...over });

test('FR-069 문의가 이어진 세 종류에서만 답변 칸이 나오고 다른 건에는 자리가 없다', () => {
  for (const kind of ['INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL']) assert.deepEqual(at({ kind }), { state: 'open' }, kind);
  for (const kind of ['REFUND_FAILED', 'FLAGGED', 'STATEMENT_DISPUTE']) assert.deepEqual(at({ kind }), { state: 'none' }, kind);
  assert.equal(render({ availability: { state: 'none' } }), '');
});

test('FR-069 답변은 CS 담당자(cs_agent)만 보내고, 다른 역할·해결한 건·휴대폰은 까닭을 본다', () => {
  for (const role of ['cs_lead', 'operator', 'commander', '']) assert.match(at({ role }).reason, /cs_agent/, role);
  assert.match(at({ status: 'RESOLVED' }).reason, /해결로 닫은 건/);
  assert.match(at({ phone: true }).reason, /태블릿이나 데스크톱/);
  const html = render({ availability: at({ role: 'cs_lead' }) });
  assert.doesNotMatch(html, /<button|<textarea/);
  assert.match(textOf(html), /cs_agent/);
});

test('FR-069 빈 글과 2,000자를 넘는 글은 보내기 전에 막고, 글자는 눈에 보이는 글자로 센다', () => {
  assert.match(replyIssue('  \n '), /적어 주세요/);
  assert.equal(replyIssue('가'.repeat(2_000)), null);
  assert.match(replyIssue('가'.repeat(2_001)), /2,000자/);
  assert.equal(replyLength('👨‍👩‍👧 확인'), 4);
});

test('FR-069 답변 칸은 팬에게 바로 가고 고칠 수 없다는 글과 단추 둘, 오류를 보인다', () => {
  const text = textOf(render({ body: '환급을 요청했습니다.', error: '문의 서비스에 닿지 못했습니다' }));
  for (const v of ['답변 보내기', '진행 경과 남기기', '고칠 수 없습니다', '피켓 고객센터', '문의 서비스에 닿지 못했습니다']) assert.ok(text.includes(v), v);
  assert.match(render({ busy: true }), /<button[^>]*disabled/);
});

test('FR-069 실패 글은 까닭마다 다르고, 닫힌 문의만 건을 다시 읽게 한다', () => {
  assert.equal(replyProblem({ status: 409, type: 'https://x/problems/inquiry-closed' }).reload, true);
  assert.equal(replyProblem({ status: 409, type: 'case-already-resolved' }).reload, true);
  assert.equal(replyProblem({ status: 503 }).reload, false);
  assert.match(replyProblem({ status: 503 }).text, /쓰던 글은 그대로/);
  assert.match(replyProblem({ status: 403 }).text, /cs_agent/);
});

test('FR-069 연결 화면은 createOpsCaseReply를 멱등 키와 함께 부르고, 같은 글의 다시 보내기는 같은 키를 쓴다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  assert.match(page, /createOpsCaseReply\(c\.caseId, \{ kind, body \}, \{ headers: \{ 'Idempotency-Key': replyKey\.current\.key \} \}\)/);
  assert.match(page, /if \(replyKey\.current\?\.of !== of\) replyKey\.current = \{ of, key: crypto\.randomUUID\(\) \}/);
  assert.match(page, /<InquiryReplyForm/);
});
