// SCR-045 남용 표시·남용 소명 패널 배선 시험(F-06-4-console, R-T13 ①⑤, R-T51 ①⑥, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.6 '남용 표시'·'소명' 행, docs/features/transfer-refund.md §11 R-T13·R-T51,
// ADR-0422 결정 4, docs/api/openapi.yaml CsCase, docs/frontend.md §2.2(생성 호출만), docs/security/asvs/transfer-refund.md(글자 노드·저장소 0).
// 구현 전 트리에는 AbuseFlagPanel.tsx·model/abuse-flag.ts가 없어 가져오기는 빈 이름공간이 되고 need()가 '부품 없음'으로 실패한다.
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';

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

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const connected = readIf('./ConnectedPage.tsx');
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

test('R-T13 ① ConnectedPage는 남용 표시·소명 패널이 있는 건의 일반 해결·배정 단추를 숨기고 승인 업무 링크를 둔다', () => {
  assert.ok(connected.length > 0, 'ConnectedPage.tsx가 없다');
  assert.match(connected, /import \{[^}]*\bAbuseFlagPanel\b[^}]*\} from '\.\/AbuseFlagPanel'/);
  assert.match(connected, /import \{[^}]*\b(?:abuseFlagPanelOf|abuseAppealPanelOf|relatedApprovalOf|needsApprovalLink)\b[^}]*\} from '\.\.\/model\/abuse-flag'/);
  assert.match(connected, /listOpsApprovalRequests\(/);
  assert.match(connected, /needsApprovalLink\(/);
  assert.match(connected, /relatedApprovalOf\(/);
  assert.match(connected, /abuseFlagPanelOf\(/);
  assert.match(connected, /abuseAppealPanelOf\(/);
  // 패널은 generic 행동 영역을 그리는 판정(canActOn)과 별도로 그린다(ABUSE_FLAG는 모델이 시스템 관리로 뺀다).
  assert.match(connected, /<AbuseFlagPanel/);
  assert.match(connected, /const act = canActOn\(/);
  // 패널은 모델이 만든 링크·안내만 그리고 ops 갱신 호출을 직접 부르지 않는다.
  assert.ok(panelSrc.length > 0, 'AbuseFlagPanel.tsx가 없다');
  for (const field of ['heading', 'guide', 'category', 'roleNote', 'approvalHref', 'approvalLabel', 'canManualAct']) assert.match(panelSrc, new RegExp(`\\.${field}\\b`), field);
  assert.doesNotMatch(panelSrc, /updateOpsCase|createOpsCase|@peaket\/api-client|\bfetch\s*\(/);
  // 승인을 못 찾으면 목록 fallback 링크다.
  assert.match(modelSrc, /\/cs\/approvals/);
});

test('R-T51 ① ?kind=APPEAL 링크가 종류 거르기를 소명으로 연다', () => {
  assert.ok(connected.length > 0, 'ConnectedPage.tsx가 없다');
  assert.match(connected, /useSearchParams/);
  const queryAt = connected.search(/(?:sp|searchParams)\.get\('kind'\)/);
  assert.ok(queryAt > 0, "?kind 질의를 읽지 않는다");
  // FILTER_KINDS 밖의 질의 값은 받지 않는다(서버가 받는 종류만). 질의를 읽는 자리 가까이에서 거른다.
  assert.match(connected, /FILTER_KINDS\.includes\(/);
  const near = connected.slice(Math.max(0, queryAt - 1200), queryAt + 1200);
  assert.match(near, /FILTER_KINDS\.includes\(/);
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
  // 상세의 결과 메모(서버 글)는 기존처럼 글자 노드다.
  assert.match(connected, /<dd style=\{\{ whiteSpace: 'pre-wrap' \}\}>\{c\.resultNote\}<\/dd>/);
  // 남용 표시·소명 패널에는 일반 해결·배정 단추가 없다(모델 판정 + 화면 패널).
  const flag = need('abuseFlagPanelOf')(CASE, 'cs_lead', '0194f064-0000-7000-8000-0000000000d1');
  const appeal = need('abuseAppealPanelOf')(APPEAL, 'cs_agent', '0194f064-0000-7000-8000-0000000000d2');
  assert.equal(flag.canManualAct, false);
  assert.equal(appeal.canManualAct, false);
  assert.equal(flag.approvalHref, '/cs/approvals/0194f064-0000-7000-8000-0000000000d1');
  assert.equal(appeal.approvalHref, '/cs/approvals/0194f064-0000-7000-8000-0000000000d2');
});
