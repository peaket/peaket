// SCR-035 동기화 상태와 이상 표시, 경로 /sync. 시각 기준: 캔버스 보드 SCR-035-p·t·l. 정본: docs/design/d5 §8.4, d3 SCR-035.
// 업로드 대기·마지막 변경분·반영한 서버 변경 일련번호(StatTile) → 이 기기 관련 이상 표시 표 → [지금 동기화](56px 이상).
// SyncBody는 그리기만 하고, 값은 실제 연결(SyncScreen)과 퍼블리싱(preview/SyncPreview)이 각각 준다.
// 가로 보드는 '정상'만 그렸다. 가로의 '변경분 지연'·'업로드 실패'는 세로 보드의 경고 모양을 작은 타일에 옮겼다(추천안).
import type { CSSProperties } from "react";
import { formatAge } from "../api/live";
import { useLiveView, useNow, useOnline } from "../app/hooks";
import { useScannerLayout, type ScannerLayout } from "../app/layout";
import { liveRuntime } from "../app/live-runtime";
import type { LiveView } from "../app/live-view";
import { Link, useLocation } from "../app/router";
import { changesBadgeOf } from "../app/scan-live-state";
import { isLead, LiveShell, withLive } from "../shared/shell";
import { kstTime } from "../shared/time";
import { flagsViewOf } from "./manage-model";

export interface SyncFlagRow {
  id: string;
  seat: string;
  kind: string;
  at: string;
  /** 처리한 결과(정상·부적정·판단 불가). 처리 전이면 없다 */
  done?: string;
}

export interface SyncModel {
  /** 올리지 못한 기록이 있고 마지막 올리기가 실패했다 */
  uploadFailed: boolean;
  /** 변경분을 2분 넘게 못 받았다 */
  feedLate: boolean;
  queue: number;
  lastUpload: string;
  /** 마지막 변경분 뒤 지난 시간과 그 시각 */
  feedAge: string;
  feedAt: string;
  serverSeq: string;
  listSeq?: string;
  /** 기기 폐기·등록 해제로 업로드를 멈췄다 */
  stopped: boolean;
  needsResync: boolean;
  /** 현장 책임자만 받는다. 없으면 표를 그리지 않는다 */
  flags?: SyncFlagRow[];
  canSync: boolean;
  scanHref: string;
  onSync(): void;
}

export function syncMain(layout: ScannerLayout): { mainClassName?: string; mainStyle: CSSProperties } {
  if (layout === "l") return { mainStyle: { display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 20, padding: "12px 20px" } };
  return { mainClassName: "col", mainStyle: layout === "t" ? { padding: "20px 24px 24px", gap: 20 } : { padding: "12px 16px 16px", gap: 12 } };
}

const ageOf = (atMs: number | undefined, nowMs: number): string => (atMs === undefined ? "—" : formatAge(Math.max(0, nowMs - atMs)));

function flagRowsOf(view: LiveView): SyncFlagRow[] {
  return flagsViewOf([...view.flags]).map((row, i) => ({
    id: row.flagId,
    seat: row.seatLabel || "—",
    kind: row.kindLabel,
    at: kstTime(view.flags[i]?.createdAt),
    ...(row.resolved ? { done: row.statusLabel } : {}),
  }));
}

export function SyncScreen() {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const view = useLiveView();
  const nowMs = useNow();
  const online = useOnline();
  return (
    <LiveShell view={view} layout={layout} queueCurrent {...syncMain(layout)}>
      <SyncBody
        layout={layout}
        model={{
          uploadFailed: view.queue > 0 && view.uploadFailed,
          feedLate: changesBadgeOf(view.lastChangesAtMs, nowMs) !== undefined,
          queue: view.queue,
          lastUpload: ageOf(view.lastUploadAtMs, nowMs),
          feedAge: ageOf(view.lastChangesAtMs, nowMs),
          feedAt: kstTime(view.lastChangesAtMs),
          serverSeq: view.state ? `#${view.state.lastSeq}` : "—",
          listSeq: view.shift ? `#${view.shift.packageSeq}` : undefined,
          stopped: view.uploadStopped !== undefined,
          needsResync: view.needsResync,
          ...(isLead(view) ? { flags: flagRowsOf(view) } : {}),
          canSync: online,
          scanHref: withLive("/scan", search),
          onSync: () => void liveRuntime.syncNow(),
        }}
      />
    </LiveShell>
  );
}

export function SyncBody({ model, layout }: { model: SyncModel; layout: ScannerLayout }) {
  const t = layout === "t";
  const l = layout === "l";
  const fail = model.uploadFailed;
  const late = model.feedLate;
  const seqNote = model.listSeq ? `목록 ${model.listSeq} 이후 변경분까지 반영했습니다` : "이 기기에 저장한 목록입니다";

  const title = (
    <div className="row" style={{ gap: 4, marginLeft: -10 }}>
      <Link className="icon-btn" href={model.scanHref} aria-label="스캔 화면으로 돌아가기">
        <i className="ic ic-arrow-left" aria-hidden="true" />
      </Link>
      <h1 className={t ? "t-2xl" : "t-xl"} id={l ? "h-st" : undefined}>
        동기화 상태
      </h1>
    </div>
  );

  const tilePad: CSSProperties = t ? { padding: "16px 18px" } : l ? { padding: "8px 12px", gap: 2 } : { padding: "12px 14px" };
  const smallValue: CSSProperties | undefined = l ? { fontSize: 22, lineHeight: "26px" } : undefined;

  const uploadTile = (
    <div className={fail ? "stat is-breached" : "stat"} style={tilePad}>
      <span className="stat-label">업로드 대기</span>
      <span className="stat-value" style={smallValue}>
        {model.queue}건
      </span>
      {fail ? (
        <p className={t ? "row t-md fw-b" : "row t-sm fw-b"} id="up-fail" role="alert" style={{ gap: 6, alignItems: "flex-start", color: "var(--danger)" }}>
          <i className="ic ic-alert-circle ic-16" aria-hidden="true" style={t ? { marginTop: 3 } : undefined} />
          업로드 대기 {model.queue}건 · 연결되면 바로 다시 보냅니다
        </p>
      ) : null}
      {model.stopped ? (
        <p className={t ? "row t-md fw-b" : "row t-sm fw-b"} role="alert" style={{ gap: 6, alignItems: "flex-start", color: "var(--danger)" }}>
          <i className="ic ic-ban ic-16" aria-hidden="true" style={t ? { marginTop: 3 } : undefined} />
          기기 폐기 또는 등록 해제로 업로드를 멈췄습니다. 기록은 기기에 남아 있습니다.
        </p>
      ) : null}
      {model.needsResync ? (
        <p className={t ? "row t-md fw-b" : "row t-sm fw-b"} role="status" style={{ gap: 6, alignItems: "flex-start" }}>
          <i className="ic ic-refresh ic-16" aria-hidden="true" style={t ? { marginTop: 3 } : undefined} />
          다음 동기화에 전체 목록을 다시 받습니다.
        </p>
      ) : null}
      <span className="stat-meta">마지막 업로드 {model.lastUpload}</span>
    </div>
  );

  const feedTile = (
    <div className={late ? "stat is-burning" : "stat"} style={tilePad}>
      <span className="stat-label">마지막 변경분 수신</span>
      {late ? (
        <>
          <div className="row wrap" style={{ gap: "4px 8px" }}>
            <span className="stat-value" style={smallValue}>
              {model.feedAge}
            </span>
            <span className="badge badge-warning">
              <i className="ic ic-alert" aria-hidden="true" />
              변경분 2분 넘게 못 받음
            </span>
          </div>
          <span className="stat-meta">{model.feedAt} 수신 · 판정은 이 기기의 목록으로 계속합니다</span>
        </>
      ) : (
        <>
          <span className="stat-value" style={smallValue}>
            {model.feedAge}
          </span>
          <span className="stat-meta">{model.feedAt} 수신 · 화면이 켜진 동안 60초마다 받습니다</span>
        </>
      )}
    </div>
  );

  const seqTile = t ? (
    <div className="stat" style={{ gridColumn: "1 / -1", flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: "4px 16px", padding: "16px 18px" }}>
      <span className="stat-label" style={{ width: "100%" }}>
        반영한 서버 변경 일련번호
      </span>
      <span className="stat-value mono">{model.serverSeq}</span>
      <span className="stat-meta">{seqNote}</span>
    </div>
  ) : (
    <div className="stat" style={tilePad}>
      <span className="stat-label">반영한 서버 변경 일련번호</span>
      <span className="stat-value mono" style={l ? smallValue : { fontSize: 26 }}>
        {model.serverSeq}
      </span>
      <span className="stat-meta">{seqNote}</span>
    </div>
  );

  const flagRows = model.flags;
  const flags = flagRows ? (
    <section className="col" style={{ gap: t ? 10 : 8 }} aria-labelledby="h-fl">
      <div className="row between">
        <h2 className="t-lg" id="h-fl">
          이 기기 관련 이상 표시
        </h2>
        <span className={t ? "badge badge-lg badge-warning" : "badge badge-warning"}>{flagRows.filter((f) => !f.done).length}건</span>
      </div>
      <div className="table-wrap table-scroll">
        <table className={t ? "table" : "table dense"}>
          <caption className="sr-only">이 기기 관련 이상 표시 {flagRows.length}건: 좌석, 종류, 시각</caption>
          <thead>
            <tr>
              <th scope="col">좌석</th>
              <th scope="col">종류</th>
              <th scope="col" className="r">
                시각
              </th>
            </tr>
          </thead>
          <tbody>
            {flagRows.map((f) => (
              <tr key={f.id}>
                <td className="fw-b">{f.seat}</td>
                <td>
                  {f.kind}
                  {f.done ? (
                    <>
                      {" "}
                      <span className="badge badge-success">{f.done}</span>
                    </>
                  ) : null}
                </td>
                <td className="r">{f.at}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {flagRows.length === 0 ? <p className="t-sm">이상 표시가 없습니다</p> : null}
    </section>
  ) : null;

  const syncButton = (
    <button
      className="btn btn-primary btn-xl btn-block"
      type="button"
      onClick={model.canSync ? model.onSync : undefined}
      aria-disabled={model.canSync ? undefined : true}
      aria-describedby={model.canSync ? undefined : "sync-why"}
      style={l ? { marginTop: "auto" } : undefined}
    >
      <i className="ic ic-refresh" aria-hidden="true" />
      지금 동기화
    </button>
  );
  const why = model.canSync ? null : (
    <p className="t-sm fw-b" id="sync-why">
      연결된 뒤에 누를 수 있습니다. 연결되면 바로 저절로 올립니다
    </p>
  );
  const info = (
    <p className={l ? "row t-sm fw-m" : "row t-md fw-m"} style={{ gap: 8, alignItems: "flex-start" }}>
      <i className={l ? "ic ic-info ic-16" : "ic ic-info"} aria-hidden="true" />
      로그아웃하거나 권한이 해제되어도 남은 기록은 기기 인증으로 올라갑니다
    </p>
  );

  if (l) {
    return (
      <>
        <section className="col" style={{ gap: 8 }} aria-labelledby="h-st">
          {title}
          {uploadTile}
          {feedTile}
          {seqTile}
        </section>
        <div className="col" style={{ gap: 10 }}>
          {flags}
          {syncButton}
          {why}
          {info}
        </div>
      </>
    );
  }
  return (
    <>
      {title}
      <section className="col" style={t ? undefined : { gap: 10 }} aria-labelledby="h-st">
        <h2 className="sr-only" id="h-st">
          동기화 수치
        </h2>
        {t ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 16 }}>
            {uploadTile}
            {feedTile}
            {seqTile}
          </div>
        ) : (
          <>
            {uploadTile}
            {feedTile}
            {seqTile}
          </>
        )}
      </section>
      {flags}
      <div className="col" style={{ gap: t ? 12 : 10, marginTop: "auto" }}>
        {syncButton}
        {why}
        {info}
      </div>
    </>
  );
}
