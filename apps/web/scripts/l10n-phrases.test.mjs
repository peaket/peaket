// 화면 문구집이 화면 코드와 맞는지(FE-T19, NFR-024, ADR-0461). 새 한국어 문구를 쓰고 번역을 빠뜨리면 여기서 실패한다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPhrases, extractPhrases, LANGS, readPhrases } from './l10n-phrases.mjs';

const found = extractPhrases();

test('FE-T19 L10N-PHRASE ① 화면 코드의 한국어 문구가 세 언어 문구집에 모두 있고 자리 표시가 같다', () => {
  assert.ok(found.size > 3000, `뽑은 문구가 너무 적다: ${found.size}`);
  const problems = checkPhrases(found).map((p) => `${p.lang} ${p.why} ${p.file}: ${p.key}`);
  assert.deepEqual(problems, [], '빠진 문구는 node apps/web/scripts/l10n-phrases.mjs --missing <파일>로 뽑는다');
});

test('FE-T19 L10N-PHRASE ② 번역문에 한글이 남아 있지 않다', () => {
  for (const lang of LANGS) {
    const left = Object.entries(readPhrases(lang)).filter(([, text]) => /[가-힣]/.test(text));
    assert.deepEqual(left, [], lang);
  }
});

test('FE-T19 L10N-PHRASE ③ 화면에서 사라진 문구가 문구집에 남아 있지 않다', () => {
  for (const lang of LANGS) assert.deepEqual(Object.keys(readPhrases(lang)).filter((k) => !found.has(k)), [], lang);
});
