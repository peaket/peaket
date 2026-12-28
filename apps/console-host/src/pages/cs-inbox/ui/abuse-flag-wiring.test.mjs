// SCR-045 남용 표시·남용 소명 패널 배선 시험(F-06-4-console, R-T13 ①⑤, R-T51 ①⑥, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.6 '남용 표시'·'소명' 행, docs/features/transfer-refund.md §11 R-T13·R-T51,
// ADR-0422 결정 4, docs/api/openapi.yaml CsCase, docs/frontend.md §2.2(생성 호출만), docs/security/asvs/transfer-refund.md(글자 노드·저장소 0).
// 시험 리뷰 RV-02·RV-03·RV-04 반영: 패널을 서버 그리기로 보고, generic 배정·진행·해결 영역은 abusePanel이 없을 때만
// 그려지는지 구조로 확인하며, ?kind 첫 값 해석은 순수 함수(kindFilterOf) 값으로 본다.
// 구현 전 트리에는 AbuseFlagPanel.tsx·model/abuse-flag.ts가 없어 가져오기는 빈 이름공간이 되고 need()가 '부품 없음'으로 실패한다.
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { MemoryRouter } = await import('react-router');
const { renderToString } = await import('react-dom/server');
const { textOf, anchors } = await import('../../dashboard/ui/live/live.test.html.mjs');
const panelModule = await import('./AbuseFlagPanel.tsx').catch(() => ({}));
const model = await import('../model/abuse-flag.ts').catch(() => ({}));
const live = await import('../model/live.ts').catch(() => ({}));

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const connected = pageSource(new URL('../', import.meta.url));
const panelSrc = readIf('./AbuseFlagPanel.tsx');
const modelSrc = readIf('../model/abuse-flag.ts');
const liveSrc = readIf('../model/live.ts');
const need = (name) => {
  assert.equal(typeof model[name], 'function', `abuse-flag.ts에 ${name}가 없다(계획 §4 화면)`);
  return model[name];
};
const component = (name) => {
  assert.equal(typeof panelModule[name], 'function', `${name} 부품이 없다(계획 §4 화면)`);
  return panelModule[name];
};
const renderPanel = (panel) =>
  renderToString(createElement(MemoryRouter, { initialEntries: ['/cs/inbox/0194f064-0000-7000-8000-0000000000e1'] }, createElement(component('AbuseFlagPanel'), { panel })));
const buttons = (html) => [...html.matchAll(/<button(\s[^>]*)?>([\s\S]*?)<\/button>/g)].map((m) => ({ attrs: m[1] ?? '', text: textOf(m[2]) }));
const genericButtons = (html) => buttons(html).filter((b) => /배정|진행|해결로 닫기/.test(b.text));
/** `name(...)` 호출 하나의 글(괄호 짝을 센다). 없으면 '' */
const callOf = (src, name) => {
  const at = src.indexOf(`${name}(`);
  if (at < 0) return '';
  let depth = 0;
  for (let i = at + name.length; i < src.length; i += 1) {
    if (src[i] === '(') depth += 1;
    else if (src[i] === ')') {
      depth -= 1;
      if (depth === 0) return src.slice(at, i + 1);
    }
  }
  return src.slice(at, at + 300);
};

const CASE = {
  caseId: '0194f064-0000-7000-8000-0000000000e1',
  kind: 'ABUSE_FLAG',
  targetRef: '0194f064-0000-7000-8000-0000000000f1',
  category: 'CANCEL_COUNT',
  status: 'OPEN',
  progressDueAt: null,
  resultDueAt: '2026-12-05T05:00:00.000Z',
  dueState: 'DUE_SOON',
  assignee: null,
  version: 3,
  createdAt: '2026-12-04T05:00:00.000Z',
  resolvedAt: null,
  resultNote: null,
};
const APPEAL = { ...CASE, caseId: '0194f064-0000-7000-8000-0000000000e2', kind: 'APPEAL', targetRef: '0194f064-0000-7000-8000-0000000000f2', category: 'RESTRICTION' };
const APPROVAL_ID = '0194f064-0000-7000-8000-0000000000d1';

test('R-T13 ① ConnectedPage는 남용 표시·소명 패널이 있는 건의 일반 해결·배정 단추를 숨기고 승인 업무 링크를 둔다', () => {
  assert.ok(connected.length > 0, 'ConnectedPage.tsx가 없다');
  assert.match(connected, /import \{[^}]*\bAbuseFlagPanel\b[^}]*\} from '\.\/AbuseFlagPanel'/);
  assert.match(connected, /import \{[^}]*\b(?:abuseFlagPanelOf|abuseAppealPanelOf|relatedApprovalOf|needsApprovalLink)\b[^}]*\} from '\.\.\/model\/abuse-flag'/);
  assert.match(connected, /useQuery\(\{ \.\.\.restrictionApprovalsQuery, enabled: [^}]*needsApprovalLink\(/);
  assert.match(readIf('../../../shared/api/approvals-query.ts'), /listOpsApprovalRequests\(/);
  assert.match(connected, /needsApprovalLink\(/);
  assert.match(connected, /relatedApprovalOf\(/);
  assert.match(connected, /abuseFlagPanelOf\(/);
  assert.match(connected, /abuseAppealPanelOf\(/);
  // 패널은 generic 행동 영역과 별도로 그린다(ABUSE_FLAG는 모델이 시스템 관리로 뺀다).
  assert.match(connected, /<AbuseFlagPanel/);
  // 일반 배정·진행·해결 영역은 abusePanel이 없을 때만 그린다(계획 §4).
  assert.ok(connected.includes('해결로 닫기'), '일반 해결 단추가 없다');
  assert.match(connected, /\{act && !abusePanel \? \(\s*<>\s*<AssignmentControls[^\n]*\n\s*\{isDecisionPending \|\| isPanelFirst \? null : <ResolveForm/, '일반 배정·진행·해결 영역이 abusePanel과 함께 그려질 수 있다');
  for (const tag of ['<AssignmentControls', '<ResolveForm']) assert.equal(connected.split(tag).length - 1, 1, `${tag}을 그리는 곳은 하나다`);

  // 패널은 모델이 만든 링크·안내만 글자·링크로 그리고, 일반 행동 단추를 스스로 만들지 않는다.
  assert.ok(panelSrc.length > 0, 'AbuseFlagPanel.tsx가 없다');
  const flag = need('abuseFlagPanelOf')(CASE, 'cs_lead', APPROVAL_ID);
  const flagHtml = renderPanel(flag);
  const flagText = textOf(flagHtml);
  // IR-01: 이어진 승인 찾기는 ABUSE_FLAG이면 caseId, 남용 소명이면 targetRef를 넘긴다.
  // IR-02: 남용 표시 패널은 시스템이 닫는다는 안내를 계획 §2.2의 문장 그대로 보인다.
  const relatedCall = callOf(connected, 'relatedApprovalOf');
  const missing = [];
  if (!/approvalTargetOf\(loaded\.c\)/.test(relatedCall)) missing.push('IR-01 relatedApprovalOf에 건의 approvalTargetOf를 넘기지 않는다');
  if (/\.targetRef\b/.test(relatedCall)) missing.push('IR-01 relatedApprovalOf에 c.targetRef를 직접 넘긴다');
  if (!flagText.includes('이 건은 확인 결과에 따라 시스템이 닫습니다.')) missing.push("IR-02 남용 표시 패널에 '이 건은 확인 결과에 따라 시스템이 닫습니다.'가 없다");
  assert.deepEqual(missing, [], missing.join('\n'));
  for (const v of ['남용 표시 확인', '고객 취소 수', '계정 …0000f1', 'CS 책임자가 확인해야 예매 제한이 걸립니다', '확인 승인 업무 열기']) assert.ok(flagText.includes(v), v);
  assert.deepEqual(anchors(flagHtml).filter((a) => a.href === `/customers/${CASE.targetRef}`).map((a) => a.text), ['팬 조회']);
  assert.deepEqual(anchors(flagHtml).filter((a) => a.href === `/cs/approvals/${APPROVAL_ID}`).map((a) => a.text), ['확인 승인 업무 열기']);
  assert.deepEqual(genericButtons(flagHtml), []);

  const appeal = need('abuseAppealPanelOf')(APPEAL, 'cs_agent', null);
  assert.equal(appeal.canManualAct, false);
  const appealHtml = renderPanel(appeal);
  assert.match(textOf(appealHtml), /예매 제한 소명/);
  assert.match(textOf(appealHtml), /CS 책임자가 승인 업무에서 합니다/);
  assert.deepEqual(genericButtons(appealHtml), []);

  // 패널은 ops 갱신 호출을 직접 부르지 않는다.
  assert.doesNotMatch(panelSrc, /updateOpsCase|createOpsCase|@peaket\/api-client|\bfetch\s*\(/);
  // 승인을 못 찾으면 목록 fallback 링크다.
  assert.match(modelSrc, /\/cs\/approvals/);
});

test('R-T51 ① ?kind=APPEAL 링크가 첫 kind 값을 FILTER_KINDS 안에서만 받아 종류 거르기를 소명으로 연다', () => {
  assert.equal(typeof live.kindFilterOf, 'function', 'live.ts에 kindFilterOf가 없다(계획 §4)');
  const of = live.kindFilterOf;
  assert.equal(of(['APPEAL', 'DISPUTE']), 'APPEAL');
  // 마지막 값이 아니라 첫 값이다.
  assert.equal(of(['DISPUTE', 'APPEAL']), 'DISPUTE');
  // 첫 값이 FILTER_KINDS 밖이면 받지 않는다(두 번째 값으로 대신하지 않는다).
  assert.equal(of(['BAD', 'APPEAL']), '');
  assert.equal(of(['BAD']), '');
  assert.equal(of(['']), '');
  assert.equal(of([]), '');
  assert.equal(of(['appeal']), '');
  assert.ok(live.FILTER_KINDS.includes('APPEAL'));
  // 화면은 질의를 읽어 이 해석 함수로 초기 거르기를 정한다.
  assert.ok(connected.length > 0, 'ConnectedPage.tsx가 없다');
  assert.match(connected, /useSearchParams/);
  assert.match(connected, /kindFilterOf\(/);
});

test('R-T51 ⑥ 남용 표시 화면도 서버 글을 글자 노드로만 그리고 저장소를 쓰지 않는다', () => {
  // 서버 글에 태그가 섞여도 요소가 되지 않는다.
  const malicious = {
    kind: 'ABUSE_FLAG',
    heading: '남용 표시 확인',
    category: '고객 취소 수',
    guide: '안내 <img src=x onerror=alert(1)>',
    targetRef: CASE.targetRef,
    fanHref: `/customers/${CASE.targetRef}`,
    dueText: '12. 5. 14:00',
    approvalLabel: '확인 승인 업무 열기',
    approvalHref: '/cs/approvals/0194f064-0000-7000-8000-0000000000d1',
    roleNote: 'CS 책임자가 확인합니다.',
    canManualAct: false,
  };
  const html = renderPanel(malicious);
  const text = textOf(html);
  assert.match(text, /남용 표시 확인/);
  assert.match(text, /고객 취소 수/);
  assert.match(text, /안내 <img src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.deepEqual(anchors(html).filter((a) => a.href === '/cs/approvals/0194f064-0000-7000-8000-0000000000d1').map((a) => a.text), ['확인 승인 업무 열기']);
  assert.deepEqual(anchors(html).filter((a) => a.href === `/customers/${CASE.targetRef}`).map((a) => a.text), ['팬 조회']);
  assert.deepEqual(genericButtons(html), []);
  // 저장소·innerHTML은 새 화면 어디에도 없다.
  for (const [name, src] of [
    ['ConnectedPage.tsx', connected],
    ['AbuseFlagPanel.tsx', panelSrc],
    ['abuse-flag.ts', modelSrc],
    ['live.ts', liveSrc],
  ]) {
    assert.ok(src.length > 0, `${name}가 없다`);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML/, name);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/, name);
  }
  // 남용 표시·소명 패널에는 일반 해결·배정 단추가 없다(모델 판정 + 화면 패널).
  const flag = need('abuseFlagPanelOf')(CASE, 'cs_lead', APPROVAL_ID);
  const appeal = need('abuseAppealPanelOf')(APPEAL, 'cs_agent', '0194f064-0000-7000-8000-0000000000d2');
  assert.equal(flag.canManualAct, false);
  assert.equal(appeal.canManualAct, false);
  assert.equal(flag.approvalHref, `/cs/approvals/${APPROVAL_ID}`);
  assert.equal(appeal.approvalHref, '/cs/approvals/0194f064-0000-7000-8000-0000000000d2');
});
