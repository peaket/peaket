// 메모리 파트너 긴급 공지 저장소(F-03-5 OPS-410). 단위 시험과 local 메모리 조립이 쓴다.
import type { PartnerNoticeRecord } from '../domain/partner-notice.js';
import type { PartnerNoticeListQuery, PartnerNoticeStore } from '../domain/ports.js';

const copy = (r: PartnerNoticeRecord): PartnerNoticeRecord => ({ ...r, channels: [...r.channels] });

export class MemoryPartnerNoticeStore implements PartnerNoticeStore {
  readonly notices = new Map<string, PartnerNoticeRecord>();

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
}
