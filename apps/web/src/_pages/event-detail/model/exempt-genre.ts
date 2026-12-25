// 공연법 적용 대상이 아닌 것으로 보는 장르(POL-001). 이 입장권에는 본인확인의 법정 의무가 없어,
// 연계정보는 별도 동의가 있어야 쓴다(정보통신망법 §23의5④, ADR-0550). 자료로 가를 수 있는 것은 '팬미팅'뿐이다.
const EXEMPT_GENRES: ReadonlySet<string> = new Set(['팬미팅']);

/** 이 장르의 입장권에 연계정보 별도 동의가 필요한가 */
export const needsCiConsent = (genre: string | undefined): boolean => genre !== undefined && EXEMPT_GENRES.has(genre);
