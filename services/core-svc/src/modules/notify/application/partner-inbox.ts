// 파트너 알림함 유스케이스: 목록(새것부터), 내가 읽지 않은 수와 띄울 긴급 공지, 하나 읽음, 모두 읽음(ADR-0509, docs/features/notify.md §4.17).
// 알림은 판매자의 것이고 읽음은 사람의 것이다. 판매자는 세션에서만 온다.
import { type Clock, ProblemError } from '@peaket/platform';
import {
  decodePartnerInboxCursor,
  encodePartnerInboxCursor,
  isPartnerInboxId,
  PARTNER_INBOX_LIMIT_DEFAULT,
  PARTNER_INBOX_POPUP_MS,
  PARTNER_INBOX_UNREAD_CAP,
  partnerInboxItemView,
  type PartnerInboxItemView,
  type PartnerInboxReaderId,
  type PartnerInboxStore,
} from '../domain/partner-inbox.js';

const notFound = () => new ProblemError({ type: 'notification-not-found', status: 404, title: '알림을 찾을 수 없습니다' });

export class PartnerInbox {
  constructor(
    private readonly store: PartnerInboxStore,
    private readonly clock: Clock,
  ) {}

  async list(who: PartnerInboxReaderId, q: { cursor?: string | undefined; limit?: number | undefined }): Promise<{ items: PartnerInboxItemView[]; nextCursor: string | null }> {
    const limit = q.limit ?? PARTNER_INBOX_LIMIT_DEFAULT;
    const cursor = q.cursor === undefined ? null : decodePartnerInboxCursor(q.cursor);
    if (q.cursor !== undefined && cursor === null) throw new ProblemError({ type: 'invalid-cursor', status: 400, title: '커서가 올바르지 않습니다' });
    // 한 줄 더 읽어 다음 쪽이 있는지 안다
    const rows = await this.store.list(who, { cursor, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(partnerInboxItemView), nextCursor: rows.length > limit && last ? encodePartnerInboxCursor(last) : null };
  }

  /** 읽지 않은 수와 지금 팝업으로 띄울 긴급 공지(ADR-0518 결정 5) */
  async unreadCount(who: PartnerInboxReaderId): Promise<{ count: number; capped: boolean; urgent: PartnerInboxItemView | null }> {
    const { count, urgent } = await this.store.readUnread(who, { max: PARTNER_INBOX_UNREAD_CAP, popupSince: new Date(this.clock.now() - PARTNER_INBOX_POPUP_MS) });
    return { count, capped: count >= PARTNER_INBOX_UNREAD_CAP, urgent: urgent && partnerInboxItemView(urgent) };
  }

  /** 다른 판매자의 것·없는 것·꼴이 틀린 ID는 구별되지 않는 404다 */
  async markRead(who: PartnerInboxReaderId, notificationId: string): Promise<void> {
    if (!isPartnerInboxId(notificationId)) throw notFound();
    const found = await this.store.markRead(who, notificationId, new Date(this.clock.now()));
    if (!found) throw notFound();
  }

  /** 요청이 시작될 때 있던 알림만 읽음으로 적는다 */
  async markAllRead(who: PartnerInboxReaderId): Promise<void> {
    await this.store.markAllRead(who, new Date(this.clock.now()));
  }
}
