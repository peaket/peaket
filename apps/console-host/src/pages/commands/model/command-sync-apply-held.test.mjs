// (한 파일에 시험 하나: 무대가 가짜 시계·늘 여는 흐름을 파일마다 한 번 켠다, command-sync-*.test.mjs와 같은 꼴)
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

test('F025-CARD ⑥-2 C-T54 적용 확인 안 됨·확인할 수 없음은 바뀔 수 있어 계속 다시 읽고, ACK 갈래의 ACKED는 다시 읽지 않는다', async () => {
  const { syncHarness } = await import('./command-sync.test.harness.mjs');
  const h = await syncHarness({ role: 'commander', details: { [C1]: logLevel('UNCONFIRMED', 1) } });
  try {
    h.sync.select(C1);
    await h.tick(0);
    await h.tick(REREAD_MS);
    assert.equal(h.detailGets(C1), 2, '적용 확인 안 됨에서 다시 읽지 않았다');
    h.server.details[C1] = logLevel('UNKNOWN', 0);
    await h.tick(REREAD_MS);
    assert.equal(h.detailGets(C1), 3);
    await h.tick(REREAD_MS);
    assert.equal(h.detailGets(C1), 4, '확인할 수 없음에서 다시 읽지 않았다');
    // 제어 gRPC 명령(ACK 갈래)의 ACKED는 끝 상태다
    h.server.details[C1] = commandState({ state: 'ACKED' });
    await h.tick(REREAD_MS);
    assert.equal(h.detailGets(C1), 5);
    await h.tick(REREAD_MS * 3);
    assert.equal(h.detailGets(C1), 5, 'ACK 갈래 ACKED 뒤에도 다시 읽었다');
  } finally {
    h.stop();
  }
});
