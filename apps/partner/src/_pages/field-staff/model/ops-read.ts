// SCR-037 현장 운영 응답을 읽는 작은 함수들: 칸의 꼴 확인과 시각·경과 글.
// 시각은 모두 KST(Asia/Seoul) 고정이고 실행 환경 시간대에 기대지 않는다.

/** 응답에 없는 값의 자리. 0이나 빈 글로 지어내지 않는다 */
export const NO_SOURCE = '원천 없음';

const KST_TIME = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const KST_CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
export const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const isoOf = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/** '17:12 KST'. 값이 없거나 모양이 틀리면 null */
export function kstTimeOf(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(at) ? `${KST_TIME.format(new Date(at))} KST` : null;
}

/** '17:00:44 KST'(이상 표시 시각) */
export function kstClockOf(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(at) ? `${KST_CLOCK.format(new Date(at))} KST` : null;
}

/** 'n초 전'·'n분 전'·'n시간 n분 전' */
export function ageTextOf(seconds: number): string {
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  return `${hours}시간 ${minutes % 60}분 전`;
}
