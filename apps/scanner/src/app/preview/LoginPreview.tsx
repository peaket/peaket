// SCR-036 퍼블리싱 화면(고정 값, ?state=). 조각은 실제 연결 화면과 같은 login-parts를 쓴다.
import { CameraView } from "@peaket/ds/CameraView";
import { ScannerStatusStrip } from "@peaket/ds/ScannerShell";
import { useState } from "react";
import type { ScannerLayout } from "../../shared/lib/layout";
import { PreviewSwitcher, usePreviewState } from "./preview";
import { navigate } from "../../shared/lib/router";
import { approval, device, lead } from "./fixtures";
import { ApprovedBlock, DeviceBadge, EnrollBlock, LimitedBlock, LoginFrame, LoginNotice, RejectedNotice, RenewedNotice, RevokedBlock, StateCard, WaitingBlock } from "../../pages/login";

export const LOGIN_STATES = [
  "승인 대기",
  "새 코드로 바뀜",
  "승인 거부됨",
  "승인 완료",
  "승인 완료(대리 승인)",
  "코드 발급 한도 초과",
  "미등록·폐기 기기",
  "기기 등록",
  "등록 시도 초과",
  "세션 끝",
] as const;
export const ENROLL_STATES = ["기기 등록", "등록 시도 초과"] as const;
type LoginState = (typeof LOGIN_STATES)[number];

const ENDED_REASONS = [
  "권한이 해제되었습니다",
  "이 기기가 폐기되었습니다",
  "다음 스태프가 로그인해 이전 세션이 끝났습니다",
  "같은 계정이 다른 스캐너에서 로그인해 이 기기의 세션이 끝났습니다",
  "휴대폰에서 이 스캐너 세션을 끝냈습니다",
  "계정이 탈퇴되어 로그아웃되었습니다",
];
const LIMIT_SEC = 12 * 60 + 40;

export function LoginPreview({ enroll = false }: { enroll?: boolean }) {
  const states: readonly LoginState[] = enroll ? ENROLL_STATES : LOGIN_STATES;
  const { state, layout } = usePreviewState(states, enroll ? "기기 등록" : "승인 대기");
  return (
    <>
      <LoginFrame layout={layout} strip={<PreviewLoginStrip state={state} />}>
        <PreviewBody state={state} layout={layout} />
      </LoginFrame>
      <PreviewSwitcher states={states} current={state} />
    </>
  );
}

function PreviewLoginStrip({ state }: { state: LoginState }) {
  const proxy = state === "승인 완료(대리 승인)";
  const approved = state === "승인 완료" || proxy;
  const enrolling = state === "기기 등록" || state === "등록 시도 초과";
  return (
    <ScannerStatusStrip
      user={approved ? { name: lead.name, initial: lead.initial } : undefined}
      role={approved ? (proxy ? { label: "현장 스태프 권한(대리)", tone: "proxy" } : { label: lead.role, tone: "lead" }) : undefined}
      extra={
        <>
          <span className="who">
            <i className="ic ic-device ic-16" aria-hidden="true" />
            {enrolling ? "스캐너" : `기기 ${device.name}`}
          </span>
          {enrolling ? null : <span className="badge badge-outline">배정 파트너 {device.partner}</span>}
          <DeviceBadge state={enrolling ? "unregistered" : state === "미등록·폐기 기기" ? "revoked" : "enrolled"} />
        </>
      }
    />
  );
}

function PreviewBody({ state, layout }: { state: LoginState; layout: ScannerLayout }) {
  const textClass = layout === "t" ? "t-lg fw-m" : "t-md";
  const oldCode = { code: approval.code, qrSeed: 41, timer: { text: "4:12", label: "확인 코드 남은 시간 4분 12초" } };
  const newCode = { code: approval.nextCode, qrSeed: 73, timer: { text: "5:00", label: "확인 코드 남은 시간 5분" } };
  const waiting = (code: typeof oldCode) => <WaitingBlock layout={layout} approval={code} deviceName={device.name} loginOpens={approval.loginOpens} />;
  const approved = (proxy: boolean) => (
    <ApprovedBlock
      layout={layout}
      staff={{ name: lead.name, proxy, roleLabel: lead.role, validFrom: approval.shiftStarts, validUntil: approval.shiftEnds }}
      next={{ href: "/setup", label: "근무 준비로 가기" }}
      onLogout={() => navigate("/login")}
    />
  );
  switch (state) {
    case "승인 대기":
      return waiting(oldCode);
    case "새 코드로 바뀜":
      return (
        <>
          <RenewedNotice layout={layout} />
          {waiting(newCode)}
        </>
      );
    case "승인 거부됨":
      return (
        <>
          <RejectedNotice layout={layout} />
          {waiting(newCode)}
        </>
      );
    case "승인 완료":
      return approved(false);
    case "승인 완료(대리 승인)":
      return approved(true);
    case "코드 발급 한도 초과":
      return <LimitedBlock layout={layout} waitSec={LIMIT_SEC} onRetry={() => undefined} />;
    case "미등록·폐기 기기":
      return <RevokedBlock layout={layout} deviceName={device.name} />;
    case "기기 등록":
      return <EnrollPreview layout={layout} />;
    case "등록 시도 초과":
      return (
        <StateCard layout={layout} tone="warning" icon="clock" title="잠시 뒤 다시 시도하세요" headingId="h-enl">
          <p className={textClass}>등록 시도가 많아 10분 동안 막았습니다</p>
        </StateCard>
      );
    case "세션 끝":
      return (
        <>
          <LoginNotice layout={layout} tone="warning" icon="logout" title="근무 시간이 끝나 로그아웃되었습니다">
            남은 업로드 기록은 기기 인증으로 올라갑니다.
            <EndedReasons layout={layout} />
          </LoginNotice>
          {waiting(oldCode)}
        </>
      );
  }
}

function EnrollPreview({ layout }: { layout: ScannerLayout }) {
  const [code, setCode] = useState("");
  const t = layout === "t";
  const camera = <CameraView label="기기 등록 QR을 찍는 카메라 화면" asImage frameWidth={t ? 170 : 150} style={{ height: t ? 240 : 200, borderRadius: 12 }} />;
  return <EnrollBlock layout={layout} camera={camera} code={code} onCode={setCode} onSubmit={() => undefined} />;
}

function EndedReasons({ layout }: { layout: ScannerLayout }) {
  return (
    <details open style={{ marginTop: 8 }}>
      <summary style={{ cursor: "pointer", fontWeight: 700 }}>다른 이유로 끝나는 경우</summary>
      <ul style={{ marginTop: 6, paddingLeft: layout === "t" ? 22 : 20, listStyle: "disc", ...(layout === "l" ? { columnCount: 2, columnGap: 32 } : null) }}>
        {ENDED_REASONS.map((r) => (
          <li key={r} style={{ padding: "2px 0" }}>
            {r}
          </li>
        ))}
      </ul>
    </details>
  );
}
