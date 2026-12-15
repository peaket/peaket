// 화면 문구 바꾸기(NFR-024, ADR-0461)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from './phrase.ts';

const en = createTranslator('en', {
  '판매 중': 'On sale',
  '{0}일 남음': '{0} days left',
  '{0} 포스터': 'Poster for {0}',
  '{0}부터': 'From {0}',
  '총 {0}개 중 {1}개': '{1} of {0}',
  '{0} 오픈': 'Opens {0}',
  '만 {0}세 이상': 'Ages {0}+',
  '이 회차는 <0/>까지': 'This show: until <0/>',
});

test('NFR-024 PHRASE ① 그대로 있는 문구를 바꾸고 앞뒤 공백은 지킨다', () => {
  assert.equal(en.text(' 판매 중 '), ' On sale ');
  assert.equal(en.text('판매\n   중'), 'On sale');
});

test('NFR-024 PHRASE ② 숫자가 든 문구는 숫자를 자리에 옮긴다(차례가 바뀌어도)', () => {
  assert.equal(en.text('12일 남음'), '12 days left');
  assert.equal(en.text('총 1,200개 중 3개'), '3 of 1,200');
});

test('NFR-024 PHRASE ③ 이름이 든 문구는 이름을 원문 그대로 둔다', () => {
  assert.equal(en.text('뮤지컬 별빛 정원 포스터'), 'Poster for 뮤지컬 별빛 정원');
  assert.equal(en.text('₩88,000부터'), 'From ₩88,000');
});

test('NFR-024 PHRASE ④ 날짜의 요일과 월일을 그 언어로 쓴다', () => {
  assert.equal(en.text('12/24(목) 19:00 오픈'), 'Opens 12/24 (Thu) 19:00');
  assert.equal(en.text('10월 5일'), 'Oct 5');
  assert.equal(createTranslator('ja', {}).text('12/24(목)'), '12/24(木)');
  assert.equal(createTranslator('zh', {}).text('2026년 1월 2일'), '2026年 1月2日');
});

test('NFR-024 PHRASE ⑤ 이어 붙인 글은 아는 조각만 바꾼다', () => {
  assert.equal(en.text('피켓 아레나 · 만 7세 이상'), '피켓 아레나 · Ages 7+');
  assert.equal(en.text('· 판매 중'), '· On sale');
  const named = createTranslator('en', { '회전하는 밤: 놀이공원': 'Spinning Night: Amusement Park' });
  assert.equal(named.text('회전하는 밤: 놀이공원 · 11/25(수)'), 'Spinning Night: Amusement Park · 11/25 (Wed)');
});

test('NFR-024 PHRASE ⑥ 모르는 글과 한국어는 그대로다', () => {
  assert.equal(en.text('정말 좋은 공연이었어요'), '정말 좋은 공연이었어요');
  assert.equal(createTranslator('ko', { '판매 중': 'x' }).text('판매 중'), '판매 중');
});

test('NFR-024 PHRASE ⑦ 요소가 낀 글은 틀째로 바꿔 어순을 옮긴다', () => {
  assert.equal(en.template('이 회차는 <0/>까지'), 'This show: until <0/>');
  assert.equal(en.template('없는 틀 <0/>'), undefined);
});

test('NFR-024 PHRASE ⑧ 값에 든 자리 글자({0})를 다시 해석하지 않는다', () => {
  assert.equal(en.text('총 {1}개 중 $&개'), '$& of {1}');
});

test('NFR-024 PHRASE ⑨ 짧은 틀이 이름의 끝 글자를 조사·단위로 잘못 읽지 않는다', () => {
  const t = createTranslator('en', { '{0}원': '{0} KRW', '{0}장 {1}로': '{0} tickets to {1}' });
  assert.equal(t.text('50,000원'), '50,000 KRW');
  assert.equal(t.text('뮤지컬 별빛 정원'), '뮤지컬 별빛 정원');
  assert.equal(t.text('소극장 대학로'), '소극장 대학로');
});

test('NFR-024 PHRASE ⑩ 요소 자리를 값으로 삼키지 않고, 번호가 붙은 글은 번호 뒤를 찾는다', () => {
  const t = createTranslator('en', { '수령 {0}': 'Pickup {0}', '수령 방식': 'Pickup method' });
  assert.equal(t.template('수령 방식<0/>'), undefined);
  assert.equal(t.template('수령 <0/>'), 'Pickup <0/>');
  assert.equal(t.text('1. 수령 방식'), '1. Pickup method');
  assert.equal(t.text('11월 23일 19:00 관람'), 'Nov 23 19:00 관람');
  assert.equal(createTranslator('en', { '{0}월 {1}일 {2}:{3} 관람': 'Attended {0}/{1} {2}:{3}' }).text('11월 23일 19:00 관람'), 'Attended 11/23 19:00');
});
