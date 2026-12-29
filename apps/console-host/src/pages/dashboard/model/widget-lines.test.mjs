// 위젯 그래프의 선(model/widget-lines.ts): 조회가 준 지난 값에 흐름의 새 값을 잇는 규칙.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../ui/board.test.resolve.mjs', import.meta.url);
const { WidgetLines, LINE_GAP_MS } = await import('./widget-lines.ts');

const FROM = Date.parse('2026-12-29T12:00:00Z');
const at = (seconds) => new Date(FROM + seconds * 1_000).toISOString();
const start = () => new WidgetLines({ from: at(0), stepSeconds: 15, lines: { perSecond: [1, null, 3], p99Seconds: [0.1, 0.2, 0.3] } });
const seconds = (points) => points.map((p) => [(p.x - FROM) / 1_000, p.y]);

test('SCR-029 지난 값 뒤에 흐름의 값을 같은 이름의 칸으로 잇고, 이미 가진 시각의 값은 두 번 그리지 않는다', () => {
  const lines = start();
  lines.push({ at: at(29), perSecond: 9, p99Seconds: 9 });
  lines.push({ at: at(31), perSecond: 4, p99Seconds: null });
  const { perSecond, p99Seconds } = lines.points();
  assert.deepEqual(seconds(perSecond), [[0, 1], [15, null], [30, 3], [31, 4]]);
  assert.deepEqual(seconds(p99Seconds).at(-1), [31, null]);
});

test('SCR-029 원천이 끊긴 값은 0이 아니라 빈 점이고, 시각이 없는 값은 버린다', () => {
  const lines = start();
  lines.push({ at: at(31), error: 'source-unavailable' });
  lines.push({});
  assert.deepEqual(seconds(lines.points().perSecond).at(-1), [31, null]);
});

test('SCR-029 15분이 지난 점은 그리지 않는다', () => {
  const lines = start();
  lines.push({ at: at(15 * 60 + 16), perSecond: 7, p99Seconds: 0.1 });
  assert.deepEqual(seconds(lines.points().perSecond), [[30, 3], [916, 7]]);
});

test('SCR-029 흐름이 30초 넘게 끊겼다 이어지면 뒤처졌다고 알린다(사이를 이어 그리지 않고 지난 값을 다시 받는다)', () => {
  const lines = start();
  assert.equal(lines.isBehind({ at: at(30 + LINE_GAP_MS / 1_000) }), false);
  assert.equal(lines.isBehind({ at: at(31 + LINE_GAP_MS / 1_000) }), true);
});
