// 메모리 파트너 긴급 공지 저장소(F-03-5 OPS-410). 단위 시험과 local 메모리 조립이 쓴다.
import type { PartnerNoticeRecord } from '../domain/partner-notice.js';
import type { PartnerNoticeListQuery, PartnerNoticeStore } from '../domain/ports.js';

const copy = (r: PartnerNoticeRecord): PartnerNoticeRecord => ({ ...r, channels: [...r.channels] });

export class MemoryPartnerNoticeStore implements PartnerNoticeStore {
  readonly notices = new Map<string, PartnerNoticeRecord>();
  /** 공지 ID → 다음 볼 시각. 없으면 아직 잡지 않은 공지다 */
  readonly #nextAtMs = new Map<string, number>();

  async insert(record: PartnerNoticeRecord): Promise<void> {
    this.notices.set(record.noticeId, copy(record));
  }

  async findByIdempotency(sentBy: string, idempotencyKey: string): Promise<PartnerNoticeRecord | undefined> {
    for (const r of this.notices.values()) if (r.sentBy === sentBy && r.idempotencyKey === idempotencyKey) return copy(r);
    return undefined;
  }

  async list(query: PartnerNoticeListQuery): Promise<readonly PartnerNoticeRecord[]> {
    let rows = [...this.notices.values()];
    if (query.eventId) rows = rows.filter((r) => r.eventId === query.eventId);
    rows.sort((a, b) => (b.sentAtMs === a.sentAtMs ? (a.noticeId < b.noticeId ? 1 : a.noticeId > b.noticeId ? -1 : 0) : b.sentAtMs - a.sentAtMs));
    if (query.after) {
      const { sentAtMs, id } = query.after;
      rows = rows.filter((r) => r.sentAtMs < sentAtMs || (r.sentAtMs === sentAtMs && r.noticeId < id));
    }
    return rows.slice(0, query.limit).map(copy);
  }

  async claimUndelivered(nowMs: number, limit: number, retryAfterMs: number): Promise<readonly PartnerNoticeRecord[]> {
    const nextAt = (r: PartnerNoticeRecord): number => this.#nextAtMs.get(r.noticeId) ?? 0;
    const due = [...this.notices.values()]
      .filter((r) => r.deliveryStatus === 'PENDING' && nextAt(r) <= nowMs)
      .sort((a, b) => nextAt(a) - nextAt(b) || a.sentAtMs - b.sentAtMs)
      .slice(0, limit);
    for (const r of due) this.#nextAtMs.set(r.noticeId, nowMs + retryAfterMs);
    return due.map(copy);
  }

  async markDelivered(noticeId: string, recipientCount: number): Promise<void> {
    const r = this.notices.get(noticeId);
    if (r && r.deliveryStatus !== 'DELIVERED') this.notices.set(noticeId, { ...r, deliveryStatus: 'DELIVERED', recipientCount });
  }

  async markNotDelivered(noticeId: string): Promise<void> {
    const r = this.notices.get(noticeId);
    if (r?.deliveryStatus === 'PENDING') this.notices.set(noticeId, { ...r, deliveryStatus: 'NOT_DELIVERED' });
  }

  async deferDelivery(noticeId: string, untilMs: number): Promise<void> {
    if (this.notices.get(noticeId)?.deliveryStatus === 'PENDING') this.#nextAtMs.set(noticeId, untilMs);
  }
}
