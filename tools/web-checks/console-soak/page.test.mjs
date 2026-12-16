// FE-T27 ⑦-20~22 화면 글에서 자료 값만 남기는 함수 시험(브라우저 없이 글만 넣는다).
// 자료가 멈춰도 화면의 'n초 전'과 시각은 계속 바뀐다. 그것이 남으면 '화면 값 멈춤'이 걸리지 않고 통과로 샌다.
// 지난 시간의 꼴은 화면 코드가 실제로 그리는 것이다: entry-live.ts의 ageText, rt-sales-value.ts의 freshness(소수·쉼표), 파트너 live.ts의 ageTextOf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invalidReasons, judge } from './judge.mjs';
import { dataText } from './page.mjs';
import { goodRecord } from './soak.test.fixtures.mjs';

const screen = ({ sold = '1,820', remaining = '580', age = '3초 전', clock = '09:41:05' }) =>
  `판매 중\n판매 ${sold}석 · 잔여 ${remaining}석\n실시간 표 ${age}\n마지막 갱신 ${clock}\n입장 비율 82%`;

test('FE-T27 ⑦-20 지난 시간과 시각만 다른 화면은 같은 글이 된다', () => {
  const base = dataText(screen({}));
  for (const age of ['0초 전', '47초 전', '2.4초 전', '1,204초 전', '1분 전', '59분 전', '2분 47초 전', '1시간 전', '12시간 5분 전']) {
    assert.equal(dataText(screen({ age })), base, age);
  }
  for (const clock of ['09:41', '23:59', '00:00:00', '17:11:43']) {
    assert.equal(dataText(screen({ clock })), base, clock);
  }
  assert.equal(dataText(screen({ age: '3분 20초 전', clock: '10:02' })), base);
});

test('FE-T27 ⑦-21 자료의 숫자는 그대로 남아, 하나만 달라도 다른 글이 된다', () => {
  const text = dataText(screen({}));
  for (const value of ['1,820', '580', '82%']) assert.ok(text.includes(value), `${value}이 남는다: ${text}`);
  assert.notEqual(dataText(screen({ sold: '1,821' })), text);
  assert.notEqual(dataText(screen({ remaining: '579' })), text);
  // 지난 시간 바로 앞에 붙은 자료, '전'이 없는 시간, 화면이 쓰는 다른 단위는 자료다
  assert.ok(dataText('1,820 3초 전').includes('1,820'));
  assert.notEqual(dataText('대기 15초'), dataText('대기 16초'));
  assert.notEqual(dataText('분당 판매 12'), dataText('분당 판매 13'));
  // 지난 시간과 시각뿐인 화면에는 남는 숫자가 없다
  assert.doesNotMatch(dataText('2분 47초 전 09:41:05 5초 전 09:41'), /\d/);
});

test('FE-T27 ⑦-22 자료가 멈추고 지난 시간만 흐르는 실행은 무효이고, 자료가 바뀌면 무효가 아니다', () => {
  for (const target of ['console', 'partner']) {
    const record = goodRecord(target);
    const at = (atMs) => `${Math.floor(atMs / 60_000)}분 ${(atMs / 1_000) % 60}초 전`;
    const run = (soldOf) => ({ ...record, samples: record.samples.map((s, i) => ({ ...s, text: dataText(screen({ sold: soldOf(i), age: at(s.atMs) })) })) });
    const frozen = run(() => '1,820');
    assert.match(invalidReasons(frozen).join('\n'), /화면 값/, target);
    assert.equal(judge(frozen).status, 'undetermined', target);
    assert.deepEqual(invalidReasons(run((i) => `${1_000 + i}`)), [], target);
  }
});
