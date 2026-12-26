// SCR-034 판정 화면의 조각(d5 §8.3, 보드 SCR-034-p·t·l). 실제 연결(ScanScreen)과 퍼블리싱(preview/ScanPreview)이 같은 조각을 쓴다.
// - 휴대폰 세로: 모드 띠 + 뷰파인더 + 책임자 도구, 판정 결과는 화면 아래 절반을 덮는다(CMP-041, 화면 절반 이상).
// - 태블릿: 뷰파인더와 판정을 위아래로 크게 두고(판정 600px), 최근 판정 표를 아래에 둔다(d5 §3.4).
// - 휴대폰 가로: 왼쪽 뷰파인더·도구, 오른쪽 400px 칸을 판정이 채운다. 아래 바(현장 관리)도 오른쪽 칸 아래에 있다.
import { CameraView } from "@peaket/ds/CameraView";
import { ScanResult, type ScanTone } from "@peaket/ds/ScanResult";
import type { CSSProperties, ReactNode } from "react";
import type { ScannerLayout } from "../../../shared/lib/layout";
import { cx } from "../../../widgets/live-session";

export function scanMain(layout: ScannerLayout): { mainClassName?: string; mainStyle?: CSSProperties } {
  return layout === "l" ? { mainStyle: { display: "grid", gridTemplateColumns: "minmax(0,1fr) 400px" } } : { mainClassName: "col" };
}

/** 판정 화면의 자리. 가로는 두 칸이고 나머지는 한 줄로 쌓는다. 태블릿은 책임자 도구가 판정 아래에 온다 */
export function ScanLayout({
  layout,
  modeBar,
  banners,
  view,
  tools,
  result,
  recent,
  manageLink,
}: {
  layout: ScannerLayout;
  modeBar?: ReactNode;
  banners?: ReactNode;
  /** 뷰파인더, 또는 그 자리에 오는 안내·예외 통과 입력 */
  view: ReactNode;
  tools?: ReactNode;
  result?: ReactNode;
  /** 태블릿에만 보인다 */
  recent?: ReactNode;
  /** 가로 배치의 오른쪽 칸 아래 [현장 관리]. 다른 배치는 셸의 아래 바가 그린다 */
  manageLink?: ReactNode;
}) {
  const title = <h1 className="sr-only">티켓 스캔 및 판정</h1>;
  if (layout === "l") {
    return (
      <>
        <div className="col" style={{ minWidth: 0 }}>
          {title}
          {modeBar}
          {banners}
          {view}
          {tools}
        </div>
        <div className="col" style={{ position: "relative", minWidth: 0, borderLeft: "1px solid var(--border)" }}>
          {manageLink ? (
            <nav className="ss-bottom" aria-label="스캐너 메뉴" style={{ marginTop: "auto", padding: "6px 12px", justifyContent: "flex-end" }}>
              {manageLink}
            </nav>
          ) : null}
          {result}
        </div>
      </>
    );
  }
  return (
    <>
      {title}
      {modeBar}
      {banners}
      {view}
      {layout === "t" ? result : null}
      {tools}
      {layout === "t" ? recent : result}
    </>
  );
}

export function ModeBar({ layout, mode, zone }: { layout: ScannerLayout; mode: "in" | "out"; zone?: string }) {
  const t = layout === "t";
  const out = mode === "out";
  return (
    <div
      className={cx(out ? "mode-out" : "mode-in", "row")}
      style={{
        justifyContent: "center",
        gap: t ? 10 : 8,
        height: t ? 56 : layout === "l" ? 44 : 48,
        fontSize: t ? 24 : 20,
        lineHeight: t ? "32px" : "27px",
        fontWeight: 800,
        flex: "none",
      }}
    >
      <i className={cx("ic", out ? "ic-arrow-left" : "ic-arrow-right", t ? "ic-28" : "ic-24")} aria-hidden="true" />
      {out ? "퇴장 모드" : "입장 모드"}
      {zone ? <span style={t ? { fontSize: 18, lineHeight: "24px", fontWeight: 700 } : { fontSize: 16, fontWeight: 700 }}>· {zone}</span> : null}
    </div>
  );
}

export function ScanBanner({ layout, tone, icon, title, children, alert = false }: { layout: ScannerLayout; tone: "offline" | "warning"; icon: string; title: string; children?: ReactNode; alert?: boolean }) {
  return (
    <div className={`banner banner-${tone} banner-strip`} role={alert ? "alert" : "status"} style={layout === "t" ? { padding: "10px 24px" } : undefined}>
      <i className={`ic ic-${icon}`} aria-hidden="true" />
      <div className="banner-body">
        <span className="fw-b">{title}</span>
        {children ? (
          <>
            <br />
            {children}
          </>
        ) : null}
      </div>
    </div>
  );
}

export function OfflineScanBanner({ layout, label }: { layout: ScannerLayout; label: string }) {
  return (
    <ScanBanner layout={layout} tone="offline" icon="wifi-off" title={label}>
      판정은 이 기기의 목록으로 계속합니다.
    </ScanBanner>
  );
}

/** 태블릿은 판정이 없는 동안 판정 자리(600px)까지 뷰파인더가 채운다. 판정이 떠도 화면이 밀리지 않는다 */
const RESULT_HEIGHT_T = 600;
const VIEWFINDER_HEIGHT_T = 220;

export function Viewfinder({
  layout,
  verifying,
  media,
  tall = false,
  crowded = false,
}: {
  layout: ScannerLayout;
  verifying: boolean;
  media?: ReactNode;
  /** 태블릿에서 판정 자리까지 채운다 */
  tall?: boolean;
  /** 휴대폰 세로에서 위에 배너가 있어 자리가 좁다 */
  crowded?: boolean;
}) {
  const t = layout === "t";
  const l = layout === "l";
  const style: CSSProperties = t
    ? { height: tall ? VIEWFINDER_HEIGHT_T + RESULT_HEIGHT_T : VIEWFINDER_HEIGHT_T, flex: "none", alignContent: "center", rowGap: 10 }
    : l
      ? { flex: 1, alignContent: "center", rowGap: 4 }
      : { flex: 1, placeItems: "start center", alignContent: "start", rowGap: 10, paddingTop: crowded ? 6 : 30 };
  const frameWidth = t ? (tall ? 260 : 150) : l ? 138 : crowded ? 120 : 140;
  return (
    <CameraView label="카메라 뷰파인더" frameWidth={frameWidth} media={media} style={style}>
      {verifying ? (
        <p className={t ? "t-md fw-b" : "t-sm fw-b"} style={{ textAlign: "center", padding: t ? "0 24px" : "0 16px" }}>
          확인 스캔: 다음 한 번만 판정하고 입장 기록을 남기지 않습니다. 찍으면 입장 판정으로 돌아갑니다
        </p>
      ) : (
        <p className={t ? "t-lg" : "t-md fw-b"}>QR을 네모 안에 맞춰 주세요</p>
      )}
    </CameraView>
  );
}

export function LeadTools({ layout, verifying, onOverride, onVerify }: { layout: ScannerLayout; verifying: boolean; onOverride(): void; onVerify(): void }) {
  const t = layout === "t";
  // 휴대폰 폭(320~360)에서 '확인 스캔 대기(한 번)'이 버튼 밖으로 넘치지 않게 두 줄을 허용한다(높이 56은 그대로)
  const fieldWrap: CSSProperties | undefined = t ? undefined : { whiteSpace: "normal", padding: "0 12px", lineHeight: "20px" };
  const bar: CSSProperties = t
    ? { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", padding: "12px 24px", borderTop: "1px solid var(--border)" }
    : { padding: layout === "l" ? "6px 12px" : 12, flex: "none", ...(layout === "l" ? { borderTop: "1px solid var(--border)" } : null) };
  return (
    <div role="group" aria-label="현장 책임자 도구" className={t ? undefined : "row"} style={{ gap: 16, background: "var(--surface)", ...bar }}>
      <button className={cx("btn btn-secondary btn-field", t ? "btn-block" : "grow")} type="button" aria-haspopup="dialog" onClick={onOverride} style={fieldWrap}>
        <i className="ic ic-hand" aria-hidden="true" />
        예외 통과
      </button>
      <button
        className={cx("btn btn-field", verifying ? "btn-primary" : "btn-outline", t ? "btn-block" : "grow")}
        type="button"
        aria-pressed={verifying}
        onClick={onVerify}
        style={fieldWrap}
      >
        <i className="ic ic-scan" aria-hidden="true" />
        {verifying ? "확인 스캔 대기(한 번)" : "확인 스캔"}
      </button>
    </div>
  );
}

/** 뷰파인더 자리에 오는 안내 카드 */
export function ScanStateCard({
  layout,
  tone,
  icon,
  title,
  children,
  action,
}: {
  layout: ScannerLayout;
  tone: "primary" | "danger";
  icon: string;
  title: string;
  children: ReactNode;
  action?: { label: string; icon: string; onClick(): void };
}) {
  const t = layout === "t";
  const card = (
    <section
      className="card state"
      role={tone === "danger" ? "alert" : "status"}
      style={t ? { flex: 1, justifyContent: "center", padding: "48px 40px", gap: 16 } : { margin: 16, padding: "32px 20px" }}
      aria-labelledby="h-scan-state"
    >
      <span className={`state-icon is-${tone}`}>
        <i className={`ic ic-${icon}`} aria-hidden="true" />
      </span>
      <h2 className={t ? "t-2xl" : "t-xl"} id="h-scan-state">
        {title}
      </h2>
      <p className={t ? "t-lg fw-m" : "t-md"}>{children}</p>
      {action ? (
        <button
          className={t ? "btn btn-outline btn-lg" : "btn btn-outline btn-lg btn-block"}
          type="button"
          style={t ? { minWidth: 320, maxWidth: "100%" } : undefined}
          onClick={action.onClick}
        >
          <i className={`ic ic-${action.icon}`} aria-hidden="true" />
          {action.label}
        </button>
      ) : null}
    </section>
  );
  // 보드 -t는 이 칸을 보드 높이에 맞춰 그렸다(897·966px). 페이지에서는 남은 높이를 채운다
  return t ? (
    <div className="col" style={{ flex: 1, minHeight: 480, padding: 24 }}>
      {card}
    </div>
  ) : (
    card
  );
}

const retryCamera = (onClick: (() => void) | undefined) => (onClick ? { label: "카메라 다시 켜기", icon: "refresh", onClick } : undefined);

/** onRetry가 없으면 사람이 권한 요청에 답하기를 기다리는 중이다 */
export function CameraPermissionCard({ layout, onRetry }: { layout: ScannerLayout; onRetry?: () => void }) {
  return (
    <ScanStateCard layout={layout} tone="primary" icon="scan" title="카메라 권한을 허용해 주세요" action={retryCamera(onRetry)}>
      티켓 QR을 찍으려면 카메라가 필요합니다. 기기에 뜬 권한 요청에서 허용을 누르세요.
    </ScanStateCard>
  );
}

export function CameraBrokenCard({ layout, onRetry }: { layout: ScannerLayout; onRetry?: () => void }) {
  return (
    <ScanStateCard layout={layout} tone="danger" icon="alert" title="예비 기기로 바꾸거나 현장 책임자를 부르세요" action={retryCamera(onRetry)}>
      이 기기의 카메라를 쓸 수 없어 티켓을 판정할 수 없습니다.
    </ScanStateCard>
  );
}

export interface VerdictView {
  tone: ScanTone;
  verdict: string;
  reason?: string;
  note?: string;
  /** 확인 스캔 결과('입장 기록 안 함') */
  verify?: boolean;
  seat?: string;
  icon?: string;
}

export function VerdictPanel({ layout, verdict }: { layout: ScannerLayout; verdict: VerdictView }) {
  const t = layout === "t";
  const l = layout === "l";
  // 휴대폰 세로는 셸(.ss, position:relative) 아래 절반을 덮는다(보드 -p: 780 중 390)
  const place: CSSProperties = l
    ? { position: "absolute", inset: 0, zIndex: 5 }
    : t
      ? { minHeight: RESULT_HEIGHT_T, flex: "none" }
      : { position: "absolute", left: 0, right: 0, bottom: 0, height: "50%", zIndex: 5 };
  return <ScanResult {...verdict} next="2초 뒤 다음 스캔" size={t ? "lg" : "md"} layout={l ? "inline" : "stack"} style={place} />;
}

export interface RecentRow {
  key: string;
  at: string;
  tone: "pass" | "reject" | "check";
  verdict: string;
  seat?: string;
  reason?: string;
}

const RECENT_BADGE: Record<RecentRow["tone"], { className: string; icon: string }> = {
  pass: { className: "badge badge-success", icon: "check-circle" },
  reject: { className: "badge badge-danger", icon: "x-circle" },
  check: { className: "badge badge-warning", icon: "alert" },
};

/** 태블릿의 최근 판정 표(이 기기 것만) */
export function RecentScans({ rows }: { rows: readonly RecentRow[] }) {
  return (
    <section
      className="col"
      style={{ gap: 10, padding: "16px 24px 20px", background: "var(--surface)", borderTop: "1px solid var(--border)" }}
      aria-labelledby="h-recent"
    >
      <div className="row between">
        <h2 className="t-lg" id="h-recent">
          최근 판정
        </h2>
        <span className="t-sm fw-b">이 기기 · 최근 {rows.length}건</span>
      </div>
      <div className="table-wrap table-scroll">
        <table className="table dense">
          <caption className="sr-only">이 기기의 최근 판정 {rows.length}건: 시각, 판정, 좌석, 사유</caption>
          <thead>
            <tr>
              <th scope="col">시각</th>
              <th scope="col">판정</th>
              <th scope="col">좌석</th>
              <th scope="col">사유</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="mono">{r.at}</td>
                <td>
                  <span className={RECENT_BADGE[r.tone].className}>
                    <i className={`ic ic-${RECENT_BADGE[r.tone].icon}`} aria-hidden="true" />
                    {r.verdict}
                  </span>
                </td>
                <td className={r.seat ? "fw-b" : "muted"}>{r.seat ?? "—"}</td>
                <td className={r.reason ? undefined : "muted"}>{r.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
