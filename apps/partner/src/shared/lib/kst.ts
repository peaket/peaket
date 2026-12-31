// KST 표시(파트너 콘솔). 서버가 준 ISO 시각을 화면 문구로만 바꾼다.
// 모든 시각은 Asia/Seoul(+09:00) 고정이고, 실행 환경 시간대에 기대지 않는다.
const OFFSET_MS = 9 * 3_600_000;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'] as const;

function parts(value: string | Date | null | undefined) {
  if (value === null || value === undefined) return undefined;
  const at = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(at)) return undefined;
  const d = new Date(at + OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: WEEKDAY[d.getUTCDay()]!,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** '10/14(수) 20:00 KST'. 값이 없거나 모양이 틀리면 '—' */
export function kstStamp(value: string | Date | null | undefined): string {
  const p = parts(value);
  return p ? `${p.month}/${p.day}(${p.weekday}) ${pad(p.hour)}:${pad(p.minute)} KST` : '—';
}

/** '16:30 KST'(KST 시각만) */
export function kstTime(value: string | Date | null | undefined): string {
  const p = parts(value);
  return p ? `${pad(p.hour)}:${pad(p.minute)} KST` : '—';
}

/** 공연 시작 옆에 적는 입장·종료 시각. 공연 시작과 KST 날짜가 같으면 시각만, 다르면(자정 공연의 전날 입장 등) 날짜까지 적는다 */
export function kstTimeBeside(value: string | Date | null | undefined, startsAt: string | Date): string {
  if (value === null || value === undefined) return '—';
  return kstDate(value) === kstDate(startsAt) ? kstTime(value) : kstStamp(value);
}

/** '2026-11-15'(KST 날짜) */
export function kstDate(value: string | Date): string {
  const p = parts(value);
  return p ? `${p.year}-${pad(p.month)}-${pad(p.day)}` : '—';
}

/** 날짜·시각 입력 칸(datetime-local)의 값 '2027-01-10T20:00'. 저장된 시간대가 무엇이든 KST로 보인다. 틀린 값이면 '' */
export function kstInputValue(value: string | null | undefined): string {
  const p = parts(value);
  return p ? `${String(p.year).padStart(4, '0')}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}` : '';
}

/** 입력 칸의 값(KST 벽시계, 분까지)을 시간대가 붙은 ISO로 */
export const kstInputToIso = (value: string): string => (value.length === 16 ? `${value}:00+09:00` : value);

/** '10/15(목)'(KST 날짜) */
export function kstDayText(value: string | Date): string {
  const p = parts(value);
  return p ? `${p.month}/${p.day}(${p.weekday})` : '—';
}

/** '1월 5일(화)'(KST 날짜). 날짜만 있는 값('2027-01-05')도 그날로 보인다 */
export function kstDayLong(value: string | Date | null | undefined): string {
  const p = parts(value);
  return p ? `${p.month}월 ${p.day}일(${p.weekday})` : '—';
}

/** '2026년 12월 31일(목) 18:41'. 언제인지를 문장으로 알릴 때 쓴다 */
export function kstLong(value: string | Date | null | undefined): string {
  const p = parts(value);
  return p ? `${p.year}년 ${p.month}월 ${p.day}일(${p.weekday}) ${pad(p.hour)}:${pad(p.minute)}` : '—';
}

/** '2026.12.31(목) 18:41 KST'. 해까지 보여야 하는 표와 띠. */
export function kstFull(value: string | Date | null | undefined): string {
  const p = parts(value);
  return p ? `${p.year}.${pad(p.month)}.${pad(p.day)}(${p.weekday}) ${pad(p.hour)}:${pad(p.minute)} KST` : '—';
}

/** '2026.12.31(목) 18:41:05 KST'. 초까지 견주는 현장 기록 */
export function kstFullClock(value: string | Date | null | undefined): string {
  const p = parts(value);
  return p ? `${p.year}.${pad(p.month)}.${pad(p.day)}(${p.weekday}) ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} KST` : '—';
}
