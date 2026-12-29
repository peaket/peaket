'use client';
// 예매 중에 화면을 떠나는 길을 하나로 모은다(ADR-0635): 예매 줄의 닫기는 바로, 머리의 이동은 confirmLeave면 묻고 나서 떠난다.
// 어느 쪽이든 앱의 정리(booking.onClose, 구매 세션 끝내기)를 끝까지 기다린 뒤 옮긴다.
import { useRef, useState, type MouseEvent } from "react";
import type { RenderLink } from "../../lib/link";
import type { WebShellBookingInfo } from "./WebShell";

type Move = () => void;

const opensElsewhere = (e: MouseEvent) => e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

export function useLeaveGuard(booking: WebShellBookingInfo | undefined, navigate: (href: string) => void) {
  const [asked, setAsked] = useState<{ move: Move } | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const leavingRef = useRef(false);

  /** 정리를 마친 뒤 옮긴다. 정리가 실패해도 옮긴다(남은 세션은 서버의 유예가 끝낸다) */
  const leave = (move: Move) => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setIsLeaving(true);
    void Promise.resolve()
      .then(() => booking?.onClose?.())
      .catch(() => undefined)
      .finally(() => {
        leavingRef.current = false;
        setIsLeaving(false);
        setAsked(null);
        move();
      });
  };
  /** 머리에서 다른 화면으로 옮길 때. 잃을 것이 있으면 먼저 묻는다 */
  const guard = (move: Move) => {
    if (booking?.confirmLeave) setAsked({ move });
    else move();
  };
  /** 묻는 동안 머리의 링크가 쓰는 그리기 함수. data-self-navigate는 앱의 문서 이동 처리(ADR-0455)가 먼저 옮기지 않게 한다 */
  const guardedLink: RenderLink = ({ children, ...props }) => (
    <a
      {...props}
      data-self-navigate=""
      onClick={(e) => {
        if (e.defaultPrevented || opensElsewhere(e)) return;
        e.preventDefault();
        guard(() => navigate(props.href));
      }}
    >
      {children}
    </a>
  );

  return {
    isAsking: asked !== null,
    isLeaving,
    guard,
    leave,
    guardedLink,
    stay: () => {
      if (!leavingRef.current) setAsked(null);
    },
    confirm: () => {
      if (asked) leave(asked.move);
    },
  };
}
