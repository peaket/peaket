// 가입 마무리(ADR-0203): 닉네임 규칙 결정 2와 같다(화면 apps/web signup.ts nicknameProblem). 쓰는 닉네임은 고정 셋
const nickKey = (v: string) => v.normalize('NFC').trim().normalize('NFKC').toLowerCase();
const TAKEN = new Set(['지민', '피켓', 'peaket'].map(nickKey));
/** 규칙(결정 2)에 맞지 않는 닉네임인가 */
export function nicknameInvalid(raw: string) {
  const v = raw.normalize('NFC').trim();
  if (v.length === 0 || v.length > 64) return true;
  if (!/^[\p{L}\p{M}\p{N}_.\-]+(?: [\p{L}\p{M}\p{N}_.\-]+)*$/u.test(v)) return true;
  if (/\u20E3|\p{Default_Ignorable_Code_Point}|\p{Extended_Pictographic}/u.test(v)) return true;
  const gs = [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(v)].map((x) => x.segment);
  if (gs.some((g) => (g.match(/\p{M}/gu)?.length ?? 0) > 3)) return true;
  return gs.length < 2 || gs.length > 12;
}
export const nicknameTaken = (raw: string) => TAKEN.has(nickKey(raw));
