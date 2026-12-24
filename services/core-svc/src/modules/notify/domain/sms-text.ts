// 문자(SMS·LMS) 본문을 통신사가 받는 글자로 맞춘다(notify §4.10.2 '문자로 보낼 수 있는 글자').
// Solapi는 EUC-KR(완성형 한글 2,350자·한자·기호) 밖의 글자가 있으면 1029로 거절한다. 알림톡·메일·웹 푸시의 원문은 바꾸지 않는다.

/** EUC-KR 두 바이트 글자(KS X 1001). 해독기는 확장 완성형(CP949)까지 읽으므로 두 바이트가 모두 0xA1~0xFE인 자리만 모은다 */
const EUC_KR: ReadonlySet<string> = (() => {
  const decoder = new TextDecoder('euc-kr');
  const out = new Set<string>();
  for (let lead = 0xa1; lead <= 0xfe; lead += 1) {
    for (let trail = 0xa1; trail <= 0xfe; trail += 1) {
      const chars = [...decoder.decode(Uint8Array.of(lead, trail))];
      if (chars.length === 1 && chars[0] !== '\ufffd') out.add(chars[0]!);
    }
  }
  return out;
})();
const isSendable = (ch: string): boolean => ch === '\n' || (ch >= ' ' && ch <= '~') || EUC_KR.has(ch);

/** 모양이나 뜻이 같은 글자로 바꾼다. 유니코드 분해로 풀리지 않는 것만 둔다 */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  '\t': ' ', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2212': '-',
  '\u2022': '·', '\u22c5': '·', '\u30fb': '·', '\u301c': '~', '\u20a9': '￦', '\u20ac': 'EUR', '\u00a9': '(C)', '\u00ae': '(R)',
  '\u2764': '♥', '\u2b50': '★', '\u27a1': '→', '\u0131': 'i',
};

const LEAD = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const VOWEL = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
const TAIL = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];

function sendableOf(ch: string): string {
  if (isSendable(ch)) return ch;
  const mapped = REPLACEMENTS[ch];
  if (mapped !== undefined) return mapped;
  // 완성형에 없는 한글(펲·뷁)은 자모로 풀어 읽을 수 있게 남긴다
  const syllable = ch.codePointAt(0)! - 0xac00;
  if (syllable >= 0 && syllable < 11_172) return `${LEAD[Math.floor(syllable / 588)]}${VOWEL[Math.floor((syllable % 588) / 28)]}${TAIL[syllable % 28]}`;
  // é → e, Ａ·𝐀 → A처럼 악센트와 모양만 다른 글자는 바탕 글자로 바꾼다
  const base = [...ch.normalize('NFKD').replace(/\p{M}/gu, '')].map((c) => REPLACEMENTS[c] ?? c).join('');
  if (base !== '' && [...base].every(isSendable)) return base;
  // 바꿀 수 없는 글자·숫자는 자리를 남겨 이름이 다른 말로 읽히지 않게 한다. 이모지·보이지 않는 글자는 뜻이 없어 뺀다
  return /[\p{L}\p{N}]/u.test(ch) ? '□' : '';
}

/** 문자로 보낼 글. 고칠 글자가 없으면 받은 글 그대로다. 길이(90바이트)는 이 결과로 잰다 */
export function smsText(raw: string): string {
  const text = raw.normalize('NFC');
  if ([...text].every(isSendable)) return text;
  return [...text]
    .map(sendableOf)
    .join('')
    .replace(/ {2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}
