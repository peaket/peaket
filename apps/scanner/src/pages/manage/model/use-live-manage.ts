// SCR-052의 실제 API 연결. 부르는 순서와 실패 갈래는 ManageController가 지키고, 여기서는 언제 다시 받을지만 정한다:
// 60초 변경분을 받을 때마다, 연결이 돌아왔을 때, 배치를 바꾼 뒤.
import { useCallback, useEffect, useRef, useState } from "react";
import { isLead, liveRuntime, type LiveView, useOnline } from "../../../widgets/live-session";
import { type BoothView, FLAG_STATUS_LABEL, type FlagResolution, ManageController, type ManageSnapshot, type PlacementChoice, type PlaceResult } from "../../../features/gate-management";

export interface LiveManage {
  online: boolean;
  /** 마지막으로 받은 값. 오프라인이거나 다시 받기가 실패해도 앞의 것을 남긴다 */
  snap?: ManageSnapshot;
  reload(): void;
  resolveFlag(flagId: string, status: FlagResolution): Promise<void>;
  authorizeBooth(code: string): Promise<BoothView>;
  place(deviceId: string, placement: PlacementChoice): Promise<PlaceResult>;
}

interface Loaded {
  controller: ManageController;
  snap: ManageSnapshot;
}

function keepUsable(previous: Loaded | undefined, next: Loaded): Loaded {
  const lost = next.snap.state === "offline" || next.snap.state === "error";
  return lost && previous?.snap.state === "ready" ? previous : next;
}

export function useLiveManage(view: LiveView): LiveManage {
  const online = useOnline();
  const [loaded, setLoaded] = useState<Loaded>();
  const loadNo = useRef(0);
  const starting = view.mode === "loading";
  const role = isLead(view) ? "gate_lead" : "gate_staff";
  const deviceId = view.shift?.device.deviceId ?? "";

  const load = useCallback(async () => {
    const context = liveRuntime.manageContext();
    if (starting || !context) return;
    const no = ++loadNo.current;
    const controller = new ManageController({ ...context, role, deviceId, online: () => navigator.onLine });
    const snap = await controller.load();
    // 겹쳐 받으면 마지막 것만 쓴다
    if (no === loadNo.current) setLoaded((previous) => keepUsable(previous, { controller, snap }));
  }, [starting, role, deviceId]);

  useEffect(() => {
    void load();
  }, [load, online, view.lastChangesAtMs]);

  const controller = loaded?.controller;
  return {
    online,
    ...(loaded ? { snap: loaded.snap } : {}),
    reload: () => void load(),
    resolveFlag: async (flagId, status) => {
      await controller?.resolveFlag(flagId, status);
      // 처리하기 전에 시작한 다시 받기는 옛 값을 싣고 온다. 버리고 새로 받는다
      loadNo.current += 1;
      setLoaded((previous) => previous && { ...previous, snap: withResolved(previous.snap, flagId, status) });
      // 근무 화면(SCR-035)의 표도 같은 결과를 보인다
      void load();
      await liveRuntime.refreshFlags();
    },
    authorizeBooth: async (code) => (controller ? controller.authorizeBooth(code) : { kind: "error" }),
    place: async (target, placement) => {
      if (!controller) return "error";
      const result = await controller.place(target, placement);
      if (result === "ok" || result === "conflict") await load();
      // 이 기기의 배치면 판정 화면도 바로 따라간다. 배치가 없어 멈춰 있던 근무 준비는 처음부터 다시 한다
      if (result === "ok" && view.mode === "blocked") liveRuntime.restart();
      else if (result === "ok" && target === deviceId) void liveRuntime.syncChanges();
      return result;
    },
  };
}

function withResolved(snap: ManageSnapshot, flagId: string, status: FlagResolution): ManageSnapshot {
  return { ...snap, flags: snap.flags.map((f) => (f.flagId === flagId ? { ...f, resolved: true, statusLabel: FLAG_STATUS_LABEL[status] ?? status } : f)) };
}
