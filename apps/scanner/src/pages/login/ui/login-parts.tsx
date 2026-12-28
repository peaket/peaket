// SCR-036 현장 스태프 로그인·기기 등록의 조각(d5 §8.1, 보드 SCR-036-p·t·l, 흐름 보드 FLOW-staff-login).
// 실제 연결(LoginScreen·EnrollScreen)과 퍼블리싱(preview/LoginPreview)이 같은 조각을 쓴다.
// 셸은 '스캐너(상태 띠만)'라 아래 바가 없다. 아이디·비밀번호 없이 내 휴대폰으로 QR을 찍어 승인한다(RFC 8628).
import { DeviceApprovalPanel } from "@peaket/ds/DeviceApprovalPanel";
import { ScannerShell } from "@peaket/ds/ScannerShell";
import type { CSSProperties, ReactNode } from "react";
import type { ScannerLayout } from "../../../shared/lib/layout";
import { Link } from "../../../shared/lib/router";
import { stripStyle } from "../../../widgets/live-session";

/** 남은 초를 '4:12'처럼 */
export const minuteSecond = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

export function LoginFrame({ layout, strip, children }: { layout: ScannerLayout; strip: ReactNode; children: ReactNode }) {
  const t = layout === "t";
  const l = layout === "l";
  const mainStyle: CSSProperties = t
    ? { padding: "32px 40px 40px", justifyContent: "center" }
    : l
      ? { display: "grid", gridTemplateColumns: "300px minmax(0,1fr)", gap: "12px 24px", padding: "14px 20px 20px", alignContent: "start", alignItems: "start" }
      : { padding: "16px 16px 24px", gap: 14 };
  const body = (
    <>
      <h1 className={t ? "t-2xl" : l ? "t-lg" : "t-xl"} style={t ? { textAlign: "center" } : l ? { gridColumn: "1 / -1" } : undefined}>
        현장 스태프 로그인
      </h1>
      {children}
    </>
  );
  return (
    <ScannerShell strip={strip} stripLabel="스캐너 기기 정보" stripStyle={stripStyle(layout)} mainClassName={l ? undefined : "col"} mainStyle={mainStyle}>
      {t ? (
        <div className="col" style={{ width: "100%", maxWidth: 600, margin: "0 auto", gap: 24 }}>
          {body}
        </div>
      ) : (
        body
      )}
    </ScannerShell>
  );
}

/** 제목 아래 알림 한 줄. 가로 배치에서는 두 칸을 다 쓴다 */
export function LoginNotice({ layout, tone, icon, title, children }: { layout: ScannerLayout; tone: "info" | "warning"; icon: string; title: string; children?: ReactNode }) {
  const style: CSSProperties = { ...(layout === "t" ? { fontSize: 16, lineHeight: "22px" } : null), ...(layout === "l" ? { gridColumn: "1 / -1" } : null) };
  return (
    <div className={`banner banner-${tone}`} role={tone === "info" ? "status" : "alert"} style={style}>
      <i className={`ic ic-${icon}`} aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">{title}</span>
        {children}
      </div>
    </div>
  );
}

export function RenewedNotice({ layout }: { layout: ScannerLayout }) {
  return <LoginNotice layout={layout} tone="info" icon="refresh" title="확인 코드가 바뀌었습니다. 휴대폰에서 QR을 다시 찍어 주세요" />;
}

export function RejectedNotice({ layout }: { layout: ScannerLayout }) {
  return <LoginNotice layout={layout} tone="warning" icon="ban" title="휴대폰에서 승인을 거부했습니다. 새 코드를 띄웠습니다" />;
}

/** 상태 띠의 기기 배지 */
export function DeviceBadge({ state }: { state: "enrolled" | "revoked" | "unregistered" }) {
  if (state === "enrolled") {
    return (
      <span className="badge badge-success">
        <i className="ic ic-shield" aria-hidden="true" />
        기기 키 등록됨
      </span>
    );
  }
  return state === "revoked" ? (
    <span className="badge badge-danger">
      <i className="ic ic-ban" aria-hidden="true" />
      폐기된 기기
    </span>
  ) : (
    <span className="badge badge-warning">
      <i className="ic ic-alert" aria-hidden="true" />
      등록되지 않은 기기
    </span>
  );
}

function Steps({ layout }: { layout: ScannerLayout }) {
  const t = layout === "t";
  const items = [
    layout === "l" ? "내 휴대폰 카메라로 왼쪽 QR을 찍습니다" : "내 휴대폰 카메라로 아래 QR을 찍습니다",
    "휴대폰에 나온 확인 코드가 이 화면의 코드와 같은지 봅니다",
    "휴대폰에서 [로그인 승인]을 누르면 이 화면이 바로 넘어갑니다",
  ];
  return (
    <ol className="card-flat col" style={{ gap: layout === "l" ? 10 : 12, padding: t ? "16px 20px" : layout === "l" ? "12px 14px" : "14px 16px" }}>
      {items.map((text, i) => (
        <li key={text} className="row" style={{ gap: t ? 12 : 10, alignItems: t ? "center" : "flex-start" }}>
          <span
            className="step-num"
            aria-hidden="true"
            style={{
              width: t ? 32 : 28,
              height: t ? 32 : 28,
              fontSize: t ? 15 : 14,
              background: "var(--primary)",
              borderColor: "var(--primary)",
              color: "var(--text-on-primary)",
            }}
          >
            {i + 1}
          </span>
          <span className="t-md fw-m grow" style={t ? undefined : { paddingTop: 3 }}>
            {text}
          </span>
        </li>
      ))}
    </ol>
  );
}

export interface ApprovalCode {
  code: string;
  /** 실제 QR 그림(data URL). 없으면 무늬만 그린다 */
  qrDataUrl?: string;
  qrSeed: number;
  timer: { text: string; label: string };
}

/** 승인 대기. approval이 없으면 확인 코드를 받는 중이다 */
export function WaitingBlock({ layout, approval, deviceName, loginOpens, fallback }: { layout: ScannerLayout; approval?: ApprovalCode; deviceName?: string; /** 로그인이 열리는 시각. 모르면 비운다 */ loginOpens?: string; /** QR 그림을 만들지 못했을 때의 안내 */ fallback?: ReactNode }) {
  const t = layout === "t";
  const l = layout === "l";
  const panel = approval ? (
    <DeviceApprovalPanel
      size={t ? "lg" : "md"}
      qrWidth={t ? 320 : l ? 188 : 196}
      qrSeed={approval.qrSeed}
      qrDataUrl={approval.qrDataUrl}
      qrLabel={`기기 승인 QR, ${deviceName ? `스캐너 ${deviceName}` : "이 스캐너"} 로그인용, 5분마다 바뀝니다`}
      code={approval.code}
      deviceName={deviceName}
      timer={approval.timer}
      timerNote="5분이 지나면 새 코드로 자동으로 바뀝니다"
    />
  ) : (
    <div className="progress progress-lg indet" role="progressbar" aria-label="확인 코드를 받는 중" aria-valuetext="확인 코드를 받는 중">
      <span />
    </div>
  );
  const lead = (
    <p className={t ? "t-lg fw-m" : "t-md"} style={t ? { textAlign: "center" } : undefined}>
      이 스캐너는 여러 사람이 함께 쓰는 기기라 아이디와 비밀번호를 넣지 않습니다. 내 휴대폰으로 승인해 로그인합니다.
    </p>
  );
  const prompt = (
    <p className={t ? "t-xl" : "t-lg"} style={l ? undefined : { textAlign: "center" }}>
      휴대폰으로 QR을 열어 확인 코드가 같은지 보고 승인하세요
    </p>
  );
  const progress = approval ? (
    <div className="progress progress-lg indet" role="progressbar" aria-label="승인 기다리는 중" aria-valuetext="승인 기다리는 중">
      <span />
    </div>
  ) : null;
  const status = (
    <p className={t ? "t-md fw-b" : "t-sm fw-b"} style={l ? undefined : { textAlign: "center" }} role="status">
      {approval ? "승인 기다리는 중 · 휴대폰에서 거부하면 새 코드를 띄웁니다" : "확인 코드를 받는 중"}
    </p>
  );
  const info = (
    <p
      className={t ? "t-md fw-m row" : "t-sm fw-m row"}
      style={{
        gap: t ? 8 : 6,
        alignItems: "flex-start",
        borderTop: "1px solid var(--border)",
        ...(t ? { justifyContent: "center", paddingTop: 16 } : l ? { paddingTop: 10 } : { marginTop: "auto", paddingTop: 12 }),
      }}
    >
      <i className={t ? "ic ic-info" : "ic ic-info ic-16"} aria-hidden="true" style={{ marginTop: t ? 1 : 2 }} />
      <span className={t ? undefined : "grow"}>
        휴대폰이 없으면 현장 책임자에게 대리 승인을 요청하세요 · 로그인은 입장 시작 3시간 전{loginOpens ? `(${loginOpens})` : ""}부터 됩니다
      </span>
    </p>
  );

  if (l) {
    return (
      <>
        <div className="col" style={{ gap: 10 }}>
          {panel}
          {fallback}
        </div>
        <section className="col" style={{ gap: 10 }} aria-label="로그인 안내와 승인 상태">
          {lead}
          <Steps layout={layout} />
          {prompt}
          {progress}
          {status}
          {info}
        </section>
      </>
    );
  }
  return (
    <>
      {lead}
      <Steps layout={layout} />
      {panel}
      {fallback}
      {prompt}
      <div className="col" style={{ gap: 8 }}>
        {progress}
        {status}
      </div>
      {info}
    </>
  );
}

export interface ApprovedStaff {
  /** 닉네임. 서버가 알려 주지 않았으면 없다 */
  name?: string;
  /** 대리 승인이면 승인한 책임자의 계정이고, 권한만 일반 스태프다 */
  proxy: boolean;
  roleLabel: string;
  validFrom: string;
  validUntil: string;
}

/** 승인 완료. staff가 없으면(옛 서버) 로그인했다는 것만 알린다 */
export function ApprovedBlock({ layout, staff, next, onLogout }: { layout: ScannerLayout; staff?: ApprovedStaff; next: { href: string; label: string }; onLogout(): void }) {
  const t = layout === "t";
  const l = layout === "l";
  const proxy = staff?.proxy ?? false;
  const lead = staff?.name ? `${staff.name}(현장 책임자)` : "현장 책임자";
  const headingId = proxy ? "h-px" : "h-ok";
  const outId = proxy ? "out-h2" : "out-h";
  const kvStyle: CSSProperties = t
    ? { fontSize: 18, lineHeight: "26px", gap: "12px 24px" }
    : l
      ? { fontSize: 15, lineHeight: "21px" }
      : { fontSize: 16, lineHeight: "22px" };
  // 가로 배치는 카드가 곧 왼쪽 칸의 구역이다(보드 -l: section.card)
  const CardTag = l ? "section" : "div";
  const card = (
    <CardTag
      className="card col"
      role="alert"
      aria-labelledby={l ? headingId : undefined}
      style={{ gap: t ? 16 : l ? 10 : 14, padding: t ? 28 : l ? 16 : 20, border: "2px solid var(--success)" }}
    >
      <div className="row" style={{ gap: t ? 16 : l ? 10 : 12 }}>
        <span className="state-icon is-success" style={t ? undefined : { width: l ? 44 : 56, height: l ? 44 : 56 }}>
          <i className="ic ic-check-circle" aria-hidden="true" />
        </span>
        <h2 className={t ? "t-2xl" : "t-xl"} id={headingId}>
          로그인했습니다
        </h2>
      </div>
      {staff ? (
        <p className={t ? "t-xl" : l ? "t-md fw-b" : "t-lg"}>
          {proxy
            ? `${lead}의 대리 승인 · 일반 스태프 권한 · ${staff.validUntil}까지`
            : [staff.name, staff.roleLabel, `${staff.validUntil}까지`].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      {staff && proxy ? (
        <dl className="kv" style={kvStyle}>
          <dt>계정</dt>
          <dd>{lead}</dd>
          <dt>권한</dt>
          <dd>일반 스태프(예외 통과·현장 관리 없음)</dd>
          <dt>승인 방식</dt>
          <dd>대리 승인</dd>
          <dt>기록</dt>
          <dd>이 스캐너의 스캔 기록은 {staff.name ?? "승인한 책임자"} 계정으로 남습니다</dd>
        </dl>
      ) : null}
      {staff && !proxy ? (
        <dl className="kv" style={kvStyle}>
          {staff.name ? (
            <>
              <dt>닉네임</dt>
              <dd>{staff.name}</dd>
            </>
          ) : null}
          <dt>역할</dt>
          <dd>
            <span className={t ? "badge badge-solid badge-lg" : "badge badge-solid"}>{staff.roleLabel}</span>
          </dd>
          <dt>승인 방식</dt>
          <dd>본인 휴대폰 승인</dd>
          <dt>권한 유효</dt>
          <dd className="num">
            {staff.validFrom}~{staff.validUntil}
          </dd>
        </dl>
      ) : null}
    </CardTag>
  );
  const proxyNote = proxy ? (
    <p className={t ? "t-lg fw-m" : "t-md"}>
      휴대폰을 쓸 수 없는 스태프를 위해 현장 책임자가 대신 승인했습니다. 이 세션에서는 예외 통과·확인 스캔·현장 관리를 쓸 수 없습니다.
    </p>
  ) : null;
  const actions = (
    <>
      <Link className="btn btn-primary btn-xl btn-block" href={next.href}>
        {next.label}
      </Link>
      <button className="btn btn-outline btn-lg btn-block" type="button" aria-describedby={outId} onClick={onLogout}>
        <i className="ic ic-logout" aria-hidden="true" />
        안전하게 로그아웃
      </button>
      <p className={t ? "t-md" : "t-sm"} id={outId}>
        온라인이면 업로드 대기를 먼저 올린 뒤 세션을 끝냅니다.
      </p>
    </>
  );
  if (l) {
    return (
      <>
        {card}
        <section className="col" style={{ gap: 12 }} aria-label="다음 할 일">
          {proxyNote}
          {actions}
        </section>
      </>
    );
  }
  return (
    <section className="col" style={{ gap: t ? 16 : 14 }} aria-labelledby={headingId}>
      {card}
      {proxyNote}
      {actions}
    </section>
  );
}

export function StateCard({
  layout,
  tone,
  icon,
  title,
  headingId,
  wide = false,
  padding,
  children,
}: {
  layout: ScannerLayout;
  tone: "warning" | "danger";
  icon: string;
  title: string;
  headingId: string;
  wide?: boolean;
  padding?: string;
  children: ReactNode;
}) {
  const t = layout === "t";
  const l = layout === "l";
  return (
    <section
      className="card state"
      role="alert"
      aria-labelledby={headingId}
      style={{
        padding: padding ?? (t ? "48px 40px" : l ? "24px 20px" : "32px 20px"),
        ...(t || l ? { gap: t ? 16 : 12 } : null),
        ...(l && wide ? { gridColumn: "1 / -1" } : null),
      }}
    >
      <span className={`state-icon is-${tone}`}>
        <i className={`ic ic-${icon}`} aria-hidden="true" />
      </span>
      <h2 className={t ? "t-2xl" : "t-xl"} id={headingId}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function RevokedBlock({ layout, deviceName, action }: { layout: ScannerLayout; deviceName?: string; action?: ReactNode }) {
  const t = layout === "t";
  return (
    <StateCard
      layout={layout}
      tone="danger"
      icon="ban"
      title="운영자에게 기기 등록을 요청하세요"
      headingId="h-rev"
      wide
      padding={t ? "56px 40px" : layout === "l" ? "28px 32px" : "36px 20px"}
    >
      <p className={t ? "t-lg fw-m" : "t-md"}>
        등록되지 않았거나 폐기된 기기에서는 로그인할 수 없습니다.{deviceName ? ` 운영자에게 기기 이름 ${deviceName}을 알려 주세요.` : ""}
      </p>
      {action}
    </StateCard>
  );
}

/** 확인 코드 발급 한도 초과. waitSec 뒤에 새 코드를 받을 수 있다(0이면 지금) */
export function LimitedBlock({ layout, waitSec, onRetry }: { layout: ScannerLayout; waitSec: number; onRetry(): void }) {
  const t = layout === "t";
  const l = layout === "l";
  const waiting = waitSec > 0;
  const left = `${Math.floor(waitSec / 60)}분 ${waitSec % 60}초`;
  const retry = (
    <>
      {waiting ? (
        <span className="timer is-warning" role="timer" aria-label={`다시 받을 수 있을 때까지 ${left}`}>
          <i className="ic ic-clock" aria-hidden="true" />
          {minuteSecond(waitSec)}
        </span>
      ) : null}
      <button
        className="btn btn-primary btn-xl btn-block"
        type="button"
        aria-disabled={waiting ? "true" : undefined}
        aria-describedby={waiting ? "lim-why" : undefined}
        onClick={waiting ? undefined : onRetry}
      >
        새 확인 코드 받기
      </button>
      {waiting ? (
        <p className={t ? "t-md fw-b" : "t-sm fw-b"} id="lim-why">
          {left} 뒤에 누를 수 있습니다
        </p>
      ) : null}
    </>
  );
  const note = <p className={t ? "t-lg fw-m" : "t-md"}>확인 코드는 기기당 한 시간에 10번까지 받습니다.</p>;
  if (l) {
    return (
      <>
        <StateCard layout={layout} tone="warning" icon="clock" title="잠시 뒤 다시 시도하세요" headingId="h-lim">
          {note}
        </StateCard>
        <section className="col" style={{ gap: 12, alignItems: "center", paddingTop: 16 }} aria-label="새 확인 코드 받기">
          {retry}
        </section>
      </>
    );
  }
  return (
    <StateCard layout={layout} tone="warning" icon="clock" title="잠시 뒤 다시 시도하세요" headingId="h-lim">
      {note}
      {retry}
    </StateCard>
  );
}

/** 기기 등록 카드. camera는 QR을 읽는 칸, code·onCode·onSubmit은 등록 코드 입력이다 */
export function EnrollBlock({
  layout,
  camera,
  code,
  onCode,
  onSubmit,
  busy = false,
  error,
}: {
  layout: ScannerLayout;
  camera: ReactNode;
  code: string;
  onCode(code: string): void;
  onSubmit(): void;
  busy?: boolean;
  error?: string;
}) {
  const t = layout === "t";
  const l = layout === "l";
  const scan = (
    <div className="col" style={{ gap: t ? 8 : 6 }}>
      <span className="label">QR 찍기</span>
      {camera}
    </div>
  );
  const field = (
    <div className="field">
      <label className="label" htmlFor="enr-code">
        등록 코드
      </label>
      <input
        className="input"
        id="enr-code"
        type="text"
        placeholder="XXXX-XXXX-XXXX"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        aria-describedby="enr-h"
        value={code}
        onChange={(e) => onCode(e.target.value)}
        disabled={busy}
        style={{ height: 56, fontFamily: "var(--mono)", fontSize: 20, letterSpacing: ".04em" }}
      />
      <span className="hint" id="enr-h">
        대문자·하이픈·공백은 구분하지 않습니다
      </span>
    </div>
  );
  const submit = (
    <>
      {error ? (
        <p className="t-sm fw-b" role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      ) : null}
      <button className="btn btn-primary btn-xl btn-block" type="button" onClick={onSubmit} disabled={busy}>
        {busy ? "등록하는 중" : "기기 등록"}
      </button>
    </>
  );
  return (
    <section
      className="card col"
      style={{ gap: t ? 20 : l ? 14 : 16, padding: t ? 28 : l ? "16px 20px" : 20, ...(l ? { gridColumn: "1 / -1" } : null) }}
      aria-labelledby="h-enr"
    >
      <div className="row" style={{ gap: t ? 16 : 12 }}>
        <span className="state-icon is-primary" style={t ? undefined : { width: l ? 44 : 48, height: l ? 44 : 48 }}>
          <i className="ic ic-device" aria-hidden="true" />
        </span>
        <h2 className={t ? "t-2xl" : "t-xl"} id="h-enr">
          기기 등록
        </h2>
      </div>
      <p className={t ? "t-lg fw-m" : "t-md fw-m"}>
        이 기기는 아직 등록되지 않았습니다. 운영자가 준 기기 등록 QR을 찍거나 등록 코드를 넣으세요
      </p>
      {t || l ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 24, alignItems: "start" }}>
          {scan}
          <div className="col" style={{ gap: t ? 14 : 12 }}>
            <span className={t ? "t-md fw-b muted" : "t-sm fw-b muted"}>또는</span>
            {field}
            {submit}
          </div>
        </div>
      ) : (
        <>
          {scan}
          <div className="row" style={{ gap: 10 }}>
            <hr className="divider" style={{ flex: 1 }} />
            <span className="t-sm fw-b muted">또는</span>
            <hr className="divider" style={{ flex: 1 }} />
          </div>
          {field}
          {submit}
        </>
      )}
    </section>
  );
}
