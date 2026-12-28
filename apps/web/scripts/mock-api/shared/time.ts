export const DAY = 24 * 60 * 60_000;
/** 한국 시각과 UTC의 차이 */
export const KST = 9 * 60 * 60_000;
export const iso = (ms: number) => new Date(ms).toISOString();
