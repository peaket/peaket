'use client';
// 예매 줄(CMP-065, ADR-0635): 예매 흐름에서 머리 바로 아래에 붙는 한 줄. (이전 단계) 공연명 · 회차 · (홀드 남은 시간) · 닫기.
// 모양은 styles/booking-bar.css에 있고, React 없이 그리는 대기실(apps/web/queue-room/src/screens/shell.ts)도 같은 클래스를 쓴다.
import { cx } from "../../lib/cx";
import { renderLinkOrAnchor, type RenderLink } from "../../lib/link";
import type { WebShellBookingInfo, WebShellHold } from "./WebShell";

export function BookingBar({ booking, isLeaving, onClose, renderLink }: { booking: WebShellBookingInfo; isLeaving: boolean; onClose: () => void; renderLink?: RenderLink }) {
  const closeLabel = booking.closeLabel ?? "닫고 공연 상세로 가기(대기는 유지됩니다)";
  const closeIcon = <i className="ic ic-close" aria-hidden="true" />;
  return (
    <section className="booking-bar" aria-label="예매 정보">
      <div className="booking-bar-in">
        {booking.backHref
          ? renderLinkOrAnchor(renderLink, {
              href: booking.backHref,
              className: "icon-btn",
              "aria-label": booking.backLabel ?? "이전 단계로 가기",
              children: <i className="ic ic-arrow-left" aria-hidden="true" />,
            })
          : null}
        <div className="booking-bar-title">
          <strong>{booking.title}</strong>
          {booking.subtitle ? <span>{booking.subtitle}</span> : null}
        </div>
        {booking.hold ? <HoldTimer hold={booking.hold} hideOnDesktop={booking.holdOnDesktop === false} /> : null}
        {booking.onClose ? (
          <button className="icon-btn" type="button" aria-label={closeLabel} disabled={isLeaving} onClick={onClose}>
            {closeIcon}
          </button>
        ) : (
          renderLinkOrAnchor(renderLink, { href: booking.closeHref, className: "icon-btn", "aria-label": closeLabel, children: closeIcon })
        )}
      </div>
    </section>
  );
}

function HoldTimer({ hold, hideOnDesktop }: { hold: WebShellHold; hideOnDesktop: boolean }) {
  const tone = hold.tone && hold.tone !== "normal" ? `is-${hold.tone}` : undefined;
  return (
    <span className={cx("timer", tone, hideOnDesktop && "lg:hidden")} role="timer" aria-label={hold.ariaLabel}>
      {/* 새 결제 일시 정지 동안은 멈춤 모양(d2 CMP-014 paused, 보드 SCR-011 '결제 일시 정지') */}
      <i className={cx("ic", hold.tone === "paused" ? "ic-pause" : "ic-clock")} aria-hidden="true" />
      {hold.text}
    </span>
  );
}
