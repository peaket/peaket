// 매표소의 실제 API 연결. 부르는 차례와 실패 갈래는 BoxOfficeDesk가 갖고, 여기서는 화면이 떠 있는 동안만 돌린다.
import { useEffect, useState, useSyncExternalStore } from "react";
import { BoxOfficeDesk } from "../../../features/box-office";
import { isBoxOfficeStaff } from "../../../shared/api/staff";
import { liveRuntime, type LiveView } from "../../../widgets/live-session";

/** 세션이 준비되기 전이면 undefined다 */
export function useBoxOfficeDesk(view: LiveView): BoxOfficeDesk | undefined {
  const [desk, setDesk] = useState<BoxOfficeDesk>();
  const isSeller = isBoxOfficeStaff(view.staff);
  const isStarting = view.mode === "idle" || view.mode === "loading";

  useEffect(() => {
    const context = liveRuntime.manageContext();
    if (isStarting || !context) return;
    const next = new BoxOfficeDesk({
      ...context,
      isSeller,
      newKey: () => crypto.randomUUID(),
      endIfRefused: (error) => liveRuntime.endIfRefused(error),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    });
    setDesk(next);
    next.start();
    const onBack = () => void next.refresh();
    window.addEventListener("online", onBack);
    return () => {
      window.removeEventListener("online", onBack);
      next.stop();
    };
  }, [isStarting, isSeller]);

  return desk;
}

export function useDeskView(desk: BoxOfficeDesk) {
  return useSyncExternalStore(desk.subscribe, desk.snapshot);
}
