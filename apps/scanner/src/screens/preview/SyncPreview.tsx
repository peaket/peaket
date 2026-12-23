// SCR-035 퍼블리싱 화면(고정 값, ?state=). 그림은 SyncScreen의 SyncBody를 그대로 쓴다.
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { LIVE_SYNC_STATES } from "../../api/live";
import { PreviewSwitcher, usePreviewState } from "../../app/preview";
import { deviceFlags, prep, sync } from "../../fixtures/scanner";
import { bottomStyle, ManageLink, stripStyle } from "../../shared/shell";
import { SyncBody, syncMain } from "../SyncScreen";
import { PreviewStrip } from "./PreviewStrip";

export const SYNC_STATES = LIVE_SYNC_STATES;

export function SyncPreview() {
  const { state, layout } = usePreviewState(SYNC_STATES, "정상");
  const failed = state === "업로드 실패";
  const late = state !== "정상";
  return (
    <>
      <ScannerShell
        strip={<PreviewStrip online={!failed} queue={sync.queue} queueCurrent />}
        stripStyle={stripStyle(layout)}
        bottom={<ManageLink />}
        bottomStyle={bottomStyle(layout)}
        {...syncMain(layout)}
      >
        <SyncBody
          layout={layout}
          model={{
            uploadFailed: failed,
            feedLate: late,
            queue: sync.queue,
            lastUpload: sync.lastUpload,
            feedAge: late ? "3분 전" : "1분 전",
            feedAt: late ? "18:41" : "18:44",
            serverSeq: sync.serverSeq,
            listSeq: prep.listSeq,
            stopped: false,
            needsResync: false,
            flags: deviceFlags.map((f) => ({ id: f.seat, ...f })),
            canSync: !failed,
            scanHref: "/scan",
            onSync: () => undefined,
          }}
        />
      </ScannerShell>
      <PreviewSwitcher states={SYNC_STATES} current={state} />
    </>
  );
}
