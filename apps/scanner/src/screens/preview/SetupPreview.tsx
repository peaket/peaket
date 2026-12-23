// SCR-033 퍼블리싱 화면(고정 값, ?state=). 그림은 SetupScreen의 SetupBody를 그대로 쓴다.
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { LIVE_SETUP_STATES } from "../../api/live";
import { liveRuntime } from "../../app/live-runtime";
import { PreviewSwitcher, usePreviewState } from "../../app/preview";
import { navigate } from "../../app/router";
import { device, placement, prep } from "../../fixtures/scanner";
import { bottomStyle, ManageLink, stripStyle } from "../../shared/shell";
import { NoPlacementBadge, SetupBody, setupMain } from "../SetupScreen";
import { PreviewStrip } from "./PreviewStrip";

export const SETUP_STATES = LIVE_SETUP_STATES;

export function SetupPreview() {
  const { state, layout } = usePreviewState(SETUP_STATES, "준비 중");
  const noPlacement = state === "배치 없음";
  const hidePlacement = noPlacement || state === "미등록·폐기 기기";
  return (
    <>
      <ScannerShell
        strip={<PreviewStrip queue={0} hidePlacement={hidePlacement} badges={noPlacement ? <NoPlacementBadge /> : null} />}
        stripStyle={stripStyle(layout)}
        bottom={<ManageLink />}
        bottomStyle={bottomStyle(layout)}
        {...setupMain(layout)}
      >
        <SetupBody
          layout={layout}
          model={{
            state,
            deviceName: device.name,
            event: placement.event,
            ...(hidePlacement ? {} : { zone: placement.zone, mode: "in" }),
            listSeq: prep.listSeq,
            clockOffset: prep.clockOffset,
            pendingUploads: 0,
            progress: prep.progress,
            retryAfterSec: prep.retryAfterSec,
            wakeLock: "on",
            updateWaiting: state === "준비 중",
            appVersion: prep.appVersion,
            minAppVersion: prep.minAppVersion,
            onRetry: () => undefined,
            onLogin: () => navigate("/login"),
            // 새 판 적용은 미리보기에서도 진짜로 한다(서비스 워커 수명주기 확인용)
            onApplyUpdate: () => void liveRuntime.applyUpdate(),
            onStart: () => navigate("/scan"),
          }}
        />
      </ScannerShell>
      <PreviewSwitcher states={SETUP_STATES} current={state} />
    </>
  );
}
