// 설정형 명령은 실행하면 곧장 ACKED이고 적용 확인(APPLY_CHECK)이 그 뒤에 움직인다. 상태가 바뀌지 않아 흐름 사건이 오지 않으므로,
// 적용 확인이 아직 움직이는 동안(전파 대기·확인 중·안 됨·확인 불가) 상세를 3초마다 다시 읽고, 적용 확인됨을 읽으면 멈춘다(F-02-5 잔여 2026-12-03).
// 정본: docs/features/control-tower.md §5 '설정형 명령의 적용 확인'(30초 안 확인, 안 됨이면 10분 동안 1분마다 다시 봄),
// docs/design/d5-screen-blueprint.md §7.3 CMP-036(apply-checking → apply-confirmed, outbox-waiting → apply-checking), 계획 docs/review/plans/F-02-5.md '잔여 2026-12-03' [가정] 4.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C1, commandState } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

/** 정본 3초(control-tower §4 T10, 다시 읽기 간격) */
const REREAD_MS = 3_000;
const applyCheck = (applyStatus, acked = 1) => ({ kind: 'APPLY_CHECK', applyStatus, ackedCount: acked, targetCount: 2, unackedTargets: acked < 2 ? ['trust-svc-2:-'] : [] });
const logLevel = (applyStatus, acked) => commandState({ type: 'LOG_LEVEL', state: 'ACKED', params: { service: 'trust-svc', level: 'DEBUG' }, delivery: applyCheck(applyStatus, acked) });

test('F025-CARD ⑥-1 C-T54 ACKED 설정형 명령의 전파 대기·확인 중은 3초마다 다시 읽어 덮어 그리고, 적용 확인됨을 읽은 뒤에는 더 읽지 않는다', async () => {
  const { syncHarness } = await import('./command-sync.test.harness.mjs');
  const h = await syncHarness({ role: 'operator', details: { [C1]: logLevel('OUTBOX_WAITING', 0) } });
  try {
    h.sync.select(C1);
    await h.tick(0);
    assert.equal(h.detailGets(C1), 1);
    await h.tick(REREAD_MS - 1);
    assert.equal(h.detailGets(C1), 1, '3초 전에 다시 읽었다');
    h.server.details[C1] = logLevel('CHECKING', 1);
    await h.tick(1);
    assert.equal(h.detailGets(C1), 2, '전파 대기에서 3초에 다시 읽지 않았다');
    assert.equal(h.shown.at(-1).delivery.applyStatus, 'CHECKING');
    h.server.details[C1] = logLevel('CONFIRMED', 2);
    await h.tick(REREAD_MS);
    assert.equal(h.detailGets(C1), 3, '확인 중에서 3초에 다시 읽지 않았다');
    assert.equal(h.shown.at(-1).delivery.applyStatus, 'CONFIRMED');
    await h.tick(REREAD_MS * 4);
    assert.equal(h.detailGets(C1), 3, '적용 확인됨 뒤에도 다시 읽었다');
  } finally {
    h.stop();
  }
});
