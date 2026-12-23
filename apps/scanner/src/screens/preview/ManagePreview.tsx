// SCR-052 퍼블리싱 화면(고정 값, ?state=). 조각은 실제 연결 화면과 같은 manage-parts를 쓴다.
import { CameraView } from "@peaket/ds/CameraView";
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { useState } from "react";
import type { ScannerLayout } from "../../app/layout";
import { PreviewSwitcher, usePreviewState } from "../../app/preview";
import { Link, useLocation } from "../../app/router";
import { device, fleet, myOverrides, placement, sync, zoneFlags } from "../../fixtures/scanner";
import { bottomStyle, ManageLink, stripStyle } from "../../shared/shell";
import { manageTabsFor, type ManageTab } from "../manage-model";
import { BoothPanel, BoothResult, DevicesPanel, FlagsPanel, isManageTab, ManageFrame, manageMain, MinePanel, PlacementCard, ReadinessCard, type FlagItem } from "../manage-parts";
import { OfflineBanner } from "../ManageScreen";
import { PreviewStrip } from "./PreviewStrip";

export const MANAGE_STATES = ["이상 표시", "기기 탭", "부스 탭", "내 예외 통과", "오프라인", "빈 화면"] as const;
type ManagePreviewState = (typeof MANAGE_STATES)[number];

const TAB_OF: Record<ManagePreviewState, ManageTab> = { "이상 표시": "flags", "기기 탭": "devices", "부스 탭": "booth", "내 예외 통과": "mine", 오프라인: "devices", "빈 화면": "flags" };
const FLAGS: FlagItem[] = zoneFlags.map((f) => ({ id: f.id, seat: f.seat, kind: f.kind, at: f.at, ...(f.done ? { done: f.done.result, doneAt: f.done.at } : {}) }));

export function ManagePreview() {
  const { state, layout } = usePreviewState(MANAGE_STATES, "이상 표시");
  const params = new URLSearchParams(useLocation().search);
  const requested = params.get("tab");
  const initialTab = !params.has("state") && isManageTab(requested) ? requested : TAB_OF[state];
  return (
    <>
      <PreviewBody key={`${state}-${initialTab}`} state={state} layout={layout} initialTab={initialTab} />
      <PreviewSwitcher states={MANAGE_STATES} current={state} />
    </>
  );
}

function PreviewBody({ state, layout, initialTab }: { state: ManagePreviewState; layout: ScannerLayout; initialTab: ManageTab }) {
  const [tab, setTab] = useState(initialTab);
  const offline = state === "오프라인";
  const flags = state === "빈 화면" ? [] : FLAGS;
  return (
    <ScannerShell
      strip={<PreviewStrip online={!offline} queue={sync.queue} />}
      stripStyle={stripStyle(layout)}
      bottom={
        <>
          <Link className="btn btn-outline" href="/scan" style={{ height: 44 }}>
            <i className="ic ic-arrow-left" aria-hidden="true" />
            스캔으로 돌아가기
          </Link>
          <ManageLink current />
        </>
      }
      bottomStyle={bottomStyle(layout)}
      {...manageMain(layout)}
    >
      <ManageFrame layout={layout} tabs={manageTabsFor("gate_lead")} active={tab} onTab={setTab} openFlags={flags.filter((f) => !f.done).length}>
        {offline ? <OfflineBanner /> : null}
        {tab === "flags" ? <FlagsPanel layout={layout} flags={flags} zone={placement.zone} scanHref="/scan" onVerifyScan={() => undefined} onResolve={async () => undefined} /> : null}
        {tab === "devices" ? <DevicesPreview layout={layout} offline={offline} /> : null}
        {tab === "booth" ? <BoothPreview layout={layout} offline={offline} /> : null}
        {tab === "mine" ? <MinePanel layout={layout} items={myOverrides.map((o) => ({ id: o.at, ...o }))} /> : null}
      </ManageFrame>
    </ScannerShell>
  );
}

function DevicesPreview({ layout, offline }: { layout: ScannerLayout; offline: boolean }) {
  const [checks, setChecks] = useState({ spareDevice: true, boothLine: false });
  return (
    <DevicesPanel
      layout={layout}
      note={offline ? "18:41에 마지막으로 받은 목록" : device.partner}
      faded={offline}
      devices={fleet.map((d) => ({ id: d.name, name: d.name, self: d.self, ready: d.ready, synced: d.synced, queue: d.queue, ...(d.placement ? { placement: d.placement } : {}) }))}
      placementCard={
        <PlacementCard
          layout={layout}
          devices={fleet.map((d) => ({ id: d.name, name: d.name }))}
          zones={["동문", "서문"]}
          outAllowed={false}
          offline={offline}
          initial={{ deviceId: "동문-04", gateZone: "동문", mode: "IN" }}
          onPlace={async () => "ok"}
        />
      }
      checkCard={<ReadinessCard layout={layout} allReady={false} checks={checks} onChange={setChecks} />}
    />
  );
}

function BoothPreview({ layout, offline }: { layout: ScannerLayout; offline: boolean }) {
  const wide = layout !== "p";
  return (
    <BoothPanel
      layout={layout}
      camera={
        <CameraView label="카메라 뷰파인더(부스 코드)" frameWidth={wide ? 170 : 160} style={{ height: wide ? 280 : 250, alignContent: "center", rowGap: wide ? 10 : 8, borderRadius: 12 }}>
          <p className="t-md fw-b" style={wide ? { textAlign: "center", padding: "0 12px" } : undefined}>
            부스 코드 QR을 네모 안에 맞춰 주세요
          </p>
        </CameraView>
      }
      result={
        offline ? null : (
          <BoothResult ok title="부스 허용 완료: 10분 안에 관객 휴대폰에서 등록하세요">
            R구역 3열 9번 · 18:44 허용 · 18:54까지
          </BoothResult>
        )
      }
      recent={[{ key: "sample", tone: "warn", badge: "만료", text: "부스 코드가 만료되었습니다. 관객에게 다시 요청하게 하세요", at: "18:39" }]}
    />
  );
}
