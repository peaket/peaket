// SCR-036 현장 스태프 로그인(기기 승인), 경로 /login(실제 연결). 정본: docs/design/d5 §8.1, offline-gate §6.1·§6.5.
// 확인 코드·QR 주소·승인한 사람은 서버 응답을 그대로 보여 준다. 방금 끝난 세션의 까닭과 올리지 못한 기록 수도 여기서 알린다.
import { ScannerStatusStrip } from "@peaket/ds/ScannerShell";
import type { ReactNode } from "react";
import { isBoxOfficeStaff, type ScannerStaff } from "../../../shared/api/staff";
import { roleViewOf, SESSION_END_TEXT, useLiveView, useNow, usePendingRecords, withLive } from "../../../widgets/live-session";
import { useScannerLayout, type ScannerLayout } from "../../../shared/lib/layout";
import { Link, useLocation } from "../../../shared/lib/router";
import { useDeviceLogin, type DeviceLoginView } from "../model/use-device-login";
import { kstTime } from "../../../shared/lib/time";
import { ApprovedBlock, DeviceBadge, LimitedBlock, LoginFrame, LoginNotice, minuteSecond, RejectedNotice, RenewedNotice, RevokedBlock, StateCard, WaitingBlock, type ApprovedStaff } from "./login-parts";

export function LoginScreen() {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const { view: login, restart, logout } = useDeviceLogin();
  const { ended } = useLiveView();
  const pending = usePendingRecords();
  const approved = login.phase === "approved";
  return (
    <LoginFrame layout={layout} strip={<LoginStrip login={login} />}>
      {ended && !approved ? <LoginNotice layout={layout} tone="warning" icon="logout" title={SESSION_END_TEXT[ended]} /> : null}
      {pending > 0 && !approved ? (
        <LoginNotice layout={layout} tone="info" icon="clock" title={`올리지 못한 기록 ${pending}건`}>
          연결되면 기기 인증으로 저절로 올라갑니다. 이 화면을 켜 두세요.
        </LoginNotice>
      ) : null}
      <LoginBody layout={layout} login={login} search={search} onRestart={restart} onLogout={logout} />
    </LoginFrame>
  );
}

function LoginBody({ layout, login, search, onRestart, onLogout }: { layout: ScannerLayout; login: DeviceLoginView; search: string; onRestart(): void; onLogout(): void }): ReactNode {
  const nowMs = useNow();
  const textClass = layout === "t" ? "t-lg fw-m" : "t-md";
  switch (login.phase) {
    case "approved":
      return <ApprovedBlock layout={layout} staff={login.staff ? approvedStaffOf(login.staff) : undefined} next={nextOf(login.staff, search)} onLogout={onLogout} />;
    case "revoked":
      return (
        <RevokedBlock
          layout={layout}
          action={
            <Link className="btn btn-primary btn-xl btn-block" href={withLive("/enroll", search)}>
              기기 등록으로 가기
            </Link>
          }
        />
      );
    case "limited":
      return <LimitedBlock layout={layout} waitSec={secondsUntil(login.retryAtMs, nowMs)} onRetry={onRestart} />;
    case "error":
      return (
        <StateCard layout={layout} tone="warning" icon="alert" title="스캐너 서버에 닿지 못했습니다" headingId="h-err" wide>
          <p className={textClass}>{login.error ?? "연결을 확인한 뒤 다시 시도해 주세요."}</p>
          <button className="btn btn-primary btn-xl btn-block" type="button" onClick={onRestart}>
            <i className="ic ic-refresh" aria-hidden="true" />
            다시 시도
          </button>
        </StateCard>
      );
    case "starting":
    case "waiting": {
      const left = minuteSecond(secondsUntil(login.expiresAtMs, nowMs));
      return (
        <>
          {login.notice === "renewed" ? <RenewedNotice layout={layout} /> : null}
          {login.notice === "rejected" ? <RejectedNotice layout={layout} /> : null}
          <WaitingBlock
            layout={layout}
            approval={login.code ? { code: login.code, qrDataUrl: login.qrDataUrl, qrSeed: seedOf(login.code), timer: { text: left, label: `확인 코드 남은 시간 ${left}` } } : undefined}
            fallback={
              login.code && !login.qrDataUrl ? (
                <p className="t-sm" style={{ wordBreak: "break-all" }}>
                  QR을 그리지 못했습니다. 휴대폰에서 이 주소를 여세요: {login.verificationUri}
                </p>
              ) : null
            }
          />
        </>
      );
    }
  }
}

function LoginStrip({ login }: { login: DeviceLoginView }) {
  const staff = login.phase === "approved" ? login.staff : undefined;
  return (
    <ScannerStatusStrip
      user={staff?.nickname ? { name: staff.nickname } : undefined}
      role={staff ? roleViewOf(staff) : undefined}
      extra={
        <>
          <span className="who">
            <i className="ic ic-device ic-16" aria-hidden="true" />이 스캐너
          </span>
          {login.phase === "revoked" ? <DeviceBadge state={login.unregistered ? "unregistered" : "revoked"} /> : null}
          {login.code || login.phase === "approved" ? <DeviceBadge state="enrolled" /> : null}
        </>
      }
    />
  );
}

/** 매표 담당은 근무 준비를 거치지 않는다 */
function nextOf(staff: ScannerStaff | undefined, search: string): { href: string; label: string } {
  if (isBoxOfficeStaff(staff)) return { href: withLive("/box-office", search), label: "매표소로 가기" };
  return { href: withLive("/setup", search), label: "근무 준비로 가기" };
}

function approvedStaffOf(staff: ScannerStaff): ApprovedStaff {
  return { name: staff.nickname, proxy: staff.proxy, roleLabel: roleViewOf(staff).label, validFrom: kstTime(staff.validFrom), validUntil: kstTime(staff.validUntil) };
}

const secondsUntil = (atMs: number | undefined, nowMs: number): number => (atMs === undefined ? 0 : Math.max(0, Math.ceil((atMs - nowMs) / 1_000)));

/** 실제 QR 그림을 만들지 못했을 때 그리는 무늬의 씨앗. 코드가 바뀌면 무늬도 바뀐다 */
function seedOf(code: string): number {
  let n = 0;
  for (const c of code) n = (n * 31 + c.charCodeAt(0)) % 100_000;
  return n;
}
