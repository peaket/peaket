// 추가 오픈(ADR-0707)의 화면 판단과 두 서버에 차례로 쓰는 일.
// 좌석을 푸는 시각은 구매 서버가, 추가 오픈 일정은 공연 서버가 갖는다. 좌석이 먼저다: 거꾸로 하면 열 좌석이 없는 추가 오픈을 팬에게 알린다.
import type { ExtraOpen, ReservedSeat } from '@peaket/api-client/model';

const DAY_MS = 24 * 60 * 60_000;
const STEP_MS = 5 * 60_000;
/** 서버가 한 번에 받는 좌석 수(openapi PutPartnerEventReservedSeatScheduleBody) */
const SEATS_PER_REQUEST = 200;

/** 아직 열리지 않은 예정. 목록은 최근 것부터다 */
export const upcomingOf = (items: readonly ExtraOpen[], nowMs: number): ExtraOpen | undefined => items.find((x) => x.status === 'SCHEDULED' && Date.parse(x.opensAt) > nowMs);

/** 그 시각에 함께 풀릴 좌석. 초대권이 나간 좌석은 풀리지 않는다 */
export const seatsOpeningAt = (seats: readonly ReservedSeat[], opensAt: string): ReservedSeat[] => seats.filter((s) => !s.invited && s.releaseAt !== undefined && Date.parse(s.releaseAt) === Date.parse(opensAt));

/** 방금 취소한 추가 오픈. 그 시각이 아직 오지 않아 좌석이 알리지 않은 채 풀릴 수 있다 */
export function justCancelledOf(items: readonly ExtraOpen[], nowMs: number): ExtraOpen | undefined {
  const latest = items[0];
  return latest?.status === 'CANCELLED' && Date.parse(latest.opensAt) > nowMs ? latest : undefined;
}

/** 보내기 전에 화면이 알려 줄 것. 다른 공연과의 간격은 서버가 본다 */
export function extraOpenTimeIssue(opensAtMs: number, nowMs: number, saleEndsAt: string): string | null {
  if (Number.isNaN(opensAtMs)) return '여는 시각을 골라 주세요.';
  if (opensAtMs % STEP_MS !== 0) return '5분 단위로 골라 주세요.';
  if (opensAtMs <= nowMs + DAY_MS) return '지금부터 24시간 뒤보다 늦은 시각을 골라 주세요.';
  if (opensAtMs >= Date.parse(saleEndsAt)) return '온라인 판매가 끝나는 시각보다 앞서야 합니다.';
  return null;
}

/** 좌석의 풀 시각은 바뀌었는데 추가 오픈을 등록하지 못했다. 그대로 두면 알리지 않은 채 그 시각에 풀린다 */
export class SeatsScheduledOnly extends Error {
  constructor(override readonly cause: unknown) {
    super('추가 오픈을 등록하지 못했다');
    this.name = 'SeatsScheduledOnly';
  }
}

export interface ExtraOpenWrites {
  scheduleSeats: (reservationIds: string[], releaseAt: string | null) => Promise<void>;
  register: (opensAt: string) => Promise<void>;
}

/** 여러 번에 나눠 보내다 끊겨도 같은 시각으로 다시 하면 이어진다 */
export async function scheduleSeats(seats: readonly ReservedSeat[], releaseAt: string | null, write: ExtraOpenWrites['scheduleSeats']): Promise<void> {
  const ids = seats.map((s) => s.reservationId);
  for (let from = 0; from < ids.length; from += SEATS_PER_REQUEST) await write(ids.slice(from, from + SEATS_PER_REQUEST), releaseAt);
}

export async function openSeatsAt(seats: readonly ReservedSeat[], opensAt: string, writes: ExtraOpenWrites): Promise<void> {
  await scheduleSeats(seats, opensAt, writes.scheduleSeats);
  try {
    await writes.register(opensAt);
  } catch (e) {
    throw new SeatsScheduledOnly(e);
  }
}
