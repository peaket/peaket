'use client';
// 누르면 열리는 시트라 셸의 첫 JS에 넣지 않는다: WebShell이 첫 화면이 자리 잡은 뒤 늦게 가져온다(docs/frontend.md §5.8).
import { cx } from "../../lib/cx";
import { renderLinkOrAnchor, type RenderLink } from "../../lib/link";
import { LocaleLinks, type WebShellLocale } from "./WebFooter";
import type { WebNavKey, WebShellHrefs, WebShellUser } from "./WebShell";
import { WebShellModal } from "./WebShellModal";

/** 휴대폰·태블릿 메뉴 시트(d5 §3.1 'sm 360 · 메뉴 시트'): 계정 · 주 메뉴 · 내 메뉴 · 고객센터 · 언어 · 로그아웃 */
export function MenuSheet({
  open,
  onClose,
  user,
  userPending,
  hrefs,
  nav,
  locale,
  current,
  onLogout,
  renderLink,
}: {
  open: boolean;
  onClose: () => void;
  user: WebShellUser | null;
  userPending: boolean;
  hrefs: WebShellHrefs;
  /** 주 메뉴(머리와 같은 목록) */
  nav: readonly { key: WebNavKey; href: string; label: string }[];
  locale: WebShellLocale;
  current: WebNavKey | null;
  onLogout: () => void;
  renderLink?: RenderLink;
}) {
  const row = (href: string, label: string, opts?: { icon?: string; current?: boolean }) =>
    renderLinkOrAnchor(renderLink, {
      href,
      className: "li text-(--text)",
      "aria-current": opts?.current ? "page" : undefined,
      children: (
        <>
          {opts?.icon ? <i className={cx("ic", opts.icon)} aria-hidden="true" style={{ color: "var(--text-muted)" }} /> : null}
          <span className={cx("li-title grow", opts?.current && "fw-b")}>{label}</span>
          <i className="ic ic-chevron-right" aria-hidden="true" style={{ color: "var(--text-muted)" }} />
        </>
      ),
    });
  const avatar = user ? (user.avatarText ?? Array.from(user.name)[0] ?? "") : "";
  return (
    <WebShellModal open={open} onClose={onClose} title="메뉴" kind="sheet" closeLabel="메뉴 닫기" scroll>
      <div
        className="col"
        style={{ gap: 16 }}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) onClose();
        }}
      >
        {user ? (
          <div className="row" style={{ gap: 10 }}>
            <span className="avatar">{avatar}</span>
            <span className="t-md fw-b">{user.name}</span>
            {user.verified ? (
              <span className="badge badge-success">
                <i className="ic ic-check" aria-hidden="true" />
                본인확인 완료
              </span>
            ) : (
              <span className="badge badge-warning">본인확인 전</span>
            )}
          </div>
        ) : userPending ? (
          <span className="skel h-[52px] rounded-[12px]" aria-hidden="true" />
        ) : (
          renderLinkOrAnchor(renderLink, { href: hrefs.login, className: "btn btn-primary btn-lg btn-block", children: "로그인" })
        )}
        <nav aria-label="주 메뉴">
          <ul className="border-t border-(--border)">
            {nav.map((n) => (
              <li key={n.key}>{row(n.href, n.label, { current: current === n.key })}</li>
            ))}
            <li>{row(hrefs.allGenres, "전체 장르", { icon: "ic-genre-all" })}</li>
          </ul>
        </nav>
        <nav aria-label="내 메뉴">
          <ul className="border-t border-(--border)">
            <li>{row(hrefs.myTickets, "마이 티켓", { icon: "ic-ticket" })}</li>
            <li>{row(hrefs.orders, "예매·주문 내역", { icon: "ic-receipt" })}</li>
            <li>{row(hrefs.likes, "관심 공연·알림(찜)", { icon: "ic-heart" })}</li>
            {user ? <li>{row(hrefs.notifications, "알림함", { icon: "ic-bell" })}</li> : null}
            {user ? <li>{row(hrefs.settings, "계정 설정", { icon: "ic-settings" })}</li> : null}
            {user?.hasStaffAssignment ? <li>{row(hrefs.staff, "현장 근무", { icon: "ic-scan" })}</li> : null}
            <li>{row(hrefs.help, "고객센터", { icon: "ic-help" })}</li>
          </ul>
        </nav>
        <div className="row wrap t-sm" style={{ gap: "4px 12px" }}>
          <i className="ic ic-globe ic-16" aria-hidden="true" />
          <span className="sr-only">언어</span>
          <LocaleLinks hrefs={hrefs.locales} locale={locale} />
        </div>
        {user ? (
          <button className="btn btn-outline btn-block" type="button" aria-haspopup="dialog" onClick={onLogout}>
            <i className="ic ic-logout" aria-hidden="true" />
            로그아웃
          </button>
        ) : null}
      </div>
    </WebShellModal>
  );
}
