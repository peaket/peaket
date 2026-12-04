// F-06-5 SCR-066 배선 시험: 실제 경로는 연결 화면을 쓰고, 디자인 보드는 ?state= 미리보기에만 남긴다.
// 화면이 계약의 생성 호출 일곱을 쓰고, 원문을 브라우저 저장소에 두지 않는지 소스로 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('F-06-5 SCR066_ 실제 경로는 연결 화면을 쓰고 디자인 보드는 ?state= 미리보기에만 남긴다', () => {
  const page = read('./Page.tsx');
  assert.match(page, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(page, /import \{ ConnectedPage \} from '\.\/ConnectedPage'/);
  const connected = read('./ConnectedPage.tsx');
  assert.doesNotMatch(connected, /board-[dmt]|MainD|MainT|MainM|valsD|PreviewSwitcher/);
  for (const call of ['searchFan(', 'loadFan(', 'revealFan(', 'loadOrders(', 'loadTickets(', 'loadTransfers(', 'loadQueueEntries(', 'loadCases(']) {
    assert.ok(connected.includes(call), `${call} 배선이 없다`);
  }
  assert.match(connected, /tabsFor\(/);
  assert.match(connected, /unmaskPlan\(/);
});

test('F-06-5 SCR066_ 읽기·열람 경로는 계약의 생성 호출 일곱을 모두 쓴다', () => {
  const src = read('../model/fans-api.ts');
  for (const name of ['createOpsFanLookup', 'getOpsFan', 'createOpsFanUnmasking', 'listOpsFanOrders', 'listOpsFanTickets', 'listOpsFanTransfers', 'listOpsFanQueueEntries', 'listOpsFanCases']) {
    assert.match(src, new RegExp(`\\b${name}\\b`), `${name} 호출이 없다`);
  }
  assert.match(src, /ensureConsoleApi/);
  // 찾는 값은 본문으로만 보낸다(주소·로그 금지)
  assert.match(src, /createOpsFanLookup\(step\.body\)/);
  assert.doesNotMatch(src, /[?&](orderNo|reservationNo|memberCode)=/);
});

test('F-06-5 SCR066_ 원문은 화면 메모리에만 두고 브라우저 저장소에 쓰지 않는다', () => {
  const connected = read('./ConnectedPage.tsx');
  assert.doesNotMatch(connected, /localStorage|sessionStorage|indexedDB/);
  assert.match(connected, /useState<Revealed \| null>/);
  assert.match(connected, /setDialog\(null\)/);
  // 서버 글은 글자 노드로만 그린다(dangerouslySetInnerHTML 금지)
  assert.doesNotMatch(connected, /dangerouslySetInnerHTML/);
  assert.match(connected, /열람 사유:/);
});

test('F-06-5 SCR066_ 깊은 주소(/customers/{accountId})가 라우터에 있다', () => {
  const router = read('../../../app/router.tsx');
  assert.match(router, /path: 'customers'/);
  assert.match(router, /path: 'customers\/:accountId'/);
  assert.match(router, /scr-066/);
});

// 2026-12-04 kind 확인 결함 K2(계획 F-06-5 '남은 몫 2026-12-04'): 보존 끝 계정의 [열람]이 까닭 없이 비활성이라 410 안내에 닿지 않았다.
// 정본: d5 CMP-001 disabled-with-reason, 계획 F-06-5 §1 '화면'(410 안내). 켜짐·까닭 값은 model/reveal.test.mjs(⑫ 세부 1~3)가 본다.
/** 계정 요약 [열람] 단추 하나의 JSX(onRevealAccount를 부르는 <button … </button>) */
function accountRevealButton(src) {
  const at = src.indexOf('onRevealAccount}');
  assert.ok(at >= 0, '계정 요약 [열람] 단추(onClick={…onRevealAccount})가 없다');
  const start = src.lastIndexOf('<button', at);
  const end = src.indexOf('</button>', at);
  assert.ok(start >= 0 && end > at, '계정 요약 [열람] 단추의 JSX를 찾지 못했다');
  return src.slice(start, end);
}

test('F-06-5 ⑫ 세부 4 계정 요약 [열람]은 revealStateOf로 켜고, 막으면 aria-describedby·title로 까닭을 잇고, 보존 끝 안내(role=status)를 보이며, 열람이 410이면 요약 단추도 막는다', () => {
  const connected = read('./ConnectedPage.tsx');
  assert.match(connected, /import \{[^}]*\brevealStateOf\b[^}]*\} from '\.\.\/model\/reveal'/);
  assert.match(connected, /revealStateOf\(/);
  // 가린 값 유무만 본 옛 조건은 남지 않는다(까닭 없는 비활성)
  assert.doesNotMatch(connected, /disabled=\{!hasMasked\}/);
  const button = accountRevealButton(connected);
  assert.match(button, /\bdisabled=\{/);
  assert.match(button, /\baria-describedby=/);
  assert.match(button, /\btitle=\{/);
  // 보존 끝 안내: 요약 위의 상태 알림
  const notice = connected.indexOf('retentionEnded');
  assert.ok(notice >= 0, '보존 끝(retentionEnded) 안내가 없다');
  assert.match(connected, /retentionEnded[\s\S]{0,600}role="status"/);
  // 열람 응답이 410이면 대화상자에 그 글(role="alert", 기존 dialog.error)을 두고 요약 단추를 막는 상태를 남긴다
  assert.match(connected, /status === 410/);
  // 410 상태는 화면 메모리에만 둔다
  assert.doesNotMatch(connected, /localStorage|sessionStorage|indexedDB/);
});
