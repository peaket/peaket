// SCR-031 인시던트 리플레이 모델 시험: 경보·명령·체크포인트를 한 시간축에 놓는 규칙(docs/features/control-tower.md §7).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandState, E } from '../../commands/model/commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const { auditRowOf } = await import('./audit.ts');
const { alertLanesOf, alertSpansOf, heldAt, heldCommandsOf, replaySceneOf } = await import('./replay.ts');

const T0 = Date.parse('2026-12-28T11:00:00.000Z');
const MIN = 60_000;
const at = (min) => new Date(T0 + min * MIN).toISOString();
const alert = (alertId, startMin, endMin, over = {}) => ({ alertId, status: endMin === undefined ? 'firing' : 'resolved', startsAt: at(startMin), ...(endMin === undefined ? {} : { endsAt: at(endMin) }), severity: 'SEV1', title: `${alertId} 경보`, kind: 'slo', ...over });
const command = (commandId, appliedMin, over = {}) => auditRowOf(commandState({ commandId, state: 'ACKED', createdAt: at(appliedMin), executedAt: at(appliedMin), ackedAt: at(appliedMin), ...over }));
const scene = (over = {}) => {
  const rows = over.rows ?? [];
  return replaySceneOf({ rows, heldRows: rows, checkpoints: [], alerts: [], fromMs: 0, nowMs: T0 + 60 * MIN, ...over });
};
const minutes = (ms) => (ms === null ? null : (ms - T0) / MIN);

test('SCR-031 ⑨-1 경보 시작 → 명령 → 경보 풀림이 한 시간축에 시간 순서로 놓이고, 같은 시각이면 경보가 명령보다 먼저다', () => {
  const { events, startMs, endMs } = scene({ alerts: [alert('pay', 0, 10)], rows: [command('c-1', 0), command('c-2', 4, { type: 'BOT_LEVEL' })] });
  assert.deepEqual(events.map((e) => [minutes(e.atMs), e.kind]), [[0, 'ALERT'], [0, 'REQUEST'], [0, 'ACK'], [4, 'REQUEST'], [4, 'ACK'], [10, 'RECOVER']]);
  assert.deepEqual([events[0].label, events[0].detail, events.at(-1).label], ['SEV1 경보 시작', 'pay 경보', 'SEV1 경보 풀림']);
  assert.deepEqual([minutes(startMs), minutes(endMs)], [0, 10]);
});

test('SCR-031 ⑨-2 고른 기간보다 먼저 걸린 경보는 기간의 시작부터 놓고 이미 걸려 있었다고 적는다. 기간 전에 풀린 것은 없다', () => {
  const alerts = [alert('early', -30, 5), alert('gone', -30, 0)];
  const [span, ...rest] = alertSpansOf(alerts, T0);
  assert.equal(rest.length, 0);
  assert.deepEqual([minutes(span.startedAtMs), minutes(span.fromMs), minutes(span.toMs)], [-30, 0, 5]);
  const [first] = scene({ alerts, fromMs: T0 }).events;
  assert.equal(first.label, 'SEV1 이미 걸려 있던 경보');
  assert.match(first.detail, /19:30:00 KST부터/);
});

test('SCR-031 ⑨-3 아직 걸려 있는 경보가 있으면 시간축이 마지막으로 받은 시각까지 이어지고, 풀림 사건은 지어내지 않는다', () => {
  const open = scene({ alerts: [alert('open', 0)] });
  assert.deepEqual(open.events.map((e) => e.kind), ['ALERT']);
  assert.equal(minutes(open.endMs), 60);
  assert.equal(minutes(scene({ alerts: [alert('closed', 0, 10)] }).endMs), 10);
  assert.deepEqual([scene().startMs, scene().endMs], [0, 0], '사건이 없다');
});

test('SCR-031 ⑨-4 그 시각에 걸려 있는 경보는 시작한 순간부터 풀리기 직전까지다', () => {
  const spans = alertSpansOf([alert('a', 0, 10), alert('b', 5)]);
  const firingAt = (ms) => heldAt(spans, ms).map((a) => a.alertId);
  assert.deepEqual(firingAt(T0 - 1), []);
  assert.deepEqual(firingAt(T0), ['a']);
  assert.deepEqual(firingAt(T0 + 10 * MIN - 1), ['a', 'b']);
  assert.deepEqual(firingAt(T0 + 10 * MIN), ['b']);
});

test('SCR-031 ⑨-5 명령은 적용된 때부터 되돌림·만료까지 걸려 있다. 입장 일시정지는 끝날 시각이 지나도 풀릴 때까지다(ADR-0721). 한 번 하면 끝인 명령과 적용되지 않은 명령은 세지 않는다', () => {
  const held = heldCommandsOf([
    command('stop', 0),
    command('reverted', 1, { state: 'REVERTED', updatedAt: at(7) }),
    command('expiring', 2, { type: 'LOG_LEVEL', expiresAt: at(12) }),
    command('held', 2, { type: 'ADMISSION_PAUSE', expiresAt: at(12) }),
    command('target', 3, { type: 'ADMISSION_TARGET' }),
    command('once', 4, { type: 'SALE_STOP', state: 'SUCCEEDED' }),
    command('failed', 5, { state: 'FAILED' }),
    command('waiting', 6, { state: 'PENDING_APPROVAL', executedAt: null, ackedAt: null }),
  ]);
  assert.deepEqual(held.map((c) => [c.commandId, minutes(c.fromMs), minutes(c.toMs)]), [['stop', 0, null], ['reverted', 1, 7], ['expiring', 2, 12], ['held', 2, null], ['target', 3, 18]]);
});

test('SCR-031 ⑨-6 뒤에 낸 같은 회차의 명령이 앞의 것을 덮으면 앞의 것은 거기서 끝난다. 다른 회차의 것은 덮지 않는다', () => {
  const other = E.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
  const held = heldCommandsOf([command('second', 5, { type: 'BOT_LEVEL' }), command('elsewhere', 3, { type: 'BOT_LEVEL', eventId: other }), command('first', 0, { type: 'BOT_LEVEL' })]);
  assert.deepEqual(held.map((c) => [c.commandId, minutes(c.toMs)]), [['first', 5], ['elsewhere', null], ['second', null]]);
});

test('SCR-031 ⑨-7 같은 경보가 여러 번 걸리면 그림에서 한 줄이다', () => {
  const lanes = alertLanesOf(alertSpansOf([alert('a', 0, 1), alert('b', 2, 3), alert('a', 4, 5)]));
  assert.deepEqual(lanes.map((l) => [l.alertId, l.spans.length]), [['a', 2], ['b', 1]]);
});
