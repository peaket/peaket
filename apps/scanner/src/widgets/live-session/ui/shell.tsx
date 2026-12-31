// 스캐너 화면들이 함께 쓰는 셸 조각(d5 §3.4). 셸 자체는 @peaket/ds/ScannerShell(CMP-065 scanner)이다.
import { ScannerShell, ScannerStatusStrip, type ScannerShellProps } from "@peaket/ds/ScannerShell";
import type { CSSProperties, ReactNode } from "react";
import { liveRequested } from "../../../shared/api/config";
import { isLeadStaff } from "../../../shared/api/staff";
import { useNow, useOnline } from "../model/hooks";
import type { ScannerLayout } from "../../../shared/lib/layout";
import { liveRuntime } from "../model/live-runtime";
import type { LiveView } from "../model/live-view";
import { Link, renderLink, useLocation } from "../../../shared/lib/router";
import { stripViewOf } from "../model/strip-view";

/** 실제 연결 화면 사이를 옮겨도 `?live=1`을 잃지 않게 한다(?live=1은 이 빌드의 실제 연결 스위치다) */
export function withLive(href: string, search: string): string {
  if (!liveRequested(search)) return href;
  return `${href}${href.includes("?") ? "&" : "?"}live=1`;
}

/** 태블릿 배치는 띠·아래 바 좌우 여백이 24px다(보드 -t) */
export const stripStyle = (layout: ScannerLayout): CSSProperties | undefined =>
  layout === "t" ? { padding: "8px 24px" } : undefined;
export const bottomStyle = (layout: ScannerLayout): CSSProperties | undefined =>
  layout === "t" ? { padding: "10px 24px 14px" } : undefined;

/** 현장 책임자(gate_lead) 본인의 세션인가. 대리 승인이거나 역할을 모르면 아니다 */
export const isLead = (view: LiveView): boolean => isLeadStaff(view.staff);

/** 아래 바의 [현장 관리]. 현장 책임자에게만 그린다(부르는 쪽이 가른다) */
export function ManageLink({ current = false }: { current?: boolean }) {
  const { search } = useLocation();
  return (
    <Link className="btn btn-secondary" href={withLive("/manage", search)} aria-current={current ? "page" : undefined} style={{ height: 44 }}>
      현장 관리
    </Link>
  );
}

/** 아래 바의 [매표소]. 현장 책임자에게만 그린다(매표 담당은 이 화면 하나만 쓴다) */
export function BoxOfficeLink() {
  const { search } = useLocation();
  return (
    <Link className="btn btn-outline" href={withLive("/box-office", search)} style={{ height: 44 }}>
      매표소
    </Link>
  );
}

/** [초대권]. 매표 담당과 현장 책임자가 쓴다(ADR-0712) */
export function InvitationsLink() {
  const { search } = useLocation();
  return (
    <Link className="btn btn-outline" href={withLive("/invitations", search)} style={{ height: 44 }}>
      초대권
    </Link>
  );
}

/** 아래 바의 [예매 찾기]. 휴대폰을 못 쓰는 예매자에게 종이 표를 준다. 매표 담당과 현장 책임자가 쓴다(ADR-0708) */
export function PaperExchangeLink() {
  const { search } = useLocation();
  return (
    <Link className="btn btn-outline" href={withLive("/paper-exchange", search)} style={{ height: 44 }}>
      예매 찾기
    </Link>
  );
}

/** 실제 연결의 상태 띠. 모르는 값은 자리를 비운다 */
export function LiveStrip({ view, badges, queueCurrent }: { view: LiveView; badges?: ReactNode; queueCurrent?: boolean }) {
  const { search } = useLocation();
  const online = useOnline();
  const nowMs = useNow();
  // 로그인하지 않고 연 화면(없는 주소 등)에서는 사람도 대기 수도 모른다
  const signedIn = view.authenticated;
  const { queue, network, ...who } = stripViewOf({ view, staff: view.staff, online: online && view.reachable, nowMs });
  return (
    <ScannerStatusStrip
      {...who}
      network={network}
      badges={
        <>
          {badges}
          {view.loggingOut ? (
            <span className="badge" role="status">
              로그아웃하는 중
            </span>
          ) : null}
        </>
      }
      queue={signedIn ? { count: queue, href: withLive("/sync", search), current: queueCurrent } : undefined}
      onLogout={signedIn ? () => void liveRuntime.logout() : undefined}
      renderLink={renderLink}
    />
  );
}

/** 실제 연결 화면의 셸: 상태 띠와, 책임자에게만 아래 바(bottom에 null을 주면 그리지 않는다). 다른 칸은 ScannerShell에 그대로 넘긴다 */
export function LiveShell({
  view,
  layout,
  badges,
  queueCurrent,
  bottom,
  ...shell
}: Omit<ScannerShellProps, "strip"> & { view: LiveView; layout: ScannerLayout; badges?: ReactNode; queueCurrent?: boolean }) {
  return (
    <ScannerShell
      strip={<LiveStrip view={view} badges={badges} queueCurrent={queueCurrent} />}
      stripStyle={stripStyle(layout)}
      bottom={bottom === undefined && isLead(view) ? <ManageLink /> : bottom}
      bottomStyle={bottomStyle(layout)}
      {...shell}
    />
  );
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
