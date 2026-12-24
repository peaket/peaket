// 알림 글의 링크 규칙(notify §4.8 '문자의 링크', ADR-0553). 문자에는 링크를 넣지 않는다. 알림톡이 문자로 바뀔 때 발송사가 붙이는
// 템플릿 버튼 주소만 예외이고, 그 주소는 팬 웹(PEAKET_PUBLIC_ORIGIN)이어야 한다.

const LINK = /(?:https?:\/\/|www\.)[^\s"'<>]+/gi;
/** 문서용으로 예약된 이름(RFC 2606·6761). 설정이 빠진 것이라 우리 주소로 보지 않는다 */
const RESERVED_HOST = /(^|\.)(?:example|test|invalid|localhost|example\.(?:com|net|org))$/;

export const linksIn = (text: string): string[] => text.match(LINK) ?? [];

/** 공연 이름처럼 밖에서 온 값이 문자·알림톡에 링크를 싣지 못하게 뺀다 */
export const withoutLinks = (text: string): string => (linksIn(text).length === 0 ? text : text.replace(LINK, ' ').replace(/\s{2,}/g, ' ').trim());

/** 우리 팬 웹의 https 주소인가. 출처가 정해지지 않았거나 예약 도메인이면 모두 아니다 */
export function isOwnLink(link: string, publicOrigin: string | undefined): boolean {
  if (!publicOrigin || !URL.canParse(publicOrigin) || !URL.canParse(link)) return false;
  const origin = new URL(publicOrigin);
  return origin.protocol === 'https:' && !RESERVED_HOST.test(origin.hostname) && new URL(link).origin === origin.origin;
}
