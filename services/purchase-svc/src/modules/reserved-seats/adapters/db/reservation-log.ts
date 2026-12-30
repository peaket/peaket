// 유보석과 초대권의 바뀐 기록(seat_reservation_event). 두 저장소가 자기 트랜잭션 안에서 부른다.
import { type Clock, type DbTransaction, uuidv7 } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { ReservationActor } from '../../domain/reserved-seat.js';

export type ReservationLogKind = 'RESERVED' | 'RELEASED' | 'RESCHEDULED' | 'INVITED' | 'TICKET_ISSUED' | 'PRINTED' | 'REISSUED' | 'RECLAIMED' | 'EVENT_CANCELLED' | 'PERSONAL_DATA_CLEARED';

export interface ReservationLogEntry {
  readonly eventId: string;
  readonly kind: ReservationLogKind;
  readonly reservationIds?: readonly string[];
  readonly invitationId?: string;
  readonly actor: ReservationActor;
  readonly detail?: string;
  readonly nowMs: number;
}

export const uuids = (ids: readonly string[]) => sql`${sql.param([...ids])}::uuid[]`;
export const time = (ms: number) => sql`${new Date(ms)}::timestamptz`;
export const msOf = (at: Date | string): number => new Date(at).getTime();

export async function logReservation(tx: DbTransaction, clock: Clock, e: ReservationLogEntry): Promise<void> {
  await tx.execute(sql`
    insert into seat_reservation_event (id, event_id, kind, reservation_ids, invitation_id, actor_account_id, device_id, detail, occurred_at)
    values (${uuidv7(clock)}::uuid, ${e.eventId}::uuid, ${e.kind}, ${uuids(e.reservationIds ?? [])}, ${e.invitationId ?? null}::uuid, ${e.actor.accountId ?? null}::uuid, ${e.actor.deviceId ?? null}, ${e.detail ?? null}, ${time(e.nowMs)})`);
}
