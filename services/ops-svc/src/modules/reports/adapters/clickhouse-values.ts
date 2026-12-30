// ClickHouse FORMAT JSON의 값 읽기. 64비트 정수는 글자로 오고 튜플은 배열로 온다.
export const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
export const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN);
export const optionalNum = (v: unknown): number | undefined => {
  if (v === null || v === undefined) return undefined;
  const n = num(v);
  return Number.isFinite(n) ? n : undefined;
};
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const rowsOf = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
