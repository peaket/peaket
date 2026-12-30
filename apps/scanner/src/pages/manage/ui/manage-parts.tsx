// SCR-052 현장 관리의 조각(d5 §8.5, 보드 SCR-052-p·t·l). 실제 연결(ManageScreen)과 퍼블리싱(preview/ManagePreview)이 같은 조각을 쓴다.
// - 휴대폰 세로 보드에는 '내 예외 통과' 패널이 없어 태블릿·가로 보드의 표를 같은 내용으로 옮겼다.
// - 가로 보드는 '이상 표시'·'내 예외 통과'만 그렸다. 가로의 기기·부스 탭은 태블릿의 카드 2열을 쓴다(추천안).
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { ScannerLayout } from "../../../shared/lib/layout";
import type { ManualChecks } from "../../../widgets/live-session";
import { Link } from "../../../shared/lib/router";
import type { FlagResolution, ManageTab, PlacementChoice, PlaceResult } from "../../../features/gate-management";

const TABS: { key: ManageTab; id: string; label: string }[] = [
  { key: "devices", id: "tab-dev", label: "기기" },
  { key: "flags", id: "tab-flag", label: "이상 표시" },
  { key: "booth", id: "tab-booth", label: "부스" },
  { key: "mine", id: "tab-mine", label: "내 예외 통과" },
];

export const isManageTab = (v: string | null): v is ManageTab => TABS.some((x) => x.key === v);

export function manageMain(layout: ScannerLayout): { mainClassName: string; mainStyle: CSSProperties } {
  const mainStyle = layout === "t" ? { padding: "20px 24px 24px", gap: 16 } : layout === "l" ? { padding: "12px 20px 16px", gap: 12 } : { padding: "12px 16px 16px", gap: 10 };
  return { mainClassName: "col", mainStyle };
}

/** 제목·탭 줄·탭 내용. 탭은 이 화면 안에서 바로 바꾼다(방향키로 옮긴다) */
export function ManageFrame({
  layout,
  tabs,
  active,
  onTab,
  openFlags,
  children,
}: {
  layout: ScannerLayout;
  tabs: readonly ManageTab[];
  active: ManageTab;
  onTab(tab: ManageTab): void;
  /** 처리 전 이상 표시 수. 0이면 배지가 없다 */
  openFlags: number;
  children: ReactNode;
}) {
  const buttons = useRef<Partial<Record<ManageTab, HTMLButtonElement | null>>>({});
  const t = layout === "t";
  const l = layout === "l";
  const shown = TABS.filter((x) => tabs.includes(x.key));

  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = shown.findIndex((x) => x.key === active);
    const last = shown.length - 1;
    const target: Record<string, number> = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last };
    const next = shown[target[event.key] ?? -1];
    if (!next) return;
    event.preventDefault();
    onTab(next.key);
    buttons.current[next.key]?.focus();
  };

  const tabList = (
    // 폭 320에서 마지막 탭이 잘리지 않게 탭 줄만 가로로 넘긴다(키트 20b .tabs-scroll)
    <div className="tabs tabs-scroll" role="tablist" aria-label="현장 관리 메뉴">
      {shown.map((x) => {
        const selected = x.key === active;
        return (
          <button
            key={x.key}
            ref={(el) => {
              buttons.current[x.key] = el;
            }}
            className={selected ? "tab is-active" : "tab"}
            role="tab"
            type="button"
            id={x.id}
            aria-selected={selected}
            aria-controls="mg-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onTab(x.key)}
            onKeyDown={onKey}
            style={layout === "p" ? { padding: "0 8px" } : undefined}
          >
            {x.label}
            {x.key === "flags" && openFlags > 0 ? <span className="badge badge-warning">{openFlags}</span> : null}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      {l ? (
        <div className="row between wrap" style={{ alignItems: "flex-end" }}>
          <h1 className="t-xl">현장 관리</h1>
          {tabList}
        </div>
      ) : (
        <>
          <h1 className={t ? "t-2xl" : "t-xl"}>현장 관리</h1>
          {tabList}
        </>
      )}
      <div
        className="col"
        role="tabpanel"
        id="mg-panel"
        aria-labelledby={TABS.find((x) => x.key === active)?.id}
        style={{ gap: t ? 16 : 8, ...(layout === "p" ? { paddingTop: 2 } : null), ...(l ? { flex: 1 } : null) }}
      >
        {children}
      </div>
    </>
  );
}

// ---- 기기 ----

export interface DeviceItem {
  id: string;
  name: string;
  self: boolean;
  ready: boolean;
  synced: string;
  queue: string;
  /** 없으면 배치 없음 */
  placement?: string;
}

/** 이 회차 기기 표와 카드 둘(배치 바꾸기·준비 점검). faded면 마지막으로 받은 목록이다 */
export function DevicesPanel({ layout, devices, note, faded, placementCard, checkCard, children }: { layout: ScannerLayout; devices: readonly DeviceItem[]; note: string; faded: boolean; placementCard: ReactNode; checkCard: ReactNode; children?: ReactNode }) {
  const wide = layout !== "p";
  return (
    <>
      <div className="row between" style={{ gap: 8 }}>
        <h2 className="t-lg">이 회차 기기</h2>
        <span className="t-sm fw-b">{note}</span>
      </div>
      <div className="table-wrap table-scroll" style={{ opacity: faded ? 0.55 : 1 }}>
        <table className={wide ? "table" : "table dense"}>
          <caption className="sr-only">이 회차 이 파트너 기기의 준비 상태, 마지막 동기화, 업로드 대기, 배치</caption>
          <thead>
            <tr>
              <th scope="col">기기</th>
              {wide ? (
                <>
                  <th scope="col">준비 상태</th>
                  <th scope="col">마지막 동기화</th>
                </>
              ) : (
                <th scope="col">준비 · 동기화</th>
              )}
              <th scope="col" className="r">
                {wide ? "업로드 대기" : "대기"}
              </th>
              <th scope="col">배치</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => {
              const ready = d.ready ? <span className="badge badge-success">준비</span> : <span className="badge">준비 전</span>;
              return (
                <tr key={d.id}>
                  <td className="fw-b">
                    {d.name}
                    {d.self ? <> {wide ? <span className="badge">이 기기</span> : <span className="t-xs">이 기기</span>}</> : null}
                  </td>
                  {wide ? (
                    <>
                      <td>{ready}</td>
                      <td>{d.synced}</td>
                    </>
                  ) : (
                    <td>
                      {ready} {d.synced}
                    </td>
                  )}
                  <td className="r">{d.queue}</td>
                  <td>{d.placement ?? <span className="badge badge-warning">배치 없음</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {children}
      {wide ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 16, alignItems: "start" }}>
          {placementCard}
          {checkCard}
        </div>
      ) : (
        <>
          {placementCard}
          {checkCard}
        </>
      )}
    </>
  );
}

const PLACE_FAILURE: Record<Exclude<PlaceResult, "ok">, string> = {
  conflict: "다른 책임자가 먼저 바꿨습니다. 새 목록에서 다시 고르세요",
  "out-not-allowed": "재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다",
  offline: "연결이 끊겨 배치를 바꾸지 못했습니다",
  error: "배치를 바꾸지 못했습니다",
};
const MODE_LABEL: Record<PlacementChoice["mode"], string> = { IN: "입장", OUT: "퇴장" };

interface PlacementDraft {
  deviceId: string;
  gateZone: string;
  mode: PlacementChoice["mode"];
}
const EMPTY_DRAFT: PlacementDraft = { deviceId: "", gateZone: "", mode: "IN" };

export function PlacementCard({
  layout,
  devices,
  zones,
  outAllowed,
  offline,
  initial = EMPTY_DRAFT,
  onPlace,
}: {
  layout: ScannerLayout;
  devices: readonly { id: string; name: string }[];
  zones: readonly string[];
  /** 재입장 허용 회차인가. 아니면 퇴장을 고를 수 없다 */
  outAllowed: boolean;
  offline: boolean;
  initial?: PlacementDraft;
  onPlace(deviceId: string, placement: PlacementChoice): Promise<PlaceResult>;
}) {
  const wide = layout !== "p";
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Exclude<PlaceResult, "ok">>();
  const choose = (patch: Partial<PlacementDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const device = devices.find((d) => d.id === draft.deviceId);
  const complete = device !== undefined && draft.gateZone !== "";
  const disabled = offline || busy || !complete;
  const submit = async () => {
    if (disabled) return;
    setBusy(true);
    setFailure(undefined);
    const result = await onPlace(draft.deviceId, { gateZone: draft.gateZone, mode: draft.mode });
    setBusy(false);
    if (result !== "ok") setFailure(result);
    // 바뀐 목록을 보고 다시 고르게 한다
    if (result === "ok" || result === "conflict") setDraft(EMPTY_DRAFT);
  };

  return (
    <section className="card col" style={wide ? { padding: 20, gap: 12 } : { padding: "12px 14px", gap: 8 }} aria-labelledby="h-pl">
      <h3 className={wide ? "t-lg" : "t-md fw-b"} id="h-pl">
        배치 바꾸기
      </h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 6 }}>
        <SelectField id="pl-dev" label="기기" value={draft.deviceId} onChange={(deviceId) => choose({ deviceId })} options={devices.map((d) => ({ value: d.id, label: d.name }))} />
        <SelectField id="pl-zone" label="구역" value={draft.gateZone} onChange={(gateZone) => choose({ gateZone })} options={zones.map((z) => ({ value: z, label: z }))} />
        <SelectField
          id="pl-mode"
          label="모드"
          value={draft.mode}
          onChange={(mode) => choose({ mode: mode === "OUT" ? "OUT" : "IN" })}
          options={[
            { value: "IN", label: MODE_LABEL.IN },
            { value: "OUT", label: MODE_LABEL.OUT, disabled: !outAllowed },
          ]}
          describedBy={outAllowed ? undefined : "pl-mode-h"}
        />
      </div>
      {outAllowed ? null : (
        <p className="hint fw-b" id="pl-mode-h" style={{ color: "var(--text)" }}>
          재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다
        </p>
      )}
      {failure ? (
        <p className="t-sm fw-b" role="alert" style={{ color: "var(--danger)" }}>
          {PLACE_FAILURE[failure]}
        </p>
      ) : null}
      <button
        className="btn btn-primary btn-lg btn-block"
        type="button"
        aria-disabled={disabled ? "true" : undefined}
        aria-describedby={offline ? "off-why" : undefined}
        // 기기·구역 이름이 길면 두 줄이 되고 버튼이 그만큼 높아진다
        style={{ whiteSpace: "normal", height: "auto", minHeight: 48, padding: "8px 12px" }}
        onClick={() => void submit()}
      >
        {complete ? `${device.name} 기기를 ${draft.gateZone} · ${MODE_LABEL[draft.mode]}으로 배치합니다` : "기기와 구역을 골라 배치합니다"}
      </button>
      {offline ? null : <p className="t-sm">배치는 연결된 상태에서만 바꿀 수 있습니다.</p>}
    </section>
  );
}

function SelectField({ id, label, value, onChange, options, describedBy }: { id: string; label: string; value: string; onChange(value: string): void; options: { value: string; label: string; disabled?: boolean }[]; describedBy?: string }) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="input-group" style={{ padding: "0 8px" }}>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={describedBy}>
          {value === "" ? (
            <option value="" disabled>
              고르기
            </option>
          ) : null}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
      </div>
    </div>
  );
}

export function ReadinessCard({ layout, allReady, checks, onChange }: { layout: ScannerLayout; /** 배치된 기기가 모두 준비됐는가(서버 값) */ allReady: boolean; checks: ManualChecks; onChange(checks: ManualChecks): void }) {
  const wide = layout !== "p";
  const row: CSSProperties = { minHeight: 44, alignItems: "center" };
  return (
    <section className="card col" style={wide ? { padding: 20, gap: 4 } : { padding: "12px 14px", gap: 2 }} aria-labelledby="h-ck">
      <h3 className={wide ? "t-lg" : "t-md fw-b"} id="h-ck" style={wide ? { marginBottom: 6 } : undefined}>
        준비 점검(입장 30분 전)
      </h3>
      <label className="check-row" style={row}>
        <input className="cb" type="checkbox" checked={allReady} aria-readonly="true" aria-describedby="ck-all-h" onChange={() => undefined} />
        <span>
          모든 기기 준비
          <span className="t-xs" id="ck-all-h" aria-hidden="true" style={{ display: "block" }}>
            배치된 기기의 준비 보고로 저절로 켜집니다
          </span>
        </span>
      </label>
      <label className="check-row" style={row}>
        <input className="cb" type="checkbox" checked={checks.spareDevice} onChange={(e) => onChange({ ...checks, spareDevice: e.target.checked })} />
        예비 기기
      </label>
      <label className="check-row" style={row}>
        <input className="cb" type="checkbox" checked={checks.boothLine} onChange={(e) => onChange({ ...checks, boothLine: e.target.checked })} />
        부스 회선
      </label>
    </section>
  );
}

// ---- 이상 표시 ----

const GUIDE = "좌석에서 확인 스캔을 하고 월렛 화면의 닉네임을 본 뒤 결과를 기록합니다. 퇴장 조치는 파트너의 현장 규정을 따릅니다.";

export interface FlagItem {
  id: string;
  seat: string;
  kind: string;
  at: string;
  /** 알고도 통과·몰랐음 */
  awareness?: string;
  /** 처리한 결과. 처리 전이면 없다 */
  done?: string;
  doneAt?: string;
}

export function FlagsPanel({
  layout,
  flags,
  zone,
  scanHref,
  onVerifyScan,
  onResolve,
}: {
  layout: ScannerLayout;
  flags: readonly FlagItem[];
  /** 이 기기의 배치 구역 이름 */
  zone?: string;
  scanHref: string;
  onVerifyScan(): void;
  onResolve(flagId: string, status: FlagResolution): Promise<void>;
}) {
  const t = layout === "t";
  // 가로 배치에서 보고 있는 표시. 목록이 새로 와도 남아 있으면 그대로 둔다(누르려던 결과가 다른 좌석에 기록되지 않게)
  const [selected, setSelected] = useState<string>();
  const shown = flags.find((f) => f.id === selected) ?? flags.find((f) => !f.done) ?? flags[0];
  if (shown && shown.id !== selected) setSelected(shown.id);
  if (!shown) return <EmptyFlags layout={layout} scanHref={scanHref} />;

  const open = flags.filter((f) => !f.done);
  const summary = [zone, `처리 전 ${open.length}건`, `처리함 ${flags.length - open.length}건`].filter(Boolean).join(" · ");
  const actions = (f: FlagItem, grid: boolean) => (f.done ? null : <FlagActions key={f.id} seat={f.seat} grid={grid} onVerifyScan={onVerifyScan} onResolve={(status) => onResolve(f.id, status)} />);
  const openBorder: CSSProperties = { border: "2px solid var(--warning)" };

  if (layout === "l") {
    const sel = shown;
    return (
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 16, flex: 1 }}>
        <section className="col" style={{ gap: 8 }} aria-labelledby="h-list">
          <h2 className="t-md fw-b" id="h-list">
            {summary}
          </h2>
          <ul className="col" style={{ gap: 8 }}>
            {flags.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  className="card row"
                  aria-current={f.id === sel.id ? "true" : undefined}
                  onClick={() => setSelected(f.id)}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    gap: 10,
                    padding: "10px 14px",
                    minHeight: 64,
                    color: "inherit",
                    cursor: "pointer",
                    ...(f.id === sel.id ? { border: "2px solid var(--border-primary)" } : null),
                  }}
                >
                  <span className="col grow" style={{ gap: 2 }}>
                    <span className="t-md fw-b">{f.seat}</span>
                    <span className="t-sm">
                      {f.kind} · {f.at}
                      {f.doneAt ? ` · ${f.doneAt} 처리함` : ""}
                    </span>
                  </span>
                  <FlagBadge done={f.done} />
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="card col" style={{ padding: "14px 16px", gap: 8, ...(sel.done ? null : openBorder) }} aria-labelledby="h-sel">
          <div className="row between">
            <h2 className="t-xl" id="h-sel">
              {sel.seat}
            </h2>
            <FlagBadge done={sel.done} />
          </div>
          <FlagMeta flag={sel} />
          {actions(sel, false)}
          <p className="t-sm">{GUIDE}</p>
        </section>
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: t ? 16 : 8 }}>
      <p className={t ? "t-md fw-b" : "t-sm fw-b"}>{summary}</p>
      <ul className={t ? undefined : "col"} style={t ? { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 16 } : { gap: 10 }}>
        {flags.map((f) => (
          <li key={f.id} className="card col" style={{ padding: t ? 16 : "12px 14px", gap: f.done ? (t ? 8 : 6) : t ? 10 : 8, ...(f.done ? null : openBorder) }}>
            <div className="row between" style={t ? { gap: 8 } : undefined}>
              <span className="t-lg">{f.seat}</span>
              <FlagBadge done={f.done} />
            </div>
            <FlagMeta flag={f} />
            {actions(f, t)}
          </li>
        ))}
      </ul>
      <p className={t ? "t-md" : "t-sm"}>{GUIDE}</p>
    </div>
  );
}

const RESOLUTIONS: { status: FlagResolution; label: string }[] = [
  { status: "OK", label: "정상 확인" },
  { status: "SUSPECT", label: "부정 의심" },
  { status: "UNDETERMINED", label: "판단 불가" },
];

/** 처리 전 표시 하나의 버튼. 버튼 이름마다 대상 좌석이 든다 */
function FlagActions({ seat, grid, onVerifyScan, onResolve }: { seat: string; grid: boolean; onVerifyScan(): void; onResolve(status: FlagResolution): Promise<void> }) {
  const [status, setStatus] = useState<"idle" | "busy" | "failed">("idle");
  const resolve = async (resolution: FlagResolution) => {
    setStatus("busy");
    try {
      await onResolve(resolution);
      setStatus("idle");
    } catch {
      setStatus("failed");
    }
  };
  return (
    <>
      {/* [확인 스캔하기]도 현장 주요 버튼이라 56px(btn-field)이다(d5 §3.4) */}
      <button className="btn btn-outline btn-field btn-block" type="button" aria-label={`${seat} 확인 스캔하기`} onClick={onVerifyScan}>
        <i className="ic ic-scan" aria-hidden="true" />
        확인 스캔하기
      </button>
      <div
        className={grid ? undefined : "row"}
        style={grid ? { display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 6 } : { gap: 6 }}
        role="group"
        aria-label={`${seat} 확인 결과 기록`}
      >
        {RESOLUTIONS.map((r) => (
          <button
            key={r.status}
            className={grid ? "btn btn-secondary btn-lg" : "btn btn-secondary btn-lg grow"}
            type="button"
            style={{ padding: "0 6px", whiteSpace: "normal" }}
            aria-label={`${seat} ${r.label}`}
            disabled={status === "busy"}
            onClick={() => void resolve(r.status)}
          >
            {r.label}
          </button>
        ))}
      </div>
      {status === "failed" ? (
        <p className="t-sm fw-b" role="alert" style={{ color: "var(--danger)" }}>
          결과를 기록하지 못했습니다. 다시 눌러 주세요
        </p>
      ) : null}
    </>
  );
}

function FlagBadge({ done }: { done?: string }) {
  return done ? (
    <span className="badge badge-success">
      <i className="ic ic-check" aria-hidden="true" />
      {done}
    </span>
  ) : (
    <span className="badge badge-warning">처리 전</span>
  );
}

function FlagMeta({ flag }: { flag: FlagItem }) {
  return (
    <p className="row wrap t-md" style={{ gap: "4px 12px" }}>
      <span className="fw-b">{flag.kind}</span>
      <span className="row" style={{ gap: 4 }}>
        <i className="ic ic-clock ic-16" aria-hidden="true" />
        {flag.at}
      </span>
      {flag.awareness ? <span>{flag.awareness}</span> : null}
      {flag.doneAt ? <span>{flag.doneAt} 처리함</span> : null}
    </p>
  );
}

function EmptyFlags({ layout, scanHref }: { layout: ScannerLayout; scanHref: string }) {
  const t = layout === "t";
  return (
    <section className="card state" style={t ? { padding: "56px 40px", gap: 16 } : { padding: "40px 20px" }} aria-labelledby="h-em">
      <span className="state-icon is-success">
        <i className="ic ic-check-circle" aria-hidden="true" />
      </span>
      <h2 className={t ? "t-2xl" : "t-xl"} id="h-em">
        이상 표시가 없습니다
      </h2>
      <p className={t ? "t-lg fw-m" : "t-md"}>서버가 이 구역에 이상 표시를 만들면 이 목록에 보입니다.</p>
      <Link className={t ? "btn btn-outline btn-lg" : "btn btn-outline btn-lg btn-block"} href={scanHref} style={t ? { minWidth: 320, maxWidth: "100%" } : undefined}>
        스캔 화면으로 돌아가기
      </Link>
    </section>
  );
}

// ---- 부스 ----

export interface BoothRecord {
  key: string;
  tone: "ok" | "warn";
  badge: string;
  text: string;
  at: string;
}

export function BoothPanel({ layout, camera, form, result, recent }: { layout: ScannerLayout; camera: ReactNode; /** 손으로 넣는 칸 */ form?: ReactNode; result?: ReactNode; recent: readonly BoothRecord[] }) {
  const wide = layout !== "p";
  const headingId = useId();
  const intro = (
    <>
      <p className="t-sm">관객 휴대폰 화면의 부스 코드 QR을 찍으면 그 티켓의 새 키 등록을 10분 동안 허용합니다.</p>
      <p className="t-sm">관객이 휴대폰 본인확인을 할 수 없으면 부스 재발급을 할 수 없습니다. 스캔 화면의 예외 통과를 쓰세요.</p>
    </>
  );
  const recentList =
    recent.length === 0 ? (
      <p className="t-sm">이 기기에서 처리한 부스 허용이 아직 없습니다.</p>
    ) : (
      <ul className="col">
        {recent.map((r) => (
          <li key={r.key} className="li" style={{ alignItems: "flex-start", minHeight: 48, padding: wide ? "10px 0" : "8px 0", ...(wide ? { borderBottom: 0 } : null) }}>
            <span className={`badge ${r.tone === "ok" ? "badge-success" : "badge-warning"}`}>{r.badge}</span>
            <span className="col grow" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{r.text}</span>
              <span className="t-xs">{r.at}</span>
            </span>
          </li>
        ))}
      </ul>
    );
  if (!wide) {
    return (
      <>
        <h2 className="t-lg">부스 코드 찍기</h2>
        {intro}
        {camera}
        {result}
        {form}
        <h3 className="t-md fw-b">최근 부스 처리</h3>
        {recentList}
      </>
    );
  }
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 16, alignItems: "start" }}>
      <section className="card col" style={{ padding: 20, gap: 12 }} aria-labelledby={`${headingId}-scan`}>
        <h2 className="t-lg" id={`${headingId}-scan`}>
          부스 코드 찍기
        </h2>
        {intro}
        {camera}
      </section>
      <section className="col" style={{ gap: 16 }} aria-labelledby={`${headingId}-result`}>
        <h2 className="sr-only" id={`${headingId}-result`}>
          부스 처리 결과
        </h2>
        {result}
        {form ? (
          <div className="card col" style={{ padding: 20, gap: 12 }}>
            {form}
          </div>
        ) : null}
        <div className="card col" style={{ padding: 20, gap: 4 }}>
          <h3 className="t-md fw-b">최근 부스 처리</h3>
          {recentList}
        </div>
      </section>
    </div>
  );
}

export function BoothResult({ ok, title, children }: { ok: boolean; title: string; children?: ReactNode }) {
  return (
    <div className={ok ? "banner banner-success" : "banner banner-warning"} role="status">
      <i className={ok ? "ic ic-check-circle" : "ic ic-warning"} aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">{title}</span>
        {children}
      </div>
    </div>
  );
}

// ---- 내 예외 통과 ----

export interface MineItem {
  id: string;
  at: string;
  seat: string;
  reason: string;
  review: string;
}

const reviewClass = (review: string): string => (review === "정상" ? "badge badge-success" : review === "부적정" ? "badge badge-danger" : "badge");

export function MinePanel({ layout, items }: { layout: ScannerLayout; items: readonly MineItem[] }) {
  return (
    <section className="col" style={{ gap: layout === "t" ? 12 : 8 }} aria-labelledby="h-mine">
      <div className="row between" style={{ gap: 8 }}>
        <h2 className="t-lg" id="h-mine">
          내가 한 예외 통과
        </h2>
        <span className="t-sm fw-b">오늘 {items.length}건</span>
      </div>
      {items.length === 0 ? (
        <p className="t-sm">내가 한 예외 통과가 없습니다.</p>
      ) : (
        <div className="table-wrap table-scroll">
          <table className={layout === "p" ? "table dense" : "table"}>
            <caption className="sr-only">내가 한 예외 통과: 시각, 좌석, 사유, 사후 검토</caption>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">좌석</th>
                <th scope="col">사유</th>
                <th scope="col">사후 검토</th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id}>
                  <td className="num">{o.at}</td>
                  <td className="fw-b">{o.seat}</td>
                  <td>{o.reason}</td>
                  <td>
                    <span className={reviewClass(o.review)}>{o.review}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="t-sm">모든 예외 통과는 사후 검토(CS 처리함)에 오르고, 검토 결과는 이 표에 검토 대기·정상·부적정으로 보입니다. 메모에는 개인정보를 적지 않습니다.</p>
    </section>
  );
}
