/** 객체의 원형을 바꾸는 데 쓰이는 키. 결제사 웹훅·응답 어느 깊이에 있어도 받지 않는다(docs/security/asvs/settlement.md v5.0.0-15.3.6) */
const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor']);

/**
 * 결제사 웹훅·응답 글을 JSON으로 푼다.
 * @throws SyntaxError JSON이 아니거나 원형을 바꾸는 키가 있다
 */
export function parseProviderJson(text: string): unknown {
  return JSON.parse(text, (key, value: unknown) => {
    if (PROTOTYPE_KEYS.has(key)) throw new SyntaxError('받지 않는 키가 있다');
    return value;
  }) as unknown;
}
