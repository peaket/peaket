// 시야 제한석 알림 글(ADR-0720 결정 1, FE-T51). 좌석 화면, 배정 결과, 주문 화면, 예매 확인서가 같은 글을 쓴다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../i18n/phrase.ts';
import en from '../i18n/phrases/en.json' with { type: 'json' };
import ja from '../i18n/phrases/ja.json' with { type: 'json' };
import zh from '../i18n/phrases/zh.json' with { type: 'json' };
import { restrictedViewNotice } from './restricted-view.ts';

const SEATS = [
  { label: 'A구역 3열 1번', restrictedView: true },
  { label: 'A구역 3열 2번' },
  { label: 'A구역 3열 3번', restrictedView: true },
];

test('FE-T51 ⑦ 고른 좌석 가운데 시야 제한 좌석의 이름만 모아 알린다', () => {
  assert.equal(restrictedViewNotice(SEATS), '시야 제한 좌석: A구역 3열 1번, A구역 3열 3번. 무대 일부가 보이지 않을 수 있습니다');
});

test('FE-T51 ⑧ 시야 제한 좌석이 없으면 알리지 않는다', () => {
  assert.equal(restrictedViewNotice([SEATS[1]]), null);
  assert.equal(restrictedViewNotice([]), null);
});

test('FE-T51 ⑨ 알림 글은 세 언어 문구집에 있다', () => {
  for (const [locale, phrases] of Object.entries({ en, ja, zh })) {
    const text = createTranslator(locale, phrases).text(restrictedViewNotice([{ label: 'A-1', restrictedView: true }]));
    assert.match(text, /A-1/, locale);
    assert.doesNotMatch(text, /[가-힣]/, locale);
  }
});
