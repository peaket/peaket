// 한국어 글자가 들어 있는가. 모든 화면의 JSX 런타임이 쓰므로 이 한 줄만 따로 둔다(jsx/swap.ts)
export const hasKorean = (s: string): boolean => /[가-힣]/.test(s);
