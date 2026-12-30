// SCR-033 근무 준비, 경로 /setup. 시각 기준: 캔버스 보드 SCR-033-p·t·l. 정본: docs/design/d5 §8.2, d3 SCR-033.
// 배치(읽기 전용) → 목록 받기 → 시계 오차·업로드 대기 → 준비 완료면 [스캔 시작](56px 이상, d5 §3.4).
// SetupBody는 그리기만 하고, 값은 실제 연결(SetupScreen)과 퍼블리싱(preview/SetupPreview)이 각각 준다.
// 가로 보드는 '준비 완료'·'앱 판이 낮음'만 그렸다. 나머지 상태의 가로 배치는 같은 두 칸 격자에 세로 보드의 내용을 옮겼다(추천안).
import type { CSSProperties, ReactNode } from "react";
import { formatClockOffset, type LiveSetupState } from "../../../shared/api/live";
import { cx, isLead, liveRuntime, LiveShell, type LiveView, useLiveView, useNow, useWaitingUpdate, type WakeLockStatus, withLive, zoneLabelOf } from "../../../widgets/live-session";
import { useScannerLayout, type ScannerLayout } from "../../../shared/lib/layout";
import { navigate, useLocation } from "../../../shared/lib/router";
import { kstDateTime } from "../../../shared/lib/time";

export interface SetupModel {
  state: LiveSetupState;
  /** '준비 중'인데 서버에 닿지 못해 멈췄다 */
  unreachable?: boolean;
  /** '미등록·폐기 기기' 가운데 등록된 적이 없는 기기 */
  unregistered?: boolean;
  deviceName?: string;
  event?: string;
  /** 배치. 없거나 모르면 비운다 */
  zone?: string;
  mode?: "in" | "out";
  listSeq?: string;
  clockOffset?: string;
  pendingUploads: number;
  /** 목록을 받은 비율(%). 모르면 비운다 */
  progress?: number;
  /** 목록 받기 제한에서 다시 누를 수 있을 때까지 남은 초 */
  retryAfterSec?: number;
  wakeLock: WakeLockStatus;
  /** 새 앱 판이 받아져 기다리고 있다 */
  updateWaiting: boolean;
  appVersion: string;
  minAppVersion?: string;
  /** 현장 책임자는 현장 관리에서 이 기기를 스스로 배치한다 */
  canPlace: boolean;
  onRetry(): void;
  onLogin(): void;
  onApplyUpdate(): void;
  onStart(): void;
}

const WAKE_LOCK_TEXT: Record<WakeLockStatus, string> = {
  on: "화면 꺼짐 방지 켜짐",
  off: "화면 꺼짐 방지 꺼짐",
  unsupported: "화면 꺼짐 방지 지원 안 함",
};

export function setupMain(layout: ScannerLayout): { mainClassName?: string; mainStyle: CSSProperties } {
  if (layout === "l") return { mainStyle: { display: "grid", gridTemplateColumns: "minmax(0,1.1fr) minmax(0,1fr)", gap: 20, padding: "16px 20px" } };
  return { mainClassName: "col", mainStyle: layout === "t" ? { padding: 24, gap: 20 } : { padding: 16, gap: 12 } };
}

/** SCR-033·상태 띠의 '배치 없음' 배지 */
export function NoPlacementBadge() {
  return (
    <span className="badge badge-warning">
      <i className="ic ic-alert" aria-hidden="true" />
      배치 없음
    </span>
  );
}

/** 공연 제목과 시작(예: LUMEN 콘서트 · 10. 25. 18:00). 여러 회차에 배정된 스태프가 다른 회차로 로그인한 것을 알아차리게 한다 */
function eventTextOf(shift: LiveView["shift"]): string | undefined {
  return [shift?.eventTitle, shift?.eventStartsAt && kstDateTime(shift.eventStartsAt)].filter(Boolean).join(" · ") || undefined;
}

function modelOf(view: LiveView, nowMs: number): Omit<SetupModel, "updateWaiting" | "onRetry" | "onLogin" | "onApplyUpdate" | "onStart"> {
  const { blocked, shift, state } = view;
  const placement = state?.placement ?? shift?.placement;
  const retryAtMs = blocked?.retryAtMs;
  return {
    state: view.setupState,
    unreachable: blocked?.setupState === "준비 중",
    unregistered: blocked?.unregistered ?? shift?.device.enrolled === false,
    deviceName: shift?.device.name,
    event: eventTextOf(shift),
    ...(placement ? { zone: zoneLabelOf(placement.gateZone), mode: placement.mode === "OUT" ? "out" : "in" } : {}),
    listSeq: state ? `#${state.lastSeq}` : undefined,
    clockOffset: view.clockOffsetMs === undefined ? undefined : formatClockOffset(view.clockOffsetMs),
    pendingUploads: view.queue,
    retryAfterSec: retryAtMs === undefined ? undefined : Math.max(0, Math.ceil((retryAtMs - nowMs) / 1_000)),
    wakeLock: view.wakeLock,
    appVersion: view.appVersion,
    minAppVersion: view.minAppVersion,
    canPlace: isLead(view),
  };
}

export function SetupScreen() {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const view = useLiveView();
  const nowMs = useNow();
  const updateWaiting = useWaitingUpdate();
  const start = () => {
    // 준비 보고는 화면 이동을 막지 않는다. 연결이 느려도 바로 스캔한다
    void liveRuntime.reportReadiness();
    navigate(withLive("/scan", search));
  };
  return (
    <LiveShell view={view} layout={layout} badges={view.setupState === "배치 없음" ? <NoPlacementBadge /> : null} {...setupMain(layout)}>
      <SetupBody
        layout={layout}
        model={{
          ...modelOf(view, nowMs),
          updateWaiting,
          onRetry: () => liveRuntime.restart(),
          onLogin: () => void liveRuntime.logout(),
          onApplyUpdate: () => void liveRuntime.applyUpdate(),
          onStart: start,
        }}
      />
    </LiveShell>
  );
}

function ListProgress({ percent, percentClass }: { percent: number | undefined; percentClass: string }) {
  if (percent === undefined) {
    return (
      <div className="progress progress-lg indet" role="progressbar" aria-label="목록 받기" aria-valuetext="받는 중">
        <span />
      </div>
    );
  }
  return (
    <div className="row" style={{ gap: 10 }}>
      <div className="progress progress-lg grow" role="progressbar" aria-label="목록 받기" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className={percentClass}>{percent}%</span>
    </div>
  );
}

export function SetupBody({ model, layout }: { model: SetupModel; layout: ScannerLayout }) {
  const t = layout === "t";
  const l = layout === "l";
  const st = model.state;
  const revoked = st === "미등록·폐기 기기";
  const noPl = st === "배치 없음";
  const old = st === "앱 판이 낮음";
  const ready = st === "준비 완료";
  const preparing = st === "준비 중";
  const limited = st === "목록 받기 제한";
  const denied = st === "목록 받기 거부";
  const unreachable = preparing && model.unreachable === true;
  const receiving = preparing && !unreachable;
  const listBlocked = limited || denied;
  const hasPlacement = model.zone !== undefined && !noPl && !revoked;
  const listDone = ready || old;
  const notReady = !ready && !revoked;
  const waitSec = model.retryAfterSec ?? 0;
  const headBadge = (tone: "success" | "warning" | "danger") => cx("badge", t && "badge-lg", `badge-${tone}`);

  const head = (
    <div className="col" style={{ gap: t ? 8 : l ? 4 : 6 }}>
      <h1 className={t ? "t-2xl" : "t-xl"}>근무 준비</h1>
      <p className={t ? "row wrap t-lg" : "row wrap t-md"} style={{ gap: t ? "8px 10px" : "6px 8px" }}>
        {model.deviceName ? <span className={t ? undefined : "fw-b"}>기기 {model.deviceName}</span> : null}
        {revoked ? (
          <span className={headBadge(model.unregistered ? "warning" : "danger")}>
            <i className={model.unregistered ? "ic ic-alert" : "ic ic-ban"} aria-hidden="true" />
            {model.unregistered ? "등록되지 않은 기기" : "폐기된 기기"}
          </span>
        ) : (
          <>
            <span className={headBadge("success")}>
              <i className="ic ic-shield" aria-hidden="true" />
              기기 키 등록됨
            </span>
            <span className={headBadge(model.wakeLock === "on" ? "success" : "warning")}>
              <i className="ic ic-sun" aria-hidden="true" />
              {WAKE_LOCK_TEXT[model.wakeLock]}
            </span>
          </>
        )}
      </p>
    </div>
  );

  const cardPad: CSSProperties = t ? { padding: 20, gap: 10 } : l ? { padding: "14px 16px", gap: 6 } : { padding: 16, gap: 8 };

  const placementCard = (
    <section className="card col" style={cardPad} aria-labelledby="h-pl">
      <div className="row between" style={t ? { gap: 8 } : undefined}>
        <h2 className="t-lg" id="h-pl">
          이 기기의 배치
        </h2>
        <span className="badge badge-outline">
          <i className="ic ic-lock" aria-hidden="true" />
          {l ? "읽기 전용 · 책임자·파트너가 정함" : "읽기 전용"}
        </span>
      </div>
      {hasPlacement ? (
        <div className="col" style={{ gap: t ? 10 : l ? 6 : 8 }}>
          {model.event ? <p className="t-md fw-b">{model.event}</p> : null}
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="badge badge-lg badge-outline">{model.zone}</span>
            <span className={model.mode === "out" ? "badge badge-lg mode-out" : "badge badge-lg mode-in"}>
              <i className={model.mode === "out" ? "ic ic-arrow-left" : "ic ic-arrow-right"} aria-hidden="true" />
              {model.mode === "out" ? "퇴장 모드" : "입장 모드"}
            </span>
          </div>
          {l ? null : <p className="t-sm">현장 책임자·파트너가 정합니다.</p>}
        </div>
      ) : null}
      {!hasPlacement && !noPl ? <p className="t-sm">{preparing && !unreachable ? "배치를 확인하는 중입니다." : "배치를 확인하지 못했습니다."}</p> : null}
      {noPl ? (
        <div className="col" style={{ gap: t ? 10 : 8 }}>
          <div className="banner banner-warning" role="alert">
            <i className="ic ic-alert" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">{model.canPlace ? "현장 관리에서 이 기기를 배치하세요" : "현장 책임자에게 기기 배치를 요청하세요"}</span>
              배치(게이트 구역·입장 또는 퇴장)를 받기 전에는 스캔을 시작할 수 없습니다.
            </div>
          </div>
          <button className="btn btn-outline btn-lg btn-block" type="button" onClick={model.onRetry}>
            <i className="ic ic-refresh" aria-hidden="true" />
            배치 다시 확인하기
          </button>
        </div>
      ) : null}
    </section>
  );

  const pctClass = t ? "t-lg num" : "t-md fw-b num";
  const listCard = (
    <section className="card col" style={cardPad} aria-labelledby="h-dl">
      <div className="row between" style={t ? { gap: 8 } : undefined}>
        <h2 className="t-lg" id="h-dl">
          목록 받기
        </h2>
        {receiving ? <span className="badge badge-primary">받는 중</span> : null}
        {listDone ? (
          <span className="badge badge-success">
            <i className="ic ic-check" aria-hidden="true" />
            완료
          </span>
        ) : null}
        {limited || unreachable ? <span className="badge badge-warning">멈춤</span> : null}
        {denied ? <span className="badge badge-danger">거부</span> : null}
        {noPl ? <span className="badge">대기</span> : null}
      </div>
      {!listBlocked && !(l && listDone) ? <p className="t-sm">입장 시작 전에 목록을 내려받으세요.</p> : null}
      {receiving ? <ListProgress percent={model.progress} percentClass={pctClass} /> : null}
      {unreachable ? (
        <div className="col" style={{ gap: 10 }}>
          <div className="banner banner-warning" role="alert">
            <i className="ic ic-wifi-off" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">스캐너 서버에 닿지 못했습니다</span>
              연결을 확인한 뒤 다시 시도하세요. 연결이 돌아오면 저절로 다시 받습니다.
            </div>
          </div>
          <button className="btn btn-outline btn-lg btn-block" type="button" onClick={model.onRetry}>
            <i className="ic ic-refresh" aria-hidden="true" />
            다시 시도
          </button>
        </div>
      ) : null}
      {listDone ? (
        <div className="row" style={{ gap: 10 }}>
          <div className="progress progress-lg progress-success grow" role="progressbar" aria-label="목록 받기" aria-valuenow={100} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: "100%" }} />
          </div>
          <span className={pctClass}>100%</span>
        </div>
      ) : null}
      {noPl ? <p className="t-sm fw-b">배치를 받은 뒤에 목록을 받습니다.</p> : null}
      {denied ? (
        <div className="col" style={{ gap: 10 }}>
          <div className="banner banner-danger" role="alert">
            <i className="ic ic-ban" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">이 회차 목록을 받을 수 없습니다</span>
              다시 로그인하거나 책임자에게 알리세요.
            </div>
          </div>
          <button className="btn btn-outline btn-lg btn-block" type="button" onClick={model.onLogin}>
            <i className="ic ic-logout" aria-hidden="true" />
            다시 로그인하기
          </button>
        </div>
      ) : null}
      {limited ? (
        <div className="col" style={{ gap: 10 }}>
          <div className="banner banner-warning" role="alert">
            <i className="ic ic-clock" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">잠시 뒤 다시 받으세요</span>
              목록은 기기당 1분에 3번까지 받습니다.
            </div>
          </div>
          <button
            className="btn btn-outline btn-lg btn-block"
            type="button"
            aria-disabled={waitSec > 0 ? "true" : undefined}
            aria-describedby={waitSec > 0 ? "dl-why" : undefined}
            onClick={waitSec > 0 ? undefined : model.onRetry}
          >
            <i className="ic ic-download" aria-hidden="true" />
            목록 다시 받기
          </button>
          {waitSec > 0 ? (
            <p className="t-sm fw-b" id="dl-why">
              {waitSec}초 뒤에 누를 수 있습니다
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );

  const statStyle: CSSProperties | undefined = t ? undefined : { padding: "10px 12px", gap: 4 };
  const valueStyle = (muted: boolean): CSSProperties | undefined => {
    const base: CSSProperties = t ? {} : { fontSize: 22, lineHeight: "28px" };
    return muted ? { ...base, color: "var(--text-muted)" } : t ? undefined : base;
  };
  const stat = (label: string, value: string, meta: string, muted = false) => (
    <div className="stat" style={statStyle}>
      <span className="stat-label">{label}</span>
      <span className="stat-value" style={valueStyle(muted)}>
        {value}
      </span>
      <span className="stat-meta">{meta}</span>
    </div>
  );
  const stats = (
    <section aria-label="준비 상태 수치" style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: t ? 16 : 8 }}>
      {listDone && model.listSeq ? stat("목록 일련번호", model.listSeq, "받음") : stat("목록 일련번호", "—", "받기 전", true)}
      {hasPlacement && model.clockOffset ? stat("시계 오차", model.clockOffset, "보정됨") : stat("시계 오차", "—", "재기 전", true)}
      {stat("업로드 대기", `${model.pendingUploads}건`, model.pendingUploads === 0 ? "비어 있음" : "연결되면 올립니다")}
    </section>
  );

  const newVersion = model.updateWaiting && !old && !revoked ? (
    <div className="banner banner-info">
      <i className="ic ic-download" aria-hidden="true" />
      {t ? (
        <>
          <div className="banner-body">
            <span className="banner-title">새 앱 버전이 있습니다</span>근무 준비 때 새 버전을 적용합니다.
          </div>
          <button className="btn btn-outline" type="button" style={{ height: 44, alignSelf: "center" }} onClick={model.onApplyUpdate}>
            새 버전 적용하기
          </button>
        </>
      ) : (
        <div className="banner-body">
          <span className="banner-title">새 앱 버전이 있습니다</span>근무 준비 때 새 버전을 적용합니다.
          <div style={{ marginTop: 6 }}>
            <button className="btn btn-outline btn-sm" type="button" style={{ height: 44 }} onClick={model.onApplyUpdate}>
              새 버전 적용하기
            </button>
          </div>
        </div>
      )}
    </div>
  ) : null;

  const oldBanner = old ? (
    <div className="banner banner-warning" role="alert">
      <i className="ic ic-alert" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">이 앱 판으로는 근무를 시작할 수 없습니다. 새 버전을 적용해 주세요</span>이 기기 앱 {model.appVersion} · 근무에
        필요한 판 {model.minAppVersion ?? "—"} 이상
        {t ? null : (
          <div style={{ marginTop: 6 }}>
            <button className="btn btn-primary btn-sm" type="button" style={{ minHeight: 44 }} onClick={model.onApplyUpdate}>
              <i className="ic ic-download" aria-hidden="true" />새 버전 적용
            </button>
          </div>
        )}
      </div>
      {t ? (
        <button className="btn btn-primary btn-lg" type="button" style={{ alignSelf: "center" }} onClick={model.onApplyUpdate}>
          <i className="ic ic-download" aria-hidden="true" />새 버전 적용
        </button>
      ) : null}
    </div>
  ) : null;

  const whyClass = t ? "t-md fw-b" : "t-sm fw-b";
  const reasons: { id: string; text: string; live?: boolean; on: boolean }[] = [
    { id: "start-why-1", text: "목록을 다 받으면 스캔을 시작할 수 있습니다", live: true, on: receiving },
    { id: "start-why-2", text: "기기 배치가 없어 스캔을 시작할 수 없습니다", on: noPl },
    { id: "start-why-3", text: "목록을 받은 뒤에 스캔을 시작할 수 있습니다", on: listBlocked || unreachable },
    { id: "start-why-4", text: "새 버전을 적용한 뒤에 스캔을 시작할 수 있습니다", on: old },
  ];
  const shown = reasons.filter((r) => r.on);
  const startArea: ReactNode = ready ? (
    <div className="col" style={{ gap: t ? 12 : 10, marginTop: "auto" }}>
      <div className="banner banner-success" role="status">
        <i className="ic ic-check-circle" aria-hidden="true" />
        <div className="banner-body fw-b">
          준비 완료: 목록 {model.listSeq}, 시계 오차 {model.clockOffset}, 업로드 대기 {model.pendingUploads}건
        </div>
      </div>
      <button className="btn btn-primary btn-xl btn-block" type="button" onClick={model.onStart}>
        <i className="ic ic-scan" aria-hidden="true" />
        스캔 시작
      </button>
    </div>
  ) : notReady ? (
    <div className="col" style={{ gap: t ? 12 : 10, marginTop: "auto" }}>
      {shown.map((r) => (
        <p key={r.id} className={whyClass} id={r.id} role={r.live ? "status" : undefined}>
          {r.text}
        </p>
      ))}
      <button
        className="btn btn-primary btn-xl btn-block"
        type="button"
        aria-disabled="true"
        aria-describedby={shown.map((r) => r.id).join(" ") || undefined}
      >
        <i className="ic ic-scan" aria-hidden="true" />
        스캔 시작
      </button>
    </div>
  ) : null;

  const revokedCard = revoked ? (
    <section
      className="card state"
      role="alert"
      style={t ? { padding: "56px 40px", gap: 16 } : { padding: "36px 20px", ...(l ? { gridColumn: "1 / -1" } : null) }}
      aria-labelledby="h-rev"
    >
      <span className="state-icon is-danger">
        <i className="ic ic-ban" aria-hidden="true" />
      </span>
      <h2 className={t ? "t-2xl" : "t-xl"} id="h-rev">
        운영자에게 기기 등록을 요청하세요
      </h2>
      <p className={t ? "t-lg fw-m" : "t-md"}>기기 키가 없거나 폐기된 기기입니다. 이 기기로는 근무를 준비할 수 없습니다.</p>
      <button
        className={t ? "btn btn-outline btn-lg" : "btn btn-outline btn-lg btn-block"}
        type="button"
        onClick={model.onLogin}
        style={t ? { minWidth: 360, maxWidth: "100%" } : undefined}
      >
        로그인 화면으로 돌아가기
      </button>
    </section>
  ) : null;

  if (l) {
    return (
      <>
        <div className="col" style={{ gap: 10 }}>
          {head}
          {revoked ? null : placementCard}
          {revoked ? null : listCard}
        </div>
        <div className="col" style={{ gap: 10 }}>
          {revoked ? null : stats}
          {newVersion}
          {oldBanner}
          {startArea}
        </div>
        {revokedCard}
      </>
    );
  }
  if (t) {
    return (
      <>
        {head}
        {revoked ? null : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 16 }}>
            {placementCard}
            {listCard}
          </div>
        )}
        {revoked ? null : stats}
        {newVersion}
        {oldBanner}
        {revokedCard}
        {startArea}
      </>
    );
  }
  return (
    <>
      {head}
      {revoked ? null : placementCard}
      {revoked ? null : listCard}
      {revoked ? null : stats}
      {newVersion}
      {oldBanner}
      {startArea}
      {revokedCard}
    </>
  );
}
