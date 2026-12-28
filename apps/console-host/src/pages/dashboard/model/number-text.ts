/** 수를 천 단위로 쓴다(ko-KR) */
export const fmt = (n: number, digits = 0): string => n.toLocaleString('ko-KR', { maximumFractionDigits: digits });
