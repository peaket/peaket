// SCR-037 현장 운영 응답을 읽는 작은 함수들: 칸의 꼴 확인과 시각·경과 글.
// 시각은 모두 연·월·일까지 KST로 적는다. 공연 전날 연 화면과 며칠 뒤 다시 연 화면에서 같은 시각이 다른 날로 읽히지 않게 한다.
import { kstFull, kstFullClock } from '@/shared/lib/kst';

/** 응답에 없는 값의 자리. 0이나 빈 글로 지어내지 않는다 */
export const NO_SOURCE = '정보 없음';

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
export const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const isoOf = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

const dateOf = (value: string | number | null | undefined): Date | null => {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

/** '2026.10.25(일) 17:12 KST'. 값이 없거나 모양이 틀리면 null */
export function kstTimeOf(value: string | number | null | undefined): string | null {
  const date = dateOf(value);
  return date && kstFull(date);
}

/** '2026.10.25(일) 17:00:44 KST'(기기 동기화·이상 표시 시각) */
export function kstClockOf(value: string | number | null | undefined): string | null {
  const date = dateOf(value);
  return date && kstFullClock(date);
}

/** 'n초 전'·'n분 전'·'n시간 n분 전' */
export function ageTextOf(seconds: number): string {
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  return `${hours}시간 ${minutes % 60}분 전`;
}
