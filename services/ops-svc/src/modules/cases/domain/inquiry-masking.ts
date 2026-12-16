// 문의 본문 속 계좌번호처럼 보이는 숫자열 찾기·가리기(F-06-5 K4, SCR-045 문의 기록).
// 규칙의 정본은 docs/security/asvs/support.md '§7②6호' 행과 docs/design/d5-screen-blueprint.md §5.30이다
// ("담당자 화면(SCR-045)은 같은 패턴을 가려 보인다"). 팬 웹 apps/web/src/_pages/inquiry-new/model/account.ts와 같은 규칙이고
// 두 곳은 같은 시험 값으로 묶는다(test/inquiry-masking.test.ts). 바꿀 글만 다르다(담당자 화면은 '(계좌번호 가림)').
// 응답에 싣는 글만 바꾸고 저장값(core 문의 원장)은 바꾸지 않는다. 잘못 찾아도 저장값은 그대로다.
const CANDIDATE = /\d[\d -]{8,20}\d/g;

export interface AccountMatch {
  readonly index: number;
  readonly text: string;
}

export function findAccountNumbers(text: string): AccountMatch[] {
  const found: AccountMatch[] = [];
  for (const m of text.matchAll(CANDIDATE)) {
    const raw = m[0];
    const index = m.index ?? 0;
    const digits = raw.replace(/[ -]/g, '');
    if (digits.length < 10 || digits.length > 14) continue;
    // 휴대폰 번호(01x), PEAKET 예매번호(20으로 시작하는 13자리), 주문번호(ord- 뒤)는 뺀다
    if (/^01[016789]/.test(digits)) continue;
    if (/^20\d{11}$/.test(digits)) continue;
    if (text.slice(Math.max(0, index - 4), index).toLowerCase() === 'ord-') continue;
    found.push({ index, text: raw });
  }
  return found;
}

/** 찾은 숫자열을 바꿀 글로 바꾼다(기본 '(계좌번호 가림)') */
export function maskAccountNumbers(text: string, replacement = '(계좌번호 가림)'): string {
  const matches = findAccountNumbers(text);
  let out = text;
  // 뒤에서부터 바꾼다. 앞에서부터 바꾸면 글자 수가 달라져 뒤쪽 위치가 밀린다
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const m = matches[i]!;
    out = `${out.slice(0, m.index)}${replacement}${out.slice(m.index + m.text.length)}`;
  }
  return out;
}
