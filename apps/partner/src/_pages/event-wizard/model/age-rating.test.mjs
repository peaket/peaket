// 관람 연령 칸의 값(SCR-021 1단계, ADR-0507 결정 6, 계획 WI-07). 글자 → 고른 값, 고른 값 → 계약의 글자를 순수 함수로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageRatingText, parseAgeRating } from './age-rating.ts';

test('WI-07 ① 전체 관람가와 만 N세 이상(1~19)을 읽고, 보낼 때는 계약의 글자 그대로다', () => {
  assert.deepEqual(parseAgeRating('전체 관람가'), { kind: 'ALL' });
  assert.deepEqual(parseAgeRating('만 7세 이상'), { kind: 'MIN', age: 7 });
  assert.equal(ageRatingText('ALL'), '전체 관람가');
  assert.equal(ageRatingText('MIN', 7), '만 7세 이상');
  // 두 끝
  for (const age of [1, 19]) {
    assert.deepEqual(parseAgeRating(`만 ${age}세 이상`), { kind: 'MIN', age });
    assert.equal(ageRatingText('MIN', age), `만 ${age}세 이상`);
  }
});

test('WI-07 ② 빈 글은 아직 고르지 않은 것(null)이다', () => {
  assert.equal(parseAgeRating(''), null);
});

test('WI-07 ③ 그 꼴이 아닌 옛 값과 범위를 벗어난 나이는 글자를 바꾸지 않고 OTHER로 돌려준다', () => {
  // 07은 MIN으로 읽으면 다시 적을 때 글자가 바뀐다(바꾸지 않은 값을 보내게 된다)
  for (const text of ['만 0세 이상', '만 20세 이상', '만 07세 이상', '만 7.5세 이상', '만 7세 이상(보호자 동반)', '미취학 아동 입장 불가', '15세 이용가']) {
    assert.deepEqual(parseAgeRating(text), { kind: 'OTHER', text }, text);
  }
});
