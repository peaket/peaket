// SCR-052 현장 관리(현장 책임자), 경로 /manage(실제 연결). 정본: docs/design/d5 §8.5, offline-gate §7.2·§9.1.
// 탭 [기기] [이상 표시] [부스] [내 예외 통과](CMP-030). 처음 탭은 d5 경로의 ?tab=(devices·flags·booth·mine)에서 고른다.
// 서버를 부르는 차례와 실패 갈래는 ManageController(manage-model)가, 그림은 manage-parts가 갖는다.
import { useState, type FormEvent } from "react";
import { boothCodeFromQr } from "../../../shared/api/qr-codes";
import { BoxOfficeLink, freshnessBannersOf, isLead, liveRuntime, LiveShell, type LiveView, ManageLink, useLiveView, withLive, zoneLabelOf } from "../../../widgets/live-session";
import { useScannerLayout, type ScannerLayout } from "../../../shared/lib/layout";
import { Link, navigate, useLocation } from "../../../shared/lib/router";
import { CodeCamera, OVERRIDE_REASONS } from "../../../features/ticket-scan";
import { kstTime } from "../../../shared/lib/time";
import { type BoothView, type DeviceRow, type ManageSnapshot, type ManageState, type ManageTab, manageTabsFor } from "../../../features/gate-management";
import {
  BoothPanel,
  BoothResult,
  DevicesPanel,
  FlagsPanel,
  isManageTab,
  ManageFrame,
  manageMain,
  MinePanel,
  PlacementCard,
  ReadinessCard,
  type BoothRecord,
} from "./manage-parts";
import { useLiveManage, type LiveManage } from "../model/use-live-manage";

export function ManageScreen() {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const view = useLiveView();
  const live = useLiveManage(view);
  const tabs = live.snap?.tabs ?? manageTabsFor(isLead(view) ? "gate_lead" : "gate_staff");
  const requested = new URLSearchParams(search).get("tab");
  const [tab, setTab] = useState<ManageTab>(isManageTab(requested) ? requested : "flags");
  const active = tabs.includes(tab) ? tab : tabs[0]!;
  const scanHref = withLive("/scan", search);

  const staleDevices = freshnessBannersOf({ role: isLead(view) ? "gate_lead" : "gate_staff", placementZone: view.placement?.gateZone, staleDevices: view.staleDevices });
  const offline = !live.online;
  const panel = () => {
    const { snap } = live;
    if (!snap || snap.state === "offline") return offline ? <p className="t-md">이 기기에 받아 둔 현장 관리 정보가 없습니다. 연결되면 저절로 받습니다.</p> : <LoadingCard />;
    if (snap.state !== "ready") return <FailedCard state={snap.state} onRetry={live.reload} />;
    if (snap.isUnplaced && (active === "flags" || active === "mine")) return <UnplacedCard onPlace={() => setTab("devices")} />;
    if (active === "flags") return <LiveFlags layout={layout} view={view} live={live} snap={snap} scanHref={scanHref} />;
    if (active === "devices") return <LiveDevices layout={layout} view={view} live={live} snap={snap} />;
    if (active === "booth") return <LiveBooth layout={layout} live={live} />;
    return <MinePanel layout={layout} items={snap.overrides.map((o) => ({ id: o.scanId, at: kstTime(o.at), seat: o.seatLabel, reason: reasonLabel(o.reason), review: o.reviewLabel }))} />;
  };

  return (
    <LiveShell
      view={view}
      layout={layout}
      bottom={
        <>
          <Link className="btn btn-outline" href={scanHref} style={{ height: 44 }}>
            <i className="ic ic-arrow-left" aria-hidden="true" />
            스캔으로 돌아가기
          </Link>
          {isLead(view) ? (
            <>
              <BoxOfficeLink />
              <ManageLink current />
            </>
          ) : null}
        </>
      }
      {...manageMain(layout)}
    >
      {staleDevices.map((b) => (
        <div className="banner banner-warning" role="alert" key={b.deviceId}>
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">{b.title}</span>
            {b.detail}
          </div>
        </div>
      ))}
      <ManageFrame layout={layout} tabs={tabs} active={active} onTab={setTab} openFlags={live.snap?.flags.filter((f) => !f.resolved).length ?? 0}>
        {offline ? <OfflineBanner /> : null}
        {panel()}
      </ManageFrame>
    </LiveShell>
  );
}

export function OfflineBanner() {
  return (
    <div className="banner banner-offline" role="status" id="off-why">
      <i className="ic ic-wifi-off" aria-hidden="true" />
      <div className="banner-body fw-b">오프라인: 배치 변경·부스 허용은 연결된 뒤에 됩니다</div>
    </div>
  );
}

const reasonLabel = (code: string): string => OVERRIDE_REASONS.find((r) => r.code === code)?.label ?? code;

function LoadingCard() {
  return (
    <section className="card state" style={{ padding: "40px 20px", gap: 12 }} aria-busy="true">
      <span className="state-icon is-primary">
        <i className="ic ic-clock" aria-hidden="true" />
      </span>
      <h2 className="t-xl">현장 관리 정보를 불러오는 중입니다</h2>
      <p className="t-sm">이 회차 기기·이상 표시·내 예외 통과를 서버에서 읽습니다.</p>
    </section>
  );
}

type FailedState = Exclude<ManageState, "ready" | "offline">;
const FAILED_TEXT: Record<FailedState, { title: string; body: string }> = {
  forbidden: { title: "권한 없음", body: "현장 책임자만 이 화면을 볼 수 있습니다." },
  error: { title: "불러오지 못했습니다", body: "스캐너 서버에 닿지 못했거나 답을 받지 못했습니다." },
};

function FailedCard({ state, onRetry }: { state: FailedState; onRetry(): void }) {
  const text = FAILED_TEXT[state];
  return (
    <section className="card state" style={{ padding: "40px 20px", gap: 12 }} role="alert" aria-labelledby="h-failed">
      <span className="state-icon is-danger">
        <i className="ic ic-alert" aria-hidden="true" />
      </span>
      <h2 className="t-xl" id="h-failed">
        {text.title}
      </h2>
      <p className="t-sm">{text.body}</p>
      <button className="btn btn-outline btn-lg" type="button" onClick={onRetry}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 불러오기
      </button>
    </section>
  );
}

/** 이상 표시와 내 예외 통과는 배치 구역마다 나눠 준다. 배치가 없으면 책임자가 이 기기부터 배치하게 한다 */
function UnplacedCard({ onPlace }: { onPlace(): void }) {
  return (
    <section className="card state" style={{ padding: "40px 20px", gap: 12 }} aria-labelledby="h-unplaced">
      <span className="state-icon is-warning">
        <i className="ic ic-alert" aria-hidden="true" />
      </span>
      <h2 className="t-xl" id="h-unplaced">
        이 기기에 배치가 없습니다
      </h2>
      <p className="t-sm">기기 탭에서 이 기기의 구역과 모드를 정하면 목록을 받습니다.</p>
      <button className="btn btn-primary btn-lg" type="button" onClick={onPlace}>
        이 기기 배치하기
      </button>
    </section>
  );
}

function LiveDevices({ layout, view, live, snap }: { layout: ScannerLayout; view: LiveView; live: LiveManage; snap: ManageSnapshot }) {
  const offline = !live.online;
  // 배치 없는 기기(예비)는 세지 않는다. 배치된 기기가 하나도 없으면 준비된 것이 아니다
  const placed = snap.devices.filter(isPlaced);
  const allReady = placed.length > 0 && placed.every((d) => d.ready);
  return (
    <DevicesPanel
      layout={layout}
      note={offline ? "마지막으로 받은 목록" : `${snap.devices.length}대`}
      faded={offline}
      devices={snap.devices.map((d) => ({
        id: d.deviceId,
        name: d.name,
        self: d.self,
        ready: d.ready,
        synced: kstTime(d.lastSyncAt),
        queue: String(d.pendingUploads),
        ...(isPlaced(d) ? { placement: d.placement } : {}),
      }))}
      placementCard={
        <PlacementCard
          layout={layout}
          devices={snap.devices.map((d) => ({ id: d.deviceId, name: d.name }))}
          // 배치가 없는 기기는 목록을 받지 못해 구역도 재입장 정책도 모른다. 구역은 서버의 현황에서 읽고, 퇴장은 서버가 가른다
          zones={snap.zones.length > 0 ? snap.zones : (view.state?.gateZones ?? [])}
          outAllowed={view.state?.reentryAllowed ?? true}
          offline={offline}
          onPlace={live.place}
        />
      }
      checkCard={<ReadinessCard layout={layout} allReady={allReady} checks={view.checks} onChange={(checks) => liveRuntime.setChecks(checks)} />}
    >
      <EventSummary snap={snap} />
    </DevicesPanel>
  );
}

const isPlaced = (d: DeviceRow): boolean => d.placement !== "배치 없음";

/** 이 회차의 집계 한 줄(서버 GateStatus) */
function EventSummary({ snap }: { snap: ManageSnapshot }) {
  const { summary } = snap;
  if (!summary) return null;
  const entries = Object.values(summary.entriesByZone).reduce((a, b) => a + b, 0);
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <span className="badge">입장 {entries}</span>
      <span className={summary.openFlags > 0 ? "badge badge-warning" : "badge"}>이상 표시 {summary.openFlags}</span>
      <span className="badge">부스 {summary.boothCount}</span>
      <span className="badge">예외 통과 {summary.overrideCount}</span>
      {summary.entryClosedAt ? <span className="badge">입장 마감 {kstTime(summary.entryClosedAt)}</span> : null}
    </div>
  );
}

function LiveFlags({ layout, view, live, snap, scanHref }: { layout: ScannerLayout; view: LiveView; live: LiveManage; snap: ManageSnapshot; scanHref: string }) {
  // 시각은 근무 고리가 받은 같은 표시에서 읽는다(ManageController의 줄에는 없다)
  const createdAt = new Map(view.flags.map((f) => [f.flagId, f.createdAt]));
  return (
    <FlagsPanel
      layout={layout}
      zone={view.placement ? zoneLabelOf(view.placement.gateZone) : undefined}
      flags={snap.flags.map((f) => ({
        id: f.flagId,
        seat: f.seatLabel,
        kind: f.kindLabel,
        at: kstTime(createdAt.get(f.flagId)),
        awareness: f.awarenessLabel,
        ...(f.resolved ? { done: f.statusLabel } : {}),
      }))}
      scanHref={scanHref}
      onVerifyScan={() => {
        liveRuntime.armVerify();
        navigate(scanHref);
      }}
      onResolve={live.resolveFlag}
    />
  );
}

const BOOTH_RECENT_MAX = 5;
const BOOTH_FAILURE: Record<Exclude<BoothView["kind"], "authorized">, string> = {
  expired: "부스 코드가 만료되었습니다. 관객에게 다시 요청하게 하세요",
  "not-found": "모르는 부스 코드입니다. 코드를 다시 확인해 주세요",
  forbidden: "현장 책임자만 부스 코드를 찍을 수 있습니다",
  offline: "연결이 끊겨 부스를 허용하지 못했습니다",
  error: "부스를 허용하지 못했습니다. 잠시 뒤 코드를 직접 넣어 다시 확인해 주세요",
};

function LiveBooth({ layout, live }: { layout: ScannerLayout; live: LiveManage }) {
  const wide = layout !== "p";
  const offline = !live.online;
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BoothView>();
  const [recent, setRecent] = useState<BoothRecord[]>([]);

  const authorize = async (boothCode: string) => {
    if (offline || busy) return;
    setBusy(true);
    const answer = await live.authorizeBooth(boothCode);
    setBusy(false);
    setResult(answer);
    setCode("");
    const atMs = Date.now();
    const record: BoothRecord | undefined =
      answer.kind === "authorized"
        ? { key: String(atMs), tone: "ok", badge: "허용", text: answer.seatLabel ?? "티켓", at: kstTime(atMs) }
        : answer.kind === "expired"
          ? { key: String(atMs), tone: "warn", badge: "만료", text: "만료된 부스 코드", at: kstTime(atMs) }
          : undefined;
    if (record) setRecent((rows) => [record, ...rows].slice(0, BOOTH_RECENT_MAX));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (code !== "") void authorize(code);
  };

  return (
    <BoothPanel
      layout={layout}
      camera={
        <CodeCamera
          label="카메라 뷰파인더(부스 코드)"
          guide="부스 코드 QR을 네모 안에 맞춰 주세요"
          wrongQrText="부스 코드 QR이 아닙니다"
          parse={boothCodeFromQr}
          onCode={(boothCode) => void authorize(boothCode)}
          enabled={!offline}
          paused={busy}
          frameWidth={wide ? 170 : 160}
          style={{ height: wide ? 280 : 250 }}
        />
      }
      form={
        <form className="col" style={{ gap: 8 }} onSubmit={submit}>
          <div className="field">
            <label className="label" htmlFor="booth-code">
              관객 화면의 부스 코드 8자
            </label>
            <input
              id="booth-code"
              className="input mono"
              style={{ height: 48 }}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
              autoComplete="off"
              maxLength={8}
              disabled={offline || busy}
              placeholder="ABCD2345"
            />
          </div>
          <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={offline || busy || code === ""}>
            {busy ? "확인하는 중" : "부스 코드 확인"}
          </button>
        </form>
      }
      result={result ? <BoothAnswer answer={result} /> : null}
      recent={recent}
    />
  );
}

function BoothAnswer({ answer }: { answer: BoothView }) {
  if (answer.kind !== "authorized") return <BoothResult ok={false} title={BOOTH_FAILURE[answer.kind]} />;
  return (
    <BoothResult ok title="부스 허용 완료: 10분 안에 관객 휴대폰에서 등록하세요">
      {answer.seatLabel} · {kstTime(answer.allowUntil)}까지
    </BoothResult>
  );
}
