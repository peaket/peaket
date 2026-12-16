"use client";
// 겹침 창(서랍·대화상자·시트)의 초점 가두기와 Esc 닫기. 열릴 때 안의 첫 초점 대상으로 옮기고, 닫히면 연 요소로 돌려준다.
// - 첫 초점은 [data-autofocus]가 있으면 그곳, 없으면 첫 초점 대상, 그것도 없으면 창 자체다.
// - Tab·Shift+Tab은 초점이 창의 끝에 닿았을 때만 안으로 돌린다(중간 이동은 브라우저에 맡긴다).
// - Esc는 onEscape를 넘겼을 때만 여기서 stopPropagation해 바깥 대화상자가 함께 닫히지 않게 한다.
// - display:none 안의 요소(offsetParent가 null)는 초점 대상에서 뺀다(지금 초점을 받은 요소는 남긴다).
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** active가 참인 동안 ref 안에 초점을 가둔다. Esc는 onEscape로 넘기고, 닫힐 때 연 요소가 아직 문서에 있으면 그리로 초점을 돌려준다 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, onEscape?: () => void) {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;
    const opener = document.activeElement as HTMLElement | null;
    const items = () => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    const preferred = root.querySelector<HTMLElement>("[data-autofocus]") ?? items()[0] ?? root;
    preferred.focus({ preventScroll: true });

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && onEscapeRef.current) {
        e.stopPropagation();
        onEscapeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const list = items();
      if (list.length === 0) {
        e.preventDefault();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    root.addEventListener("keydown", onKey);
    return () => {
      root.removeEventListener("keydown", onKey);
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [active, ref]);
}
