// SCR-042 소명 글(2,000자) 검증(CMP-063, openapi createAppeal.body maxLength 2000).
// 예매 제한·부정 예매 소명이 같은 규칙을 쓴다. 이 파일은 node --test가 타입 지우기로 그대로 읽는다(타입 문법 없음).
export const APPEAL_MAX_LENGTH = 2_000;

const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** 화면이 세는 글자: NFC 정규화 뒤 제로 폭·제어 문자를 지우고 앞뒤 공백을 지운 글자 수 */
const len = (s: string): number => Array.from(s).length;
const clean = (s: string): string => s.normalize('NFC').replace(ZERO_WIDTH, '').replace(CONTROL, '').trim();

export function appealContentError(text: string): string | undefined {
  const n = len(clean(text));
  if (n === 0) return '소명 내용을 1자 이상 적어 주세요';
  if (n > APPEAL_MAX_LENGTH) return `소명 내용은 ${APPEAL_MAX_LENGTH.toLocaleString('ko-KR')}자까지 쓸 수 있습니다`;
  return undefined;
}
