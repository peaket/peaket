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
