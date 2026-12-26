// SCR-032 계약 응답을 칸마다 꺼내는 도우미. 서버 값은 모양을 믿지 않고 꺼낼 때마다 좁힌다.
export const text = (v: unknown): string => (typeof v === 'string' ? v : '');
export const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
export const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
