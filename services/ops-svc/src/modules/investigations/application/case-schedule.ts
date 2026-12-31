// 회차 일정과 거기서 나오는 조사 기한: 원천 보존 끝, 표 취소 마감, 공연 시작.
import type { SaleScheduleSource } from '../../readiness/index.js';
import { problem } from '../domain/investigation.js';

const DAY_MS = 86_400_000;
/** 판매는 공연 시작 24시간 전에 끝난다. 공연일 + 30일은 판매 끝 + 31일이다 */
const IP_KEEP_MS = 31 * DAY_MS;
const REDUCED_KEEP_MS = 366 * DAY_MS;

export async function scheduleOf(source: SaleScheduleSource, eventId: string) {
  const schedule = await source.get(eventId);
  if (!schedule) throw problem('not-found', 404, '회차를 찾을 수 없습니다');
  return schedule;
}

/** 조사 기록을 나눠 두는가(PEAKET_INV_KEEP_REDUCED, ADR-0668 결정 4·6). 비우면 켠 것이고, 모르는 값이면 짧은 쪽으로 본다. inv-ingest의 파기 작업과 같은 값을 읽는다 */
export function keepReducedFromEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env.PEAKET_INV_KEEP_REDUCED?.trim();
  return raw === undefined || raw === '' || raw === 'on';
}

/** 사건에 이어지지 않은 회차 기록과 조사 원천을 함께 두는 기간. 판매 끝부터 잰다 */
export const eventRecordKeepMs = (keepReduced: boolean): number => (keepReduced ? REDUCED_KEEP_MS : IP_KEEP_MS);

/** 조사 원천(단계·연결) 보존 끝: 나눠 두면 공연일 + 1년, 아니면 공연일 + 30일. 지나면 원천을 읽지 않고 410이다 */
export function sourceExpiresAt(schedule: { saleEndsAtMs: number }, keepReduced = false): number {
  return schedule.saleEndsAtMs + eventRecordKeepMs(keepReduced);
}

/** 원래 IP와 행동 요약을 없애는 때: 공연일 + 30일 */
export function ipExpiresAt(schedule: { saleEndsAtMs: number }): number {
  return schedule.saleEndsAtMs + IP_KEEP_MS;
}

/** 표 취소 마감: 판매 끝 2시간 전. 이 뒤로는 취소 조치를 요청할 수 없다 */
export function cancelDeadlineAt(schedule: { saleEndsAtMs: number }): number {
  return schedule.saleEndsAtMs - 2 * 3_600_000;
}

/** 공연 시작 [가정]: 판매 끝 + 24시간. 소명 기한은 이보다 앞이어야 한다 */
export function showStartsAt(schedule: { saleEndsAtMs: number }): number {
  return schedule.saleEndsAtMs + 24 * 3_600_000;
}
