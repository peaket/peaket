// 파트너 알림함 메모리 저장소(단위 시험·개발). Drizzle 저장소와 같은 차례·겹침·읽음 규칙을 지킨다.
// 메모리 조립에서는 원천(판매 승인·판매자 정보·웹훅·지급 연기)의 메모리 저장소들이 이 하나를 함께 쓴다.
import { randomUUID } from 'node:crypto';
import type { NotificationInboxCursor } from '../domain/notification-inbox.js';
import type { PartnerInboxEntry, PartnerInboxReaderId, PartnerInboxRow, PartnerInboxStore, PartnerInboxUnread } from '../domain/partner-inbox.js';

type StoredNotice = PartnerInboxEntry & { readonly id: string };

const newestFirst = (a: StoredNotice, b: StoredNotice): number => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);
const isAfterCursor = (n: StoredNotice, c: NotificationInboxCursor): boolean =>
  n.createdAt.getTime() < c.createdAt.getTime() || (n.createdAt.getTime() === c.createdAt.getTime() && n.id < c.id);

export class MemoryPartnerInboxStore implements PartnerInboxStore {
  readonly #notices: StoredNotice[] = [];
  /** `${알림 ID}:${계정 ID}` → 처음 읽은 시각 */
  readonly #reads = new Map<string, Date>();

  /** 새로 넣었으면 true. 같은 판매자의 같은 논리 열쇠는 처음 한 줄만 남는다 */
  insert(entry: PartnerInboxEntry): boolean {
    if (this.#notices.some((n) => n.promoterId === entry.promoterId && n.logicalKey === entry.logicalKey)) return false;
    this.#notices.push({ ...entry, vars: { ...entry.vars }, id: randomUUID() });
    return true;
  }

  #of(who: PartnerInboxReaderId): StoredNotice[] {
    return this.#notices.filter((n) => n.promoterId === who.promoterId).sort(newestFirst);
  }

  #readAt(who: PartnerInboxReaderId, id: string): Date | null {
    return this.#reads.get(`${id}:${who.accountId}`) ?? null;
  }

  #read(who: PartnerInboxReaderId, id: string, now: Date): void {
    const key = `${id}:${who.accountId}`;
    if (!this.#reads.has(key)) this.#reads.set(key, now);
  }

  async list(who: PartnerInboxReaderId, q: { cursor: NotificationInboxCursor | null; limit: number }): Promise<PartnerInboxRow[]> {
    return this.#of(who)
      .filter((n) => q.cursor === null || isAfterCursor(n, q.cursor))
      .slice(0, q.limit)
      .map((n) => this.#rowOf(who, n));
  }

  #rowOf(who: PartnerInboxReaderId, n: StoredNotice): PartnerInboxRow {
    return { id: n.id, kind: n.kind, vars: { ...n.vars }, targetId: n.targetId, createdAt: n.createdAt, readAt: this.#readAt(who, n.id) };
  }

  async readUnread(who: PartnerInboxReaderId, q: { max: number; popupSince: Date }): Promise<PartnerInboxUnread> {
    const mine = this.#of(who);
    const latest = mine.find((n) => n.kind === 'URGENT_NOTICE' && n.vars.popup === true && n.createdAt.getTime() > q.popupSince.getTime());
    const isPopup = latest !== undefined && this.#readAt(who, latest.id) === null;
    return { count: Math.min(q.max, mine.filter((n) => this.#readAt(who, n.id) === null).length), urgent: isPopup ? this.#rowOf(who, latest) : null };
  }

  async markRead(who: PartnerInboxReaderId, notificationId: string, now: Date): Promise<boolean> {
    const id = notificationId.toLowerCase();
    if (!this.#of(who).some((n) => n.id === id)) return false;
    this.#read(who, id, now);
    return true;
  }

  async markAllRead(who: PartnerInboxReaderId, now: Date): Promise<void> {
    for (const n of this.#of(who)) if (n.createdAt.getTime() <= now.getTime()) this.#read(who, n.id, now);
  }
}
