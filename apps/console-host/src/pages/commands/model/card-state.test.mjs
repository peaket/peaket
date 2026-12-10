// 명령 상세 + 본 시각 → 명령 카드 상태(F-03-4 T9·T10, C-T4·C-T7 ②, 시험 먼저 ADR 0372번).
// 정본: docs/features/control-tower.md §4 전이 표(T7 승인 대기 10분, T9 ack, T10 '3초를 넘으면 명령 카드에 전파 지연'·10초 실패),
// docs/design/d5-screen-blueprint.md §7.3 CMP-036 상태 표(pending-approval·rejected·propagating → acked·propagating 지연·failed·apply-*·revert-pending·reverted/auto-expired),
// docs/api/openapi.yaml CommandState(approvalExpiresAt, delivery{kind ACK|APPLY_CHECK, ackedCount, targetCount, unackedTargets}),
// 계획 docs/review/plans/F-03-4.md §4 card-state.ts. 시간 경계는 양쪽(3초 0ms·1ms 넘음, 승인 기한 1ms 전·0ms)을 본다.
// 구현 전 트리에는 model/card-state.ts가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandState } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const load = () => import('./card-state.ts');
const SEEN = Date.parse('2026-11-23T11:00:02.000Z');
/** control-tower §4 T10: ack가 3초를 넘으면 '전파 지연'(시험 값은 정본에서 적는다) */
const DELAY_MS = 3_000;
/** control-tower §4 T7: 승인 대기 10분 */
const APPROVAL_WINDOW_MS = 10 * 60_000;

const dispatched = (delivery) => commandState({ state: 'DISPATCHED', delivery });

test('F-03-4 T10 C-T7 ②-1 전파 지연 기준 상수는 정본 3초다', async () => {
  const { PROPAGATION_DELAY_MS } = await load();
  assert.equal(PROPAGATION_DELAY_MS, DELAY_MS);
});

test('F-03-4 T10 C-T7 ②-2 DISPATCHED를 본 뒤 3초 0ms까지는 전파 중(ack 진행 수 포함), 1ms 넘으면 전파 지연과 ack 못 한 대상 이름이다', async () => {
  const { commandCardState } = await load();
  const d = dispatched({ kind: 'ACK', ackedCount: 4, targetCount: 5, unackedTargets: ['purchase-svc-3'] });
  const at3s = commandCardState(d, { nowMs: SEEN + DELAY_MS, dispatchSeenAtMs: SEEN });
  assert.equal(at3s.kind, 'propagating');
  assert.equal(at3s.acked, 4);
  assert.equal(at3s.target, 5);
  const just = commandCardState(d, { nowMs: SEEN + 10, dispatchSeenAtMs: SEEN });
  assert.equal(just.kind, 'propagating');
  const late = commandCardState(d, { nowMs: SEEN + DELAY_MS + 1, dispatchSeenAtMs: SEEN });
  assert.equal(late.kind, 'propagating-delayed');
  assert.equal(late.acked, 4);
  assert.equal(late.target, 5);
  assert.deepEqual(late.unacked, ['purchase-svc-3']);
});

test('F-03-4 T10 C-T7 ②-3 FAILED는 바로 실패(다시 시도 가능)이고, 설정형 적용 확인(APPLY_CHECK) CHECKING은 적용 확인 중이다', async () => {
  const { commandCardState } = await load();
  const failed = commandCardState(commandState({ state: 'FAILED', lastError: 'purchase-svc-3 ack 시간 초과', delivery: { kind: 'ACK', ackedCount: 2, targetCount: 3, unackedTargets: ['purchase-svc-3'] } }), {
    nowMs: SEEN + 10_001,
    dispatchSeenAtMs: SEEN,
  });
  assert.equal(failed.kind, 'failed');
  assert.equal(failed.retryable, true);
  const apply = commandCardState(dispatched({ kind: 'APPLY_CHECK', applyStatus: 'CHECKING' }), { nowMs: SEEN + 1, dispatchSeenAtMs: SEEN });
  // F-02-5 잔여(2026-12-03): 동결 때의 자리표시('확인할 수 없음' 하나)를 d5 apply-checking으로 바꿨다
  assert.equal(apply.kind, 'apply-checking');
});

// ---------- F-02-5 잔여(2026-12-03): 설정형 명령의 적용 확인 구분 ----------
// 정본: docs/design/d5-screen-blueprint.md §7.3 CMP-036 상태 표(apply-checking "적용 확인 중" → <적용 확인됨> / "적용 확인 안 됨"(못 미친 파드 수),
// Prometheus에 닿지 못하면 "확인할 수 없음", outbox-waiting "보냄 · 전파 대기" + "카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다"),
// docs/features/control-tower.md §5 '설정형 명령의 적용 확인'(못 미친 파드 이름과 그 파드의 판, 같은 명령을 다시 내지 않는다),
// docs/api/openapi.yaml CommandState.delivery.applyStatus enum, 계획 docs/review/plans/F-02-5.md '잔여 2026-12-03'(unackedTargets '<파드>:<판>'·'<파드>:-').

const OUTBOX_NOTE = '카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다';
const applyCheck = (applyStatus, over = {}) => ({ kind: 'APPLY_CHECK', applyStatus, ackedCount: 0, targetCount: 0, unackedTargets: [], ...over });

test('F025-CARD ①-1 C-T54 적용 확인 다섯 값은 d5 상태 표의 서로 다른 종류·배지 글이다(색만으로 나누지 않는다)', async () => {
  const { applyStatusView } = await load();
  const rows = [
    ['OUTBOX_WAITING', 'outbox-waiting', '보냄 · 전파 대기'],
    ['CHECKING', 'apply-checking', '적용 확인 중'],
    ['CONFIRMED', 'apply-confirmed', '적용 확인됨'],
    ['UNCONFIRMED', 'apply-unconfirmed', '적용 확인 안 됨'],
    ['UNKNOWN', 'apply-unknown', '확인할 수 없음'],
  ];
  assert.deepEqual(
    rows.map(([s]) => {
      const v = applyStatusView(applyCheck(s));
      return [s, v.kind, v.label];
    }),
    rows,
  );
  // 배지 글이 모두 다르다: 색이 없어도 글로 나뉜다
  const labels = rows.map(([s]) => applyStatusView(applyCheck(s)).label);
  assert.equal(new Set(labels).size, 5);
  // 확인됨은 success, 안 됨은 danger, 전파 대기는 warning 배지다
  assert.deepEqual(
    ['CONFIRMED', 'UNCONFIRMED', 'OUTBOX_WAITING'].map((s) => applyStatusView(applyCheck(s)).tone),
    ['success', 'danger', 'warning'],
  );
});

test('F025-CARD ①-2 C-T54 applyStatus가 null·없음·계약 밖 값이면 확인할 수 없음이고, 전파 대기는 d5 두 문장을 붙인다', async () => {
  const { applyStatusView } = await load();
  for (const s of [null, undefined, 'SOMETHING_NEW']) {
    const v = applyStatusView(applyCheck(s));
    assert.deepEqual([v.kind, v.label], ['apply-unknown', '확인할 수 없음'], String(s));
  }
  assert.equal(applyStatusView(applyCheck('OUTBOX_WAITING')).note, OUTBOX_NOTE);
});

test('F025-CARD ②-1 C-T54 적용 확인 안 됨은 판에 못 미친 파드 수와 파드마다 이름·판(받지 못했으면 판 없음)을 낸다', async () => {
  const { applyStatusView } = await load();
  const v = applyStatusView(applyCheck('UNCONFIRMED', { ackedCount: 3, targetCount: 5, unackedTargets: ['trust-svc-7c9d-2:-', 'trust-svc-7c9d-4:1764000000000'] }));
  assert.equal(v.kind, 'apply-unconfirmed');
  assert.equal(v.behindCount, 2);
  assert.deepEqual(v.behind, [
    { pod: 'trust-svc-7c9d-2', version: null },
    { pod: 'trust-svc-7c9d-4', version: '1764000000000' },
  ]);
  assert.deepEqual([v.acked, v.target], [3, 5]);
  // 다시 내지 않는다는 안내(control-tower §5)
  assert.match(v.note, /같은 명령을 다시 내지/);
});

test('F025-CARD ②-2 C-T54 파드 수를 못 받았으면 못 미친 파드 수는 이름 목록 길이이고, 콜론 없는 이름은 판 없음이다', async () => {
  const { applyStatusView } = await load();
  const v = applyStatusView({ kind: 'APPLY_CHECK', applyStatus: 'UNCONFIRMED', unackedTargets: ['ops-svc-a', 'ops-svc-b:12'] });
  assert.equal(v.behindCount, 2);
  assert.deepEqual(v.behind, [
    { pod: 'ops-svc-a', version: null },
    { pod: 'ops-svc-b', version: '12' },
  ]);
});

test('F025-CARD ③-1 C-T54 ACKED·DISPATCHED·APPROVED의 APPLY_CHECK은 applyStatus대로 카드 종류가 갈리고 ACK 갈래는 그대로다', async () => {
  const { commandCardState } = await load();
  const at = { nowMs: SEEN + 60_000, dispatchSeenAtMs: SEEN };
  const kinds = ['OUTBOX_WAITING', 'CHECKING', 'CONFIRMED', 'UNCONFIRMED', 'UNKNOWN'].map(
    (s) => commandCardState(commandState({ type: 'LOG_LEVEL', state: 'ACKED', delivery: applyCheck(s) }), at).kind,
  );
  assert.deepEqual(kinds, ['outbox-waiting', 'apply-checking', 'apply-confirmed', 'apply-unconfirmed', 'apply-unknown']);
  assert.equal(commandCardState(commandState({ type: 'FEATURE_OFF', state: 'APPROVED', delivery: applyCheck('OUTBOX_WAITING') }), at).kind, 'outbox-waiting');
  const unconf = commandCardState(commandState({ type: 'LOG_LEVEL', state: 'ACKED', delivery: applyCheck('UNCONFIRMED', { ackedCount: 1, targetCount: 2, unackedTargets: ['p-2:-'] }) }), at);
  assert.equal(unconf.apply?.behindCount, 1);
  // ACK 갈래(제어 gRPC)는 '적용 확인'(acked) 그대로
  assert.equal(commandCardState(commandState({ state: 'ACKED' }), at).kind, 'acked');
});

test('F025-CARD ③-2 C-T54 REVERTED·AUTO_EXPIRED는 되돌림·자동 만료 카드 그대로이고 그 단계의 적용 확인을 함께 싣는다', async () => {
  const { commandCardState } = await load();
  const at = { nowMs: SEEN + 60_000 };
  const rv = commandCardState(commandState({ type: 'LOG_LEVEL', state: 'REVERTED', delivery: applyCheck('UNCONFIRMED', { ackedCount: 1, targetCount: 2, unackedTargets: ['p-2:-'] }) }), at);
  assert.deepEqual([rv.kind, rv.apply?.kind], ['reverted', 'apply-unconfirmed']);
  const ae = commandCardState(commandState({ type: 'LOG_LEVEL', state: 'AUTO_EXPIRED', delivery: applyCheck('CONFIRMED', { ackedCount: 2, targetCount: 2 }) }), at);
  assert.deepEqual([ae.kind, ae.apply?.kind], ['auto-expired', 'apply-confirmed']);
  // ACK 갈래나 delivery가 없으면 적용 확인을 싣지 않는다
  assert.equal(commandCardState(commandState({ state: 'REVERTED', delivery: null }), at).apply, undefined);
});

test('F025-CARD ③-3 C-T54 적용 확인이 아직 움직이는 값(전파 대기·확인 중·안 됨·확인 불가)이면 다시 읽을 값이고 확인됨·ACK는 아니다', async () => {
  const { applyCheckMoving } = await load();
  assert.deepEqual(
    ['OUTBOX_WAITING', 'CHECKING', 'UNCONFIRMED', 'UNKNOWN', 'CONFIRMED', null].map((s) => applyCheckMoving(applyCheck(s))),
    [true, true, true, true, false, false],
  );
  assert.equal(applyCheckMoving({ kind: 'ACK', ackedCount: 1, targetCount: 3, unackedTargets: [] }), false);
  assert.equal(applyCheckMoving(null), false);
});

test('F-03-4 T10 C-T7 ②-4 ACKED(ack 다 참)·REVERT_PENDING(남은 시간)·REVERTED·AUTO_EXPIRED·REJECTED·SUCCEEDED는 d5 상태 표의 칸이다', async () => {
  const { commandCardState } = await load();
  const at = { nowMs: SEEN + 60_000 };
  const acked = commandCardState(commandState({ state: 'ACKED', delivery: { kind: 'ACK', ackedCount: 5, targetCount: 5, unackedTargets: [] } }), at);
  assert.equal(acked.kind, 'acked');
  assert.equal(acked.acked, 5);
  assert.equal(acked.target, 5);
  const expiresAt = new Date(SEEN + 60_000 + 581_000).toISOString();
  const rp = commandCardState(commandState({ state: 'REVERT_PENDING', approvalExpiresAt: expiresAt }), at);
  assert.equal(rp.kind, 'revert-pending');
  assert.equal(rp.remainingMs, 581_000);
  assert.equal(commandCardState(commandState({ state: 'REVERTED' }), at).kind, 'reverted');
  assert.equal(commandCardState(commandState({ state: 'AUTO_EXPIRED' }), at).kind, 'auto-expired');
  assert.equal(commandCardState(commandState({ state: 'REJECTED' }), at).kind, 'rejected');
  assert.equal(commandCardState(commandState({ type: 'SCALE_CHANGE', state: 'SUCCEEDED', delivery: null }), at).kind, 'done');
});

test('F-03-4 T9 C-T4 ①-1 승인 대기의 남은 시간은 기한 1ms 전에 1ms, 기한·그 뒤에는 0이다(음수로 세지 않는다)', async () => {
  const { commandCardState } = await load();
  const created = Date.parse('2026-11-23T11:00:00.000Z');
  const expires = created + APPROVAL_WINDOW_MS;
  const d = commandState({ type: 'DEGRADED_MODE', state: 'PENDING_APPROVAL', approvalExpiresAt: new Date(expires).toISOString(), canApprove: true, delivery: null });
  assert.deepEqual(
    [expires - 1, expires, expires + 5_000].map((nowMs) => {
      const s = commandCardState(d, { nowMs });
      return [s.kind, s.remainingMs];
    }),
    [
      ['pending-approval', 1],
      ['pending-approval', 0],
      ['pending-approval', 0],
    ],
  );
  // 만든 직후는 10분 그대로
  assert.equal(commandCardState(d, { nowMs: created }).remainingMs, APPROVAL_WINDOW_MS);
});
