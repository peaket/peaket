const SAVED_AT = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 초안의 저장 시각(한국 시각, '12월 27일 14:32') */
export const savedAtText = (at: number | string): string => SAVED_AT.format(new Date(at));
/** 방금 한 저장의 시각('14:32') */
export const clockText = (at: number | string): string => CLOCK.format(new Date(at));
