// 이름 뒤에 붙는 조사. '을(를)'처럼 둘을 함께 적지 않는다.
const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
const FINALS_PER_VOWEL = 28;

/** 마지막 한글 글자에 받침이 있는가. 한글로 끝나지 않으면(숫자·영문) 읽는 법을 몰라 null이다 */
function hasFinalConsonant(word: string): boolean | null {
  // 괄호와 따옴표는 읽지 않으므로 그 앞 글자를 본다: '표시 사항(휠체어석 포함)' → '항'
  const last = word.replace(/\([^()]*\)\s*$/, '').replace(/['"\s]+$/, '').at(-1);
  const code = last?.codePointAt(0) ?? 0;
  if (code < HANGUL_START || code > HANGUL_END) return null;
  return (code - HANGUL_START) % FINALS_PER_VOWEL !== 0;
}

/** '공연장' → '공연장을', '아티스트' → '아티스트를'. 읽는 법을 모르면 '‘LUMEN’ 항목을' */
export function withObjectParticle(word: string): string {
  const isClosed = hasFinalConsonant(word);
  if (isClosed === null) return `‘${word}’ 항목을`;
  return `${word}${isClosed ? '을' : '를'}`;
}
