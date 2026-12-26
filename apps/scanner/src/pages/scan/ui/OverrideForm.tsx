// SCR-034 예외 통과 입력(현장 책임자만). 정본: docs/design/d5 §8.3 '예외 통과(책임자, 모달)', offline-gate §9.1, 보드 SCR-034 '카메라 고장(책임자)'.
// - 좌석 표시로 이 기기 목록에서 티켓을 찾고, 사유(CMP-010 Select)와 메모(100자, 개인정보 금지)를 적어 기록한다. 연결이 없어도 된다.
// - 모든 예외 통과는 사후 검토(CS 처리함)에 오른다. 관람객 이름·연락처는 보이지 않는다.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ScannerLayout } from "../../../shared/lib/layout";
import { zoneLabelOf } from "../../../widgets/live-session";
import { OVERRIDE_NOTE_MAX, OVERRIDE_REASONS, OVERRIDE_SEARCH_LIMIT, type OverrideInput, type OverrideTicket } from "../../../features/ticket-scan";

/** 티켓을 찾고 기록하는 곳. 실제 연결은 live-runtime이, 미리보기는 고정 값이 준다 */
export interface OverrideSource {
  find(query: string): readonly OverrideTicket[];
  /** 기록했으면 참 */
  record(input: OverrideInput): Promise<boolean>;
  /** 미리보기가 채워 두는 처음 값 */
  initial?: { query: string; ticketId: string; reason: string };
}

function ticketNote(ticket: OverrideTicket): string {
  if (ticket.blocked) return "취소된 티켓이라 통과시킬 수 없습니다";
  return ticket.entered ? "이미 입장한 티켓입니다" : "사용 가능";
}

/** 예외 통과 입력과 [예외 통과 기록]. 기록하면 onDone을 부른다 */
function OverrideFields({ prefix, layout, inDialog = false, source, onDone }: { prefix: string; layout: ScannerLayout; inDialog?: boolean; source: OverrideSource; onDone?: () => void }) {
  const [query, setQuery] = useState(source.initial?.query ?? "");
  const [ticketId, setTicketId] = useState(source.initial?.ticketId);
  const [reason, setReason] = useState(source.initial?.reason ?? "");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"idle" | "busy" | "failed">("idle");
  const grid = layout === "t" && !inDialog;

  const found = source.find(query);
  // 검색에서 사라진 티켓은 고르지 않은 것으로 본다. 보이지 않는 티켓이 기록되면 안 된다
  const chosen = found.find((x) => x.ticketId === ticketId && !x.blocked);
  const complete = chosen !== undefined && reason !== "";

  const search = (value: string) => {
    setQuery(value);
    setTicketId(undefined);
  };
  const submit = async () => {
    if (!chosen || !complete || status === "busy") return;
    setStatus("busy");
    const recorded = await source.record({ ticketId: chosen.ticketId, reason, ...(note.trim() ? { note: note.trim() } : {}) }).catch(() => false);
    setStatus(recorded ? "idle" : "failed");
    if (!recorded) return;
    // 카메라 고장 화면은 입력이 그대로 남으므로 다음 관객을 위해 비운다
    search("");
    setReason("");
    setNote("");
    onDone?.();
  };

  const seatField = (
    <div className="field">
      <label className="label" htmlFor={`${prefix}-seat`}>
        좌석 표시 검색
      </label>
      <div className="input-group">
        <i className="ic ic-search" aria-hidden="true" />
        <input id={`${prefix}-seat`} type="search" value={query} onChange={(e) => search(e.target.value)} autoComplete="off" aria-describedby={`${prefix}-seat-h`} />
      </div>
      <span className="hint" id={`${prefix}-seat-h`}>
        관객 월렛·예매 확인의 좌석 표시로 찾습니다
      </span>
    </div>
  );
  const foundList = (
    <fieldset className="col" style={{ gap: 6 }}>
      <legend className={grid ? "label" : "sr-only"} style={grid ? { marginBottom: 6 } : undefined}>
        이 기기 목록에서 찾은 티켓
      </legend>
      {found.map((ticket) => (
        <TicketOption key={ticket.ticketId} name={`${prefix}-t`} ticket={ticket} tall={grid} checked={ticket === chosen} onChoose={() => setTicketId(ticket.ticketId)} />
      ))}
      <p className="t-sm" role="status">
        {query.trim() !== "" && found.length === 0 ? "이 기기 목록에 그 좌석이 없습니다" : null}
        {found.length === OVERRIDE_SEARCH_LIMIT ? `처음 ${OVERRIDE_SEARCH_LIMIT}장만 보입니다. 좌석을 더 자세히 적으세요` : null}
      </p>
    </fieldset>
  );
  const reasonField = (
    <div className="field">
      <label className="label" htmlFor={`${prefix}-why`}>
        사유
      </label>
      <div className="input-group">
        <select id={`${prefix}-why`} value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="" disabled>
            사유를 고르세요
          </option>
          {OVERRIDE_REASONS.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
        <i className="ic ic-chevron-down" aria-hidden="true" />
      </div>
    </div>
  );
  const noteField = (
    <div className="field">
      <label className="label" htmlFor={`${prefix}-memo`}>
        메모 <span className="opt">(선택)</span>
      </label>
      <input
        className="input"
        id={`${prefix}-memo`}
        type="text"
        maxLength={OVERRIDE_NOTE_MAX}
        autoComplete="off"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-describedby={`${prefix}-memo-h`}
      />
      <span className="hint fw-b" id={`${prefix}-memo-h`} style={{ color: "var(--text)" }}>
        이름·연락처 같은 개인정보를 적지 마세요 · {note.length}/{OVERRIDE_NOTE_MAX}자
      </span>
    </div>
  );
  const fields = (
    <>
      {seatField}
      {foundList}
      {reasonField}
      {noteField}
    </>
  );
  return (
    <>
      {grid ? <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "16px 20px", alignItems: "start" }}>{fields}</div> : fields}
      <button className="btn btn-primary btn-xl btn-block" type="button" aria-describedby={`${prefix}-note`} disabled={!complete || status === "busy"} onClick={() => void submit()}>
        예외 통과 기록
      </button>
      {status === "failed" ? (
        <p className="t-sm fw-b" role="alert" style={{ color: "var(--danger)" }}>
          기록하지 못했습니다. 들여보내기 전에 다시 눌러 주세요
        </p>
      ) : null}
      <p className="t-sm" id={`${prefix}-note`}>
        모든 예외 통과는 사후 검토(CS 처리함)에 오릅니다.
      </p>
    </>
  );
}

function TicketOption({ name, ticket, tall, checked, onChoose }: { name: string; ticket: OverrideTicket; tall: boolean; checked: boolean; onChoose(): void }) {
  const warn = ticket.blocked || ticket.entered;
  const box: CSSProperties = {
    alignItems: "center",
    minHeight: tall ? 56 : 52,
    padding: "6px 12px",
    border: `2px solid ${checked ? "var(--border-primary)" : "var(--border)"}`,
    borderRadius: 8,
  };
  return (
    <label className="check-row" style={box}>
      <input className="rd" type="radio" name={name} checked={checked} disabled={ticket.blocked} onChange={onChoose} />
      <span className="col">
        <span className="fw-b">{ticket.seatLabel}</span>
        <span className={warn ? "t-sm fw-b" : "t-sm"}>
          {zoneLabelOf(ticket.gateZone)} · {ticketNote(ticket)}
        </span>
      </span>
    </label>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 예외 통과 대화상자. 초점을 안에 가두고 Esc로 닫으며, 닫으면 연 버튼으로 초점을 돌린다(d2 CMP-019) */
export function OverrideDialog({ layout, source, onClose }: { layout: ScannerLayout; source: OverrideSource; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current;
    dialog?.querySelector<HTMLElement>("input, select")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, []);

  return (
    <div
      className="scrim"
      style={{ position: "fixed" }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeRef.current();
      }}
    >
      <div
        ref={ref}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ovd-title"
        style={{ maxWidth: layout === "t" ? 560 : 420, maxHeight: "calc(100dvh - 32px)", overflowY: "auto", gap: 12 }}
      >
        <div className="row between">
          <h2 className="dialog-title" id="ovd-title">
            예외 통과
          </h2>
          <button className="icon-btn" type="button" aria-label="닫기" onClick={() => closeRef.current()}>
            <i className="ic ic-close" aria-hidden="true" />
          </button>
        </div>
        <OverrideFields prefix="ovd" layout={layout} inDialog source={source} onDone={() => closeRef.current()} />
      </div>
    </div>
  );
}

/** 카메라 고장(책임자): 뷰파인더 자리에 바로 보이는 예외 통과 입력 */
export function OverrideInline({ layout, source, onRetryCamera }: { layout: ScannerLayout; source: OverrideSource; onRetryCamera?: () => void }) {
  const t = layout === "t";
  const alertLine = (
    <p className={t ? "row t-lg" : "row t-md fw-b"} role="alert" style={{ gap: 8, alignItems: "flex-start", color: "var(--danger)" }}>
      <i className={t ? "ic ic-alert ic-24" : "ic ic-alert"} aria-hidden="true" />
      카메라를 쓸 수 없습니다. 좌석 표시로 티켓을 찾아 예외 통과로 기록하세요.
    </p>
  );
  const retry = onRetryCamera ? (
    <button className="btn btn-outline btn-lg btn-block" type="button" onClick={onRetryCamera}>
      <i className="ic ic-refresh" aria-hidden="true" />
      카메라 다시 켜기
    </button>
  ) : null;
  if (t) {
    return (
      <section className="col" style={{ padding: 24, gap: 16 }} aria-labelledby="h-ov">
        {alertLine}
        <div className="card col" style={{ padding: 24, gap: 16 }}>
          <h2 className="t-xl" id="h-ov">
            예외 통과
          </h2>
          <OverrideFields prefix="ov" layout={layout} source={source} />
        </div>
        {retry}
      </section>
    );
  }
  return (
    <section className="col" style={{ padding: "12px 16px 14px", gap: 8 }} aria-labelledby="h-ov">
      {alertLine}
      <h2 className="t-lg" id="h-ov">
        예외 통과
      </h2>
      <OverrideFields prefix="ov" layout={layout} source={source} />
      {retry}
    </section>
  );
}
