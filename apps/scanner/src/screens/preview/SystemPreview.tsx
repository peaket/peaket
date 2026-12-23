// SCR-059 퍼블리싱 화면(고정 값, ?state=). 그림은 SystemScreen의 SystemBody를 그대로 쓴다.
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { PreviewSwitcher, usePreviewState } from "../../app/preview";
import { navigate } from "../../app/router";
import { sync } from "../../fixtures/scanner";
import { bottomStyle, ManageLink, stripStyle } from "../../shared/shell";
import { SystemBody, systemMain } from "../SystemScreen";
import { PreviewStrip } from "./PreviewStrip";

export const SYSTEM_STATES = ["500", "404", "429"] as const;

export function SystemPreview({ notFound = false }: { notFound?: boolean }) {
  const { state, layout, pathname, search } = usePreviewState(SYSTEM_STATES, notFound ? "404" : "500");
  return (
    <>
      <ScannerShell strip={<PreviewStrip queue={sync.queue} />} stripStyle={stripStyle(layout)} bottom={<ManageLink />} bottomStyle={bottomStyle(layout)} {...systemMain(layout)}>
        <SystemBody state={state} layout={layout} scanHref="/scan" onRetry={() => navigate(pathname + search, { replace: true })} waitSec={18} />
      </ScannerShell>
      <PreviewSwitcher states={SYSTEM_STATES} current={state} />
    </>
  );
}
