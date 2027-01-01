// 위 상태 바의 '일시정지 mm:ss'(d5 §3.3, ADR-0721). 끝날 시각이 막 지난 동안은 서버가 확인하는 중이라 아직 '풀지 않음'이 아니다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { remainingText } from './pause-remaining.ts';

const UNTIL = '2027-01-01T08:24:27.000Z';
const at = (seconds) => remainingText(UNTIL, Date.parse(UNTIL) + seconds * 1_000);

test('SCR-030 위 상태 바는 남은 시간, 확인하는 1분, 그 뒤의 풀지 않음을 차례로 말한다', () => {
  assert.equal(at(-425), '7:05');
  assert.equal(at(0), '확인 중');
  assert.equal(at(59), '확인 중');
  assert.equal(at(60), '풀지 않음');
});
