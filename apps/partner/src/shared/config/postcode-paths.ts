// 카카오 우편번호 검색을 여는 화면(공연 등록·등록 정보 고치기)의 주소 판정(ADR-0507 결정 5).
// proxy가 CSP를 정할 때와 화면이 문서를 새로 열지 정할 때 같은 판정을 쓴다. proxy가 가져오므로 React를 가져오지 않는다.
const POSTCODE_PATH = /^\/events\/(?:new|[^/]+\/edit)$/;

export const isPostcodePath = (pathname: string): boolean => POSTCODE_PATH.test(pathname);
