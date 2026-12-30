// 초대권 창구의 실제 API 연결. 손님이 온 뒤에 발행한 표도 보이게 화면을 열 때와 연결이 돌아올 때 다시 읽는다.
import { useEffect, useState } from "react";
import { InvitationDesk } from "../../../features/invitation";
import { liveRuntime, type LiveView } from "../../../widgets/live-session";

/** 세션이 준비되기 전이면 undefined다 */
export function useInvitationDesk(view: LiveView): InvitationDesk | undefined {
  const [desk, setDesk] = useState<InvitationDesk>();
  const isStarting = view.mode === "idle" || view.mode === "loading";

  useEffect(() => {
    const context = liveRuntime.manageContext();
    if (isStarting || !context) return;
    const next = new InvitationDesk({ ...context, endIfRefused: (error) => liveRuntime.endIfRefused(error) });
    setDesk(next);
    void next.refresh();
    const onBack = () => void next.refresh();
    window.addEventListener("online", onBack);
    return () => window.removeEventListener("online", onBack);
  }, [isStarting]);

  return desk;
}
