'use client';
// 파트너 셸 알림함의 안쪽(d5 §3.2·§9.1, SCR-062, ADR-0509). 시안의 고정 목록(PreviewInbox)과 서버에서 읽는 목록(LiveInbox)이 알림 한 줄의 모양을 함께 쓴다.
import { useRef, type ReactNode } from "react";
import { renderLinkOrAnchor, type RenderLink } from "../../lib/link";

export interface PartnerShellNotification {
  id: string;
  title: string;
  /** 보낸 곳·시각(KST) */
  meta: string;
  /** 누르면 갈 곳. 서버에서 읽는 알림함에서 없으면 읽음만 되고 이동하지 않는다 */
  href?: string;
  tone?: "danger" | "warning" | "info" | "success";
  unread?: boolean;
}

/** 읽지 않은 수. capped면 count 이상이라는 뜻이고 99+로 보인다 */
export interface PartnerShellUnread {
  count: number;
  capped: boolean;
}

export type PartnerShellInboxList =
  | { status: "loading" }
  | { status: "failed" }
  /** more: 다음 쪽의 상태. 다음 쪽이 없으면 none */
  | { status: "ready"; items: readonly PartnerShellNotification[]; more: "none" | "idle" | "loading" | "failed" };

/** 서버에서 읽는 알림함 */
export interface PartnerShellInbox {
  /** 한 번도 읽지 못했으면 null이고 배지도 수도 보이지 않는다 */
  unread: PartnerShellUnread | null;
  list: PartnerShellInboxList;
  readAll: "idle" | "pending" | "failed";
  /** 알림함을 열었다(목록을 읽는다) */
  onOpen: () => void;
  onSelect: (id: string) => void;
  onReadAll: () => void;
  onMore: () => void;
  onRetry: () => void;
}

export const unreadLabel = (unread: PartnerShellUnread): string => (unread.capped ? "99+" : String(unread.count));

function InboxItemText({ item }: { item: PartnerShellNotification }) {
  return (
    <span className="col" style={{ gap: 2, padding: "8px 0", alignItems: "flex-start" }}>
      <span className="row" style={{ gap: 6 }}>
        {item.unread && <span className="sr-only">읽지 않음</span>}
        {item.unread && (
          <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 3, background: "var(--danger)", flex: "none" }} />
        )}
        <span className={item.unread ? "t-sm fw-b" : "t-sm"}>{item.title}</span>
      </span>
      {/* 운영자가 쓴 사유가 들 수 있다. 글자로만 그리고 띄어쓰기 없는 긴 글도 접는다 */}
      <span className="t-xs muted" style={{ overflowWrap: "anywhere" }}>{item.meta}</span>
    </span>
  );
}

/** 시안의 알림함 */
export function PreviewInbox({ items, fallbackHref, renderLink }: { items: readonly PartnerShellNotification[]; fallbackHref: string; renderLink?: RenderLink }) {
  const unread = items.filter((n) => n.unread).length;
  return (
    <>
      <div className="row between" style={{ padding: "2px 4px 8px" }}>
        <h2 className="t-md fw-b">알림함</h2>
        <span className="t-xs muted">{unread > 0 ? `읽지 않은 알림 ${unread}건` : "모두 읽었습니다"}</span>
      </div>
      <ul className="col" style={{ gap: 2 }}>
        {items.map((n) => (
          <li key={n.id}>{renderLinkOrAnchor(renderLink, { href: n.href ?? fallbackHref, className: "menu-item", children: <InboxItemText item={n} /> })}</li>
        ))}
      </ul>
    </>
  );
}

/** 실제 화면의 알림함. onLeave는 다른 화면으로 가는 알림을 눌렀을 때 창을 닫는다 */
export function LiveInbox({ inbox, onLeave, renderLink }: { inbox: PartnerShellInbox; onLeave: () => void; renderLink?: RenderLink }) {
  const { unread, list, readAll } = inbox;
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <div className="row between" style={{ padding: "2px 4px 8px", gap: 8 }}>
        <span className="row" style={{ gap: 8, alignItems: "baseline" }}>
          {/* 열자마자는 누를 것이 없다. 제목이 초점을 받아야 창 안에서 Esc가 듣는다 */}
          <h2 className="t-md fw-b" ref={headingRef} tabIndex={-1} data-autofocus>
            알림함
          </h2>
          {unread !== null && unread.count > 0 && <span className="t-xs muted">읽지 않은 알림 {unreadLabel(unread)}건</span>}
        </span>
        {list.status === "ready" && list.items.length > 0 && <ReadAllButton inbox={inbox} items={list.items} />}
      </div>
      {readAll === "failed" && (
        <p className="t-xs tx-danger" role="alert" style={{ padding: "0 4px 8px" }}>
          모두 읽음으로 바꾸지 못했습니다. 잠시 뒤 다시 눌러 주세요
        </p>
      )}
      <InboxList
        inbox={inbox}
        onLeave={onLeave}
        renderLink={renderLink}
        onRetry={() => {
          // 누르면 이 버튼이 사라지므로 초점을 남는 제목으로 먼저 옮긴다
          headingRef.current?.focus();
          inbox.onRetry();
        }}
      />
      <p className="t-xs muted" style={{ padding: "10px 4px 0" }}>
        정산·회차 취소·긴급 공지는 아직 여기에 모이지 않습니다
      </p>
    </>
  );
}

function ReadAllButton({ inbox, items }: { inbox: PartnerShellInbox; items: readonly PartnerShellNotification[] }) {
  const isPending = inbox.readAll === "pending";
  const isAllRead = inbox.unread?.count === 0 && items.every((n) => !n.unread);
  const isOff = isPending || isAllRead;
  return (
    <button className="btn btn-ghost btn-sm" type="button" aria-disabled={isOff || undefined} aria-busy={isPending || undefined} onClick={isOff ? undefined : inbox.onReadAll}>
      모두 읽음
    </button>
  );
}

function InboxList({ inbox, onLeave, onRetry, renderLink }: { inbox: PartnerShellInbox; onLeave: () => void; onRetry: () => void; renderLink?: RenderLink }) {
  const { list } = inbox;
  if (list.status === "loading") return <InboxNote role="status">불러오는 중입니다</InboxNote>;
  if (list.status === "failed") {
    return (
      <div className="col" style={{ gap: 8, padding: "16px 4px", alignItems: "flex-start" }}>
        <span className="t-sm tx-danger" role="alert">
          알림을 불러오지 못했습니다
        </span>
        <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
          다시 시도
        </button>
      </div>
    );
  }
  if (list.items.length === 0) return <InboxNote>아직 알림이 없습니다</InboxNote>;
  return (
    <div style={{ maxHeight: "min(60dvh, 480px)", overflowY: "auto" }}>
      <ul className="col" style={{ gap: 2 }}>
        {list.items.map((n) => (
          <li key={n.id}>
            <LiveInboxItem item={n} onSelect={() => inbox.onSelect(n.id)} onLeave={onLeave} renderLink={renderLink} />
          </li>
        ))}
      </ul>
      {list.more === "failed" && (
        <p className="t-xs tx-danger" role="alert" style={{ padding: "8px 4px 0" }}>
          다음 알림을 불러오지 못했습니다
        </p>
      )}
      {list.more !== "none" && <MoreButton isLoading={list.more === "loading"} onMore={inbox.onMore} />}
    </div>
  );
}

function InboxNote({ role, children }: { role?: "status"; children: ReactNode }) {
  return (
    <p className="t-sm muted" role={role} style={{ padding: "16px 4px" }}>
      {children}
    </p>
  );
}

function LiveInboxItem({ item, onSelect, onLeave, renderLink }: { item: PartnerShellNotification; onSelect: () => void; onLeave: () => void; renderLink?: RenderLink }) {
  const text = <InboxItemText item={item} />;
  // 갈 곳을 모르는 종류는 읽음만 된다
  if (item.href === undefined) {
    return (
      <button className="menu-item" type="button" onClick={onSelect}>
        {text}
      </button>
    );
  }
  return (
    <span
      className="contents"
      onClick={() => {
        onSelect();
        onLeave();
      }}
    >
      {renderLinkOrAnchor(renderLink, { href: item.href, className: "menu-item", children: text })}
    </span>
  );
}

function MoreButton({ isLoading, onMore }: { isLoading: boolean; onMore: () => void }) {
  return (
    <button className="btn btn-ghost btn-sm btn-block" type="button" aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined} onClick={isLoading ? undefined : onMore}>
      더 보기
    </button>
  );
}
