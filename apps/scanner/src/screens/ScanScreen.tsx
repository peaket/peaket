// SCR-034 티켓 스캔 및 판정, 경로 /scan(실제 연결). 정본: docs/design/d5 §8.3, offline-gate §6.4·§9.1, ADR-0521.
// 카메라 하나를 화면이 떠 있는 동안 켜 두고, 판정이나 대화상자가 보이는 동안에는 프레임만 읽지 않는다. 그림 조각은 scan-parts다.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { browserFeedbackPort } from "../app/feedback-io";
import { freshnessBannersOf } from "../app/freshness-notice";
import { useLiveView, useNow, useOnline } from "../app/hooks";
import { useScannerLayout, type ScannerLayout } from "../app/layout";
import { liveRuntime } from "../app/live-runtime";
import type { LiveVerdict, LiveView } from "../app/live-view";
import { navigate, useLocation } from "../app/router";
import { changesBadgeOf } from "../app/scan-live-state";
import { offlineLabelOf, zoneLabelOf } from "../app/strip-view";
import { useCamera } from "../app/useCamera";
import { useQrReader, useScanWorker } from "../app/useQrReader";
import { emitFeedback, feedbackOf } from "../judge/feedback";
import { messageOf, type JudgeOutcome } from "../judge/judge";
import { findOverrideTickets } from "../judge/override";
import { isLead, LiveShell, ManageLink, withLive } from "../shared/shell";
import { kstTime } from "../shared/time";
import { OverrideDialog, OverrideInline, type OverrideSource } from "./OverrideForm";
import {
  CameraBrokenCard,
  CameraPermissionCard,
  LeadTools,
  ModeBar,
  OfflineScanBanner,
  RecentScans,
  ScanBanner,
  ScanLayout,
  scanMain,
  ScanStateCard,
  VerdictPanel,
  Viewfinder,
  type RecentRow,
  type VerdictView,
} from "./scan-parts";

export function ScanScreen() {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const view = useLiveView();
  const manageLink = isLead(view) ? <ManageLink /> : undefined;
  return (
    <LiveShell view={view} layout={layout} bottom={layout === "l" ? null : manageLink} {...scanMain(layout)}>
      {view.ready ? <ScanBody view={view} layout={layout} manageLink={manageLink} /> : <NotReady view={view} layout={layout} manageLink={manageLink} />}
    </LiveShell>
  );
}

/** 준비가 끝나지 않았으면 카메라도 켜지 않는다 */
function NotReady({ view, layout, manageLink }: { view: LiveView; layout: ScannerLayout; manageLink: ReactNode }) {
  const { search } = useLocation();
  const card =
    view.mode === "loading" ? (
      <ScanStateCard layout={layout} tone="primary" icon="refresh" title="근무 준비를 확인하는 중입니다">
        목록과 배치를 받으면 바로 스캔할 수 있습니다.
      </ScanStateCard>
    ) : (
      <ScanStateCard
        layout={layout}
        tone="primary"
        icon="refresh"
        title="준비 안 됨"
        action={{ label: "근무 준비로 가기", icon: "arrow-left", onClick: () => navigate(withLive("/setup", search)) }}
      >
        목록·시계 오차·기기 배치 가운데 하나가 없어 판정하지 않습니다. 근무 준비를 다시 마쳐 주세요.
      </ScanStateCard>
    );
  return <ScanLayout layout={layout} view={card} manageLink={manageLink} />;
}

function ScanBody({ view, layout, manageLink }: { view: LiveView; layout: ScannerLayout; manageLink: ReactNode }) {
  const lead = isLead(view);
  const { verdict, state } = view;
  const [overriding, setOverriding] = useState(false);
  const closeOverride = useCallback(() => setOverriding(false), []);

  const worker = useScanWorker();
  const { client } = worker;
  const camera = useCamera(!worker.broken);
  useEffect(() => {
    if (client && state) client.prepare(state);
  }, [client, state]);
  useQrReader({
    video: camera.video,
    worker,
    reading: camera.status === "live" && verdict === undefined && !overriding,
    onRead: (raw, readAtMs) => {
      if (client) void liveRuntime.scan(raw, readAtMs, (i) => client.judge(i) as Promise<JudgeOutcome>);
    },
  });
  const announcement = useVerdictFeedback(verdict);

  const source: OverrideSource = {
    find: (query) => (state ? findOverrideTickets(state, query) : []),
    record: (input) => liveRuntime.override(input),
  };
  const result = verdict ? <VerdictPanel layout={layout} verdict={verdictViewOf(verdict)} /> : null;
  const cameraBroken = worker.broken || camera.status === "broken";
  const cameraBlocked = cameraBroken || camera.status === "denied" || camera.status === "waiting";

  const retryCamera = worker.broken ? worker.retry : camera.retry;
  const instead = () => {
    if (cameraBroken) {
      if (lead) return <OverrideInline layout={layout} source={source} onRetryCamera={retryCamera} />;
      return <CameraBrokenCard layout={layout} onRetry={retryCamera} />;
    }
    return <CameraPermissionCard layout={layout} onRetry={camera.status === "denied" ? camera.retry : undefined} />;
  };
  const video = <video ref={camera.videoRef} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />;

  return (
    <>
      <ScanLayout
        layout={layout}
        modeBar={
          <ModeBar layout={layout} mode={view.placement?.mode === "OUT" ? "out" : "in"} zone={view.placement ? zoneLabelOf(view.placement.gateZone) : undefined} />
        }
        banners={<ScanBanners view={view} layout={layout} />}
        view={
          cameraBlocked ? instead() : <Viewfinder layout={layout} verifying={view.verifying} media={video} tall={verdict === undefined} />
        }
        tools={
          lead && !cameraBlocked ? (
            <LeadTools
              layout={layout}
              verifying={view.verifying}
              onOverride={() => setOverriding(true)}
              onVerify={() => (view.verifying ? liveRuntime.cancelVerify() : liveRuntime.armVerify())}
            />
          ) : null
        }
        result={result}
        recent={<RecentScans rows={view.recent.map(recentRowOf)} />}
        manageLink={manageLink}
      />
      <p className="sr-only" aria-live="assertive">
        {announcement}
      </p>
      {overriding ? <OverrideDialog layout={layout} source={source} onClose={closeOverride} /> : null}
    </>
  );
}

/** 판정이 뜰 때마다 소리·진동을 내고, 화면 낭독기가 읽을 글을 준다 */
function useVerdictFeedback(verdict: LiveVerdict | undefined): string {
  const feedback = verdict ? feedbackOf(verdict.outcome) : undefined;
  useEffect(() => {
    if (verdict) void emitFeedback(feedbackOf(verdict.outcome), browserFeedbackPort());
  }, [verdict]);
  return feedback?.announcement ?? "";
}

/** 뷰파인더 위 알림: 오프라인, 변경분 지연, 새 앱 판, 같은 구역 기기의 지연 */
function ScanBanners({ view, layout }: { view: LiveView; layout: ScannerLayout }) {
  const browserOnline = useOnline();
  const nowMs = useNow();
  const online = browserOnline && view.reachable;
  const late = changesBadgeOf(view.lastChangesAtMs, nowMs);
  const staleDevices = freshnessBannersOf({ role: isLead(view) ? "gate_lead" : "gate_staff", placementZone: view.placement?.gateZone, staleDevices: view.staleDevices });
  return (
    <>
      {online ? null : <OfflineScanBanner layout={layout} label={offlineLabelOf(view.lastChangesAtMs, nowMs)} />}
      {online && late ? (
        <ScanBanner layout={layout} tone="warning" icon="alert" title={late}>
          판정은 이 기기의 목록으로 계속합니다.
        </ScanBanner>
      ) : null}
      {view.updateRequired ? (
        <ScanBanner layout={layout} tone="warning" icon="download" title="새 앱 판이 있습니다">
          입장 중에는 지금 판으로 계속 판정합니다. 다음 근무 준비 때 새 판을 적용합니다.
        </ScanBanner>
      ) : null}
      {staleDevices.map((b) => (
        <ScanBanner key={b.deviceId} layout={layout} tone="warning" icon="alert" title={b.title} alert>
          {b.detail}
        </ScanBanner>
      ))}
    </>
  );
}

function verdictViewOf({ outcome: o, mode }: LiveVerdict): VerdictView {
  if (o.result === "RETRY") return { tone: "check", verdict: "다시 찍어 주세요", icon: "refresh" };
  const verify = mode === "VERIFY";
  const seat = { seat: o.seatLabel, verify };
  if (o.result === "PASS") return { ...seat, tone: verify ? "verify" : "pass", verdict: "통과" };
  if (o.result === "CHECK") return { ...seat, tone: "check", verdict: "확인 필요", reason: messageOf(o), note: "현장 책임자 확인 전에는 들여보내지 마세요" };
  return { ...seat, tone: "reject", verdict: "거부", reason: messageOf(o) };
}

const RECENT_TONE = { PASS: "pass", REJECT: "reject", CHECK: "check", RETRY: "check" } as const;
const MODE_NOTE: Record<LiveVerdict["mode"], string | undefined> = { ENTRY: undefined, VERIFY: "확인 스캔", OVERRIDE: "예외 통과" };

function recentRowOf(v: LiveVerdict): RecentRow {
  const { outcome: o, mode } = v;
  const reason = [MODE_NOTE[mode], o.result === "PASS" ? undefined : messageOf(o)].filter(Boolean).join(" · ");
  return {
    key: `${v.atMs}-${mode}`,
    at: kstTime(v.atMs, { seconds: true }),
    tone: RECENT_TONE[o.result],
    verdict: verdictViewOf(v).verdict,
    ...(o.result !== "RETRY" && o.seatLabel ? { seat: o.seatLabel } : {}),
    ...(reason ? { reason } : {}),
  };
}
