// datetime-local 칸을 KST로 쓰는 변환. 칸 이름이 'KST'인 곳은 기기 시간대와 상관없이 KST 값을 보이고 받는다.
const KST_MS = 9 * 60 * 60_000;

/** ISO 시각 → 'YYYY-MM-DDTHH:mm'(KST). 읽지 못하면 빈 글 */
export function toKstInput(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + KST_MS).toISOString().slice(0, 16) : '';
}

/** 'YYYY-MM-DDTHH:mm'(KST) → ISO(UTC). 비었거나 꼴이 틀리면 null(칸을 지운 때 예외를 내지 않는다) */
export function fromKstInput(value: string): string | null {
  const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? Date.parse(`${value}:00+09:00`) : Number.NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** 'HH:MM:SS KST'(위 상태 바 시계) */
export function kstClockText(ms: number): string {
  return `${new Date(ms + KST_MS).toISOString().slice(11, 19)} KST`;
}
