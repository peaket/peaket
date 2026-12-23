// 화면에 적는 시각. 늘 한국 시각(Asia/Seoul) 24시간 표기다.
const formatter = (withSeconds: boolean) =>
  new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}), hourCycle: 'h23', timeZone: 'Asia/Seoul' });
const hourMinute = formatter(false);
const hourMinuteSecond = formatter(true);

/** 읽지 못하는 시각이면 '-' */
export function kstTime(at: string | number | undefined, o: { seconds?: boolean } = {}): string {
  const date = new Date(at ?? Number.NaN);
  if (Number.isNaN(date.getTime())) return '-';
  return (o.seconds ? hourMinuteSecond : hourMinute).format(date);
}
