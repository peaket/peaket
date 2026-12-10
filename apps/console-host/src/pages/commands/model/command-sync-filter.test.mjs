// 목록 주소(state·type)에서 온 필터를 실제 목록 조회에 싣는다(F-07-4 T2, SCR-048·SCR-046에서 오는 길).
// 정본: openapi listOpsCommands(state는 쉼표로 여럿, type은 한 값), ADR-0100(REST 목록이 정본), docs/frontend.md §2.7(주소에는 화면 상태만).
// 필터를 서버에 싣지 않으면 최근 100건 밖의 승인 대기 명령을 딥링크로도 볼 수 없다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C1, E } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const row = { commandId: C1, type: 'SALE_STOP', state: 'PENDING_APPROVAL', reason: '판매 중지', eventId: E, createdAt: '2026-11-23T11:00:00.000Z', approvals: [], attempts: 0, canApprove: true };

test('F-07-4 T2 목록 주소의 state·type 필터를 첫 조회부터 listOpsCommands에 싣고, setFilters 뒤에는 바뀐 값으로 다시 읽는다', async () => {
  const { syncHarness, drain } = await import('./command-sync.test.harness.mjs');
  const h = await syncHarness({ role: 'operator', list: [row], filters: { state: ['PENDING_APPROVAL'], type: 'SALE_STOP' } });
  try {
    const listGets = () => h.api.requests.filter((r) => r.method === 'GET' && r.path === '/v1/ops/commands');
    const filtered = listGets().filter((r) => r.query.state === 'PENDING_APPROVAL' && r.query.type === 'SALE_STOP');
    assert.equal(filtered.length, 1, '주소의 필터를 실은 화면 목록 조회가 한 번 있어야 한다');
    assert.equal(filtered[0].query.limit, '100');
    assert.equal(h.lists.at(-1).items[0].commandId, C1);

    // 화면에서 필터를 바꾸면 서버 목록도 그 값으로 다시 읽는다(초기 주소 필터를 붙잡아 두지 않는다)
    const before = listGets().filter((r) => r.query.state === undefined && r.query.type === undefined).length;
    h.sync.setFilters({});
    await drain();
    const unfiltered = listGets().filter((r) => r.query.state === undefined && r.query.type === undefined);
    assert.ok(unfiltered.length > before, 'setFilters 뒤 목록을 다시 읽지 않았다');
  } finally {
    h.stop();
  }
});
