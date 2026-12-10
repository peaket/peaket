// F-04-15 예매 제한 화면용 사본 메모리 저장소(local·ci·시험). RedisBookingRestrictionViews와 같은 판정을 메모리에서 한다.
import type { BookingRestrictionViewRecord } from '../domain/booking-restriction.js';
import type { BookingRestrictionViews } from '../domain/ports.js';

export class MemoryBookingRestrictionViews implements BookingRestrictionViews {
  readonly rows = new Map<string, BookingRestrictionViewRecord>();

  async set(v: BookingRestrictionViewRecord): Promise<{ changed: boolean }> {
    const prev = this.rows.get(v.accountId);
    if (prev && prev.version >= v.version) return { changed: false };
    this.rows.set(v.accountId, { ...v });
    return { changed: true };
  }

  async get(accountId: string): Promise<BookingRestrictionViewRecord | null> {
    const r = this.rows.get(accountId);
    return r ? { ...r } : null;
  }
}
