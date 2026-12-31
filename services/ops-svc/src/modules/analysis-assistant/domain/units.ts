// 값의 단위(docs/features/analytics.md §8.6.5). 화면의 말과 자릿수는 화면이 정한다.
export const UNITS = ['NONE', 'SEAT', 'PERSON', 'COUNT', 'TICKET', 'WON', 'RATIO', 'MINUTE', 'MILLISECOND', 'MULTIPLE'] as const;
export type Unit = (typeof UNITS)[number];
