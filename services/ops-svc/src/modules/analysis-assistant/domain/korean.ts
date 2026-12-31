// 이름 뒤에 붙는 조사를 받침에 맞춘다. 한글로 끝나지 않는 이름은 읽는 소리를 알 수 없어 둘 다 적는다.
export function withParticle(word: string, [closed, open]: readonly [string, string]): string {
  const last = word.at(-1) ?? '';
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11_171) return /[0-9A-Za-z]/.test(last) ? `${word}${open === '가' ? '이(가)' : `${closed}(${open})`}` : `${word}${closed}`;
  return `${word}${code % 28 === 0 ? open : closed}`;
}
