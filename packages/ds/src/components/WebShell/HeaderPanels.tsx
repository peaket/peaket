'use client';
// 머리에서 눌러야 열리는 창(알림·전체 장르)과 로그인한 뒤에만 보이는 계정 메뉴. 셸의 첫 JS에 넣지 않고 WebShell이 늦게 가져온다(docs/frontend.md §5.8).
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { cx } from "../../lib/cx";
import { renderLinkOrAnchor, type RenderLink, type RenderLinkProps } from "../../lib/link";
import { focusableIn, useFocusTrap } from "./focus-trap";
import { useOutsidePress } from "./outside-press";
import type { WebShellGenre, WebShellHrefs, WebShellNotifications, WebShellUser } from "./WebShell";

export interface AccountMenuProps {
  user: WebShellUser;
  /** 메뉴에 둘 화면들의 주소. 없으면 로그아웃만 둔다(집중 셸) */
  hrefs?: WebShellHrefs;
  /** 메뉴 조각을 받지 못했을 때 갈 곳 */
  settingsHref: string;
  onNavigate: (href: string) => void;
  onLogout: () => void;
  defaultOpen: boolean;
  trigger: "acct" | "icon";
  label?: string;
}

interface AccountItem {
  label: string;
  href: string;
  icon: string;
}

function accountItems(h: WebShellHrefs): AccountItem[] {
  return [
    { label: "마이 티켓", href: h.myTickets, icon: "ic-ticket" },
    { label: "예매·주문 내역", href: h.orders, icon: "ic-receipt" },
    { label: "관심 공연·알림", href: h.likes, icon: "ic-heart" },
    { label: "알림함", href: h.notifications, icon: "ic-bell" },
    { label: "계정 설정", href: h.settings, icon: "ic-settings" },
    { label: "고객센터", href: h.help, icon: "ic-help" },
  ];
}

/** 계정 메뉴(lg 머리·집중 셸). 버튼은 aria-haspopup="menu", 항목은 role="menuitem"(↑↓·Home·End·Esc) */
export function AccountMenu({
  user,
  hrefs,
  onNavigate,
  onLogout,
  defaultOpen,
  trigger,
  label,
}: AccountMenuProps) {
  const items = hrefs ? accountItems(hrefs) : [];
  const [open, setOpen] = useState(defaultOpen);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `${useId()}-menu`;
  const avatar = user.avatarText ?? Array.from(user.name)[0] ?? "";
  useOutsidePress([btnRef, menuRef], open, () => setOpen(false));
  useFocusTrap(menuRef, open, () => setOpen(false));

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    const list = menuRef.current ? focusableIn(menuRef.current) : [];
    const i = list.indexOf(document.activeElement as HTMLElement);
    const move = (n: number) => {
      e.preventDefault();
      list[(n + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") move(i + 1);
    else if (e.key === "ArrowUp") move(i - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(list.length - 1);
    else if (e.key === "Tab") setOpen(false);
  }

  const name = label ?? `계정 메뉴 ${user.name}`;
  return (
    <div className="relative">
      {trigger === "acct" ? (
        <button
          ref={btnRef}
          className="acct"
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={label}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="avatar" aria-hidden="true">{avatar}</span>
          {user.name}
          {/* 이름은 보이는 글(사용자 이름)에서 나오고, 무엇을 여는지는 화면 낭독기만 읽는다(WCAG 2.5.3) */}
          {label ? null : <span className="sr-only"> 계정 메뉴</span>}
          <i className="ic ic-chevron-down" aria-hidden="true" />
        </button>
      ) : (
        <button
          ref={btnRef}
          className="icon-btn"
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={label ?? "계정 메뉴(로그아웃)"}
          onClick={() => setOpen((v) => !v)}
        >
          <i className="ic ic-user" aria-hidden="true" />
        </button>
      )}
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label={name} className="menu absolute right-0 top-[calc(100%+6px)] z-40" onKeyDown={onMenuKey}>
          <div className="row" role="none" style={{ gap: 10, padding: "8px 10px 10px" }}>
            <span className="avatar">{avatar}</span>
            <span className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{user.name}</span>
              <span className="t-xs muted">본인확인 {user.verified ? "완료" : "전"}</span>
            </span>
          </div>
          <div className="menu-sep" role="separator" />
          {items.map((it) => (
            <button
              key={it.href + it.label}
              className="menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onNavigate(it.href);
              }}
            >
              <i className={cx("ic ic-16", it.icon)} aria-hidden="true" style={{ color: "var(--text-muted)" }} />
              {it.label}
            </button>
          ))}
          {items.length > 0 && <div className="menu-sep" role="separator" />}
          <button
            className="menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <i className="ic ic-16 ic-logout" aria-hidden="true" style={{ color: "var(--text-muted)" }} />
            로그아웃
          </button>
        </div>
      )}
    </div>
  );
}

/** '전체 장르' 창의 안쪽. 열린 동안에만 그린다 */
export function GenrePanel({ id, genres, allHref, opener, onClose, renderLink }: { id: string; genres: readonly WebShellGenre[]; allHref: string; opener: RefObject<HTMLElement | null>; onClose: () => void; renderLink?: RenderLink }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useOutsidePress([opener, panelRef], true, onClose);
  useFocusTrap(panelRef, true, onClose);
  return (
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-label="전체 장르"
      className="popover absolute left-0 top-[calc(100%+6px)] z-40 w-[520px]"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a")) onClose();
      }}
    >
      <ul className="grid grid-cols-5 gap-1">
        {genres.map((g) => (
          <li key={g.href}>
            {renderLinkOrAnchor(renderLink, {
              href: g.href,
              className: "pk-genre-link col items-center gap-1.5 rounded-(--r-md) py-2 text-center text-(--text)",
              children: (
                <>
                  <span className="center" aria-hidden="true" style={{ width: 44, height: 44, borderRadius: "var(--r-lg)", background: "var(--surface-muted)", color: "var(--link)" }}>
                    <i className={`ic ic-24 ic-genre-${g.icon}`} />
                  </span>
                  <span className="t-xs fw-m">{g.label}</span>
                </>
              ),
            })}
          </li>
        ))}
      </ul>
      <div className="divider" style={{ margin: "8px 0" }} />
      {renderLinkOrAnchor(renderLink, {
        href: allHref,
        className: "link-more",
        children: (
          <>
            전체 장르 보기
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </>
        ),
      })}
    </div>
  );
}

/** 머리 알림 창의 안쪽. 열린 동안에만 그린다 */
export function NotificationPanel({ id, notifications, unreadCount, openers, onClose, renderLink }: { id: string; notifications: WebShellNotifications; unreadCount: number; openers: readonly RefObject<HTMLElement | null>[]; onClose: () => void; renderLink?: RenderLink }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const link = (p: RenderLinkProps) => renderLinkOrAnchor(renderLink, p);
  useOutsidePress([panelRef, ...openers], true, onClose);
  useFocusTrap(panelRef, true, onClose);
  return (
    <div
      ref={panelRef}
      id={id}
      className="popover fixed right-2 top-[58px] z-[150] col w-[min(360px,calc(100vw-16px))] gap-2 lg:right-[max(16px,calc((100vw-1280px)/2+32px))] lg:top-[68px]"
      role="dialog"
      aria-label="알림"
    >
      <div className="row between" style={{ padding: "2px 4px 0", gap: 8 }}>
        <h2 className="t-md fw-b">알림</h2>
        <span className="t-xs muted">{unreadCount > 0 ? `읽지 않은 알림 ${unreadCount}건` : "모두 읽었습니다"}</span>
      </div>
      {notifications.error ? (
        <div className="col items-start" style={{ gap: 8, padding: "4px" }}>
          <p className="t-sm" role="alert">
            {notifications.error}
          </p>
          {notifications.onRetry ? (
            <button className="btn btn-outline btn-sm" type="button" onClick={notifications.onRetry}>
              다시 시도
            </button>
          ) : null}
        </div>
      ) : notifications.loading && (notifications.items?.length ?? 0) === 0 ? (
        <div className="col" style={{ gap: 8 }} aria-busy="true" aria-label="알림을 불러오는 중">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skel block" style={{ height: 46, borderRadius: 8 }} />
          ))}
        </div>
      ) : notifications.items && notifications.items.length > 0 ? (
        <ul className="col" style={{ gap: 2, margin: 0, padding: 0, listStyle: "none" }}>
          {notifications.items.map((item) => {
            const content = (
              <span className="col grow" style={{ gap: 3, minWidth: 0, alignItems: "flex-start" }}>
                <span className="row" style={{ gap: 6, maxWidth: "100%" }}>
                  {item.unread ? (
                    <span
                      aria-hidden="true"
                      style={{ width: 6, height: 6, borderRadius: 3, background: "var(--danger)", flex: "none" }}
                    />
                  ) : null}
                  {item.unread ? <span className="sr-only">읽지 않음</span> : null}
                  <span className={cx("t-sm ellipsis", item.unread && "fw-b")}>{item.title}</span>
                </span>
                {item.body ? <span className="t-xs muted line-clamp-2">{item.body}</span> : null}
                <span className="t-xs muted">{[item.categoryLabel, item.timeText].filter(Boolean).join(" · ")}</span>
              </span>
            );
            if (!notifications.onOpenItem) {
              return (
                <li key={item.id}>
                  {link({ href: item.href, className: "menu-item", children: content })}
                </li>
              );
            }
            const onOpenItem = notifications.onOpenItem;
            return (
              <li key={item.id}>
                <a
                  className="menu-item"
                  href={item.href}
                  data-self-navigate=""
                  style={{ alignItems: "flex-start", padding: "8px 10px" }}
                  onClick={(event) => {
                    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    onClose();
                    onOpenItem(item);
                  }}
                >
                  {content}
                </a>
              </li>
            );
          })}
        </ul>
      ) : notifications.items ? (
        <p className="t-sm muted" role="status" style={{ padding: "8px 4px" }}>
          알림이 없습니다
        </p>
      ) : null}
      <div className="divider" />
      {link({
        href: notifications.href,
        className: "link-more",
        children: (
          <>
            {notifications.items && notifications.items.length > 1 ? "더보기" : "알림함 가기"}
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </>
        ),
      })}
    </div>
  );
}
