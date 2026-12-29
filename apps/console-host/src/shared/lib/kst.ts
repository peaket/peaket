// 화면에 보이는 KST 날짜·시각 글. 서버가 준 ISO 시각을 그대로 보이지 않고 여기를 거친다(d5 §7 '시간대를 붙인 KST').
// 입력 칸의 KST 변환은 kst-input.ts가 맡는다.
const PARTS = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const NO_TIME = '—';

type Parts = Record<'year' | 'month' | 'day' | 'weekday' | 'hour' | 'minute' | 'second', string>;

function partsOf(iso: string | null | undefined): Parts | null {
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(t)) return null;
  return Object.fromEntries(PARTS.formatToParts(new Date(t)).map((p) => [p.type, p.value])) as Parts;
}

/** '20:05'. 값이 없거나 읽지 못하면 '—' */
export function kstClock(iso: string | null | undefined): string {
  const p = partsOf(iso);
  return p ? `${p.hour}:${p.minute}` : NO_TIME;
}

/** '12/28(월)'. 값이 없거나 읽지 못하면 '—' */
export function kstDate(iso: string | null | undefined): string {
  const p = partsOf(iso);
  return p ? `${p.month}/${p.day}(${p.weekday})` : NO_TIME;
}

/** '12/28(월) 21:43 KST'. 값이 없거나 읽지 못하면 '—' */
export function kstDateTime(iso: string | null | undefined): string {
  const p = partsOf(iso);
  return p ? `${p.month}/${p.day}(${p.weekday}) ${p.hour}:${p.minute} KST` : NO_TIME;
}

/** '2026.12.28(월) 21:43:05 KST'. 감사·법정 기록처럼 연도와 초까지 가려야 하는 곳에 쓴다 */
export function kstExact(iso: string | null | undefined): string {
  const p = partsOf(iso);
  return p ? `${p.year}.${p.month}.${p.day}(${p.weekday}) ${p.hour}:${p.minute}:${p.second} KST` : NO_TIME;
}
