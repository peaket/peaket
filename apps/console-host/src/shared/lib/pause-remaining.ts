/** ops-svc가 풀어도 되는지 30초마다 보고, 적고, 화면이 다시 읽기까지의 시간 */
const CHECKING_SECONDS = 60;

/**
 * 입장 일시정지를 확인할 때까지 남은 시간('7:05'). 그때가 막 지나면 '확인 중'이고,
 * 더 지났는데도 일시정지면 정상이 아니라 멈춘 채 둔 것이라 '풀지 않음'이다(ADR-0721)
 */
export function remainingText(until: string, nowMs: number): string {
  const seconds = Math.ceil((Date.parse(until) - nowMs) / 1_000);
  if (!Number.isFinite(seconds)) return '';
  if (seconds <= -CHECKING_SECONDS) return '풀지 않음';
  if (seconds <= 0) return '확인 중';
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
