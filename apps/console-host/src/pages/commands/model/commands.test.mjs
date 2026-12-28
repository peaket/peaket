// SCR-030 운영 명령 화면 모델 시험(BAT-465 GAT-300·GAT-310).
// 앱에 시험 도구가 아직 없어 Node 내장 시험 실행기로 돌린다(`pnpm --filter @peaket/console-host test`). 타입 지우기로 .ts를 그대로 읽는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const { appendPage, commandFilterOf, filterCommands, mapCommandList, mergeFirstPage, serverFilterOf } = await import('./commands.ts');
const { stateLabel, stateTone, typeLabel } = await import('../../../entities/command/model/labels.ts');

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url));
const OPENAPI = readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8');

const row = (over = {}) => ({
  commandId: 'cmd-1',
  type: 'SCALE_CHANGE',
  state: 'SUCCEEDED',
  reason: '규모 올리기',
  requestedBy: { adminAccountId: 'acc-1', displayName: null, role: 'operator' },
  createdAt: '2026-11-14T01:00:00.000Z',
  updatedAt: '2026-11-14T01:00:00.000Z',
  approvals: [],
  attempts: 1,
  canApprove: false,
  ...over,
});

test('목록 응답은 명령 ID가 없는 항목을 버리고 화면 행으로 바꾼다', () => {
  const page = mapCommandList({
    items: [
      { commandId: 'a', type: 'SCALE_CHANGE', state: 'SUCCEEDED', reason: '올리기', attempts: 1, canApprove: false },
      { type: 'LOG_LEVEL', reason: 'ID 없음' },
    ],
    nextCursor: null,
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].commandId, 'a');
  assert.equal(page.items[0].reason, '올리기');
  assert.equal(page.nextCursor, null);
});

test('상태 이름과 색은 SUCCEEDED·FAILED·PENDING_APPROVAL을 구분한다', () => {
  assert.equal(stateLabel('SUCCEEDED'), '성공');
  assert.equal(stateLabel('FAILED'), '실패');
  assert.equal(stateLabel('PENDING_APPROVAL'), '승인 대기');
  assert.equal(stateTone('SUCCEEDED'), 'success');
  assert.equal(stateTone('FAILED'), 'danger');
  assert.equal(stateTone('PENDING_APPROVAL'), 'warning');
});

test('유형 이름은 GAT-300·GAT-310 명령을 한국어로 보인다', () => {
  assert.equal(typeLabel('EVENT_CANCEL'), '회차 취소·일괄 환불');
  assert.equal(typeLabel('SCALE_CHANGE'), '회차 규모 올리기');
  assert.equal(typeLabel('KILL_SWITCH'), '판매 일시정지');
});

test('유형 이름을 모르는 명령도 영문 코드로 보이지 않는다', () => {
  assert.equal(typeLabel('NEW_KIND'), '기타 명령');
  assert.equal(stateLabel('NEW_STATE'), '확인 필요');
});

test('상태·유형·검색어로 거른다. 승인 대기 전체는 새 명령과 되돌리기 요청을 함께 본다', () => {
  const items = [
    row({ commandId: 'a', state: 'SUCCEEDED', type: 'SCALE_CHANGE', reason: '규모 올리기' }),
    row({ commandId: 'b', state: 'REVERT_PENDING', type: 'KILL_SWITCH', reason: '판매 재개' }),
    row({ commandId: 'c', state: 'PENDING_APPROVAL', type: 'EVENT_CANCEL', reason: '취소 재확인' }),
  ];
  const ids = (f) => filterCommands(items, { state: 'ALL', type: 'ALL', query: '', ...f }).map((x) => x.commandId);
  assert.deepEqual(ids({ state: 'SUCCEEDED' }), ['a']);
  assert.deepEqual(ids({ state: 'WAITING' }), ['b', 'c']);
  assert.deepEqual(ids({ type: 'EVENT_CANCEL' }), ['c']);
  assert.deepEqual(ids({ query: '규모' }), ['a']);
});

test('F-07-4 T2 목록 주소의 state·type 쿼리를 거르기 값으로 읽고, 고르기 칸이 보이지 못하는 조합과 모르는 값으로는 거르지 않는다', () => {
  const read = (q) => commandFilterOf(new URLSearchParams(q));
  assert.deepEqual(read('state=PENDING_APPROVAL&type=SALE_STOP'), { state: 'PENDING_APPROVAL', type: 'SALE_STOP' });
  assert.deepEqual(read('state=pending_approval,REVERT_PENDING&type=sale_stop,sale_resume'), { state: 'WAITING', type: 'ALL' });
  assert.deepEqual(read('state=NOPE,FAILED&type=NOPE'), { state: 'FAILED', type: 'ALL' });
  assert.equal(read(''), null);
  assert.deepEqual(serverFilterOf({ state: 'WAITING', type: 'SALE_STOP' }), { state: ['PENDING_APPROVAL', 'REVERT_PENDING'], type: 'SALE_STOP' });
  assert.deepEqual(serverFilterOf({ state: 'ALL', type: 'ALL' }), {});
});

test('SCR-030 첫 쪽을 다시 읽어도 더 불러온 오래된 기록과 첫 쪽에서 밀려난 줄이 남는다', () => {
  const at = (id, minute) => row({ commandId: id, createdAt: `2026-11-14T01:0${minute}:00.000Z` });
  const first = { items: [at('c', 3), at('b', 2)], nextCursor: 'after-b' };
  const loaded = appendPage(first, { items: [at('b', 2), at('a', 1)], nextCursor: null });
  assert.deepEqual(loaded.items.map((x) => x.commandId), ['c', 'b', 'a']);
  const merged = mergeFirstPage(loaded, { items: [at('d', 4), at('c', 3)], nextCursor: 'after-c' });
  assert.deepEqual(merged.items.map((x) => x.commandId), ['d', 'c', 'b', 'a']);
  assert.equal(merged.nextCursor, null, '이미 끝까지 불러왔다');
  assert.deepEqual(mergeFirstPage(null, first), first);
});

test('실제 경로는 연결 화면을 쓰고 디자인 보드는 ?state= 미리보기에만 남긴다', () => {
  const page = readFileSync(join(ROOT, 'apps/console-host/src/pages/commands/ui/Page.tsx'), 'utf8');
  assert.match(page, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(page, /function BoardPage/);
});

test('계약에 SUCCEEDED·SCALE_CHANGE·재시도·감사 체크포인트 경로가 있다', () => {
  assert.match(OPENAPI, /SUCCEEDED/);
  assert.match(OPENAPI, /SCALE_CHANGE/);
  assert.match(OPENAPI, /\/v1\/ops\/commands\/\{commandId\}\/retries/);
  assert.match(OPENAPI, /\/v1\/ops\/audit-checkpoints/);
});
