// 퍼블리싱 화면의 상태 띠(고정 값). 실제 연결 화면은 shared/shell의 LiveStrip을 쓴다.
import { ScannerStatusStrip } from "@peaket/ds/ScannerShell";
import type { ReactNode } from "react";
import { navigate, renderLink } from "../../shared/lib/router";
import { lead, placement, staff } from "./fixtures";

export const OFFLINE_LABEL = "오프라인 · 마지막 변경분 3분 전";

export interface PreviewStripProps {
  /** 일반 스태프 세션(도윤)이면 true */
  asStaff?: boolean;
  online?: boolean;
  mode?: "in" | "out";
  queue: number;
  queueCurrent?: boolean;
  /** 이름표를 바꿀 때(매표 담당 등) */
  roleLabel?: string;
  /** 배치 구역·모드를 보이지 않을 때(배치 없음·폐기) */
  hidePlacement?: boolean;
  /** 모드 뒤·연결 앞에 둘 배지(배치 없음 등) */
  badges?: ReactNode;
}

export function PreviewStrip({ asStaff = false, online = true, mode = "in", queue, queueCurrent, hidePlacement, badges, roleLabel }: PreviewStripProps) {
  const who = asStaff ? staff : lead;
  return (
    <ScannerStatusStrip
      user={{ name: who.name, initial: who.initial }}
      role={{ label: roleLabel ?? who.role, tone: asStaff ? "staff" : "lead" }}
      zone={hidePlacement ? undefined : placement.zone}
      mode={hidePlacement ? undefined : mode}
      badges={badges}
      network={online ? { online: true } : { online: false, label: OFFLINE_LABEL }}
      queue={{ count: queue, href: "/sync", current: queueCurrent }}
      onLogout={() => navigate("/login")}
      renderLink={renderLink}
    />
  );
}
