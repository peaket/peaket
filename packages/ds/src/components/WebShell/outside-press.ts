import { useEffect, useRef, type RefObject } from "react";

/** 열린 동안 이 요소 바깥을 누르면 onOutside를 부른다 */
export function useOutsidePress(refs: ReadonlyArray<RefObject<HTMLElement | null>>, active: boolean, onOutside: () => void) {
  const cb = useRef(onOutside);
  cb.current = onOutside;
  useEffect(() => {
    if (!active) return;
    function onDown(e: PointerEvent) {
      const t = e.target as Node;
      if (refs.some((r) => r.current?.contains(t))) return;
      cb.current();
    }
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
