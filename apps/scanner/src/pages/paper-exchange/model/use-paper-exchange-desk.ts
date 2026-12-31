// 예매 찾기의 실제 API 연결. 화면을 떠나면 앞 손님의 정보를 지운다.
import { useEffect, useState } from "react";
import { PaperExchangeDesk } from "../../../features/paper-exchange";
import { liveRuntime, type LiveView } from "../../../widgets/live-session";

/** 세션이 준비되기 전이면 undefined다 */
export function usePaperExchangeDesk(view: LiveView): PaperExchangeDesk | undefined {
  const [desk, setDesk] = useState<PaperExchangeDesk>();
  const isStarting = view.mode === "idle" || view.mode === "loading";

  useEffect(() => {
    const context = liveRuntime.manageContext();
    if (isStarting || !context) return;
    const next = new PaperExchangeDesk({ ...context, newKey: () => crypto.randomUUID(), endIfRefused: (error) => liveRuntime.endIfRefused(error) });
    setDesk(next);
    return () => next.reset();
  }, [isStarting]);

  return desk;
}
