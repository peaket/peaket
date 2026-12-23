// SCR-034 퍼블리싱 화면(고정 값, ?state=). 조각은 실제 연결 화면과 같은 scan-parts를 쓴다.
// 보드 상태 9개 뒤에 d5 판정 표의 거부 사유 8가지·판정 오류와 '예외 통과'(d5 모달 와이어프레임)를 상태로 더했다.
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { useCallback, useState, type ReactNode } from "react";
import type { ScannerLayout } from "../../app/layout";
import { PreviewSwitcher, usePreviewState } from "../../app/preview";
import { overrideMatch, placement, recentScans, sync } from "../../fixtures/scanner";
import { bottomStyle, ManageLink, stripStyle } from "../../shared/shell";
import { OverrideDialog, OverrideInline, type OverrideSource } from "../OverrideForm";
import { CameraBrokenCard, CameraPermissionCard, LeadTools, ModeBar, OfflineScanBanner, RecentScans, ScanLayout, scanMain, VerdictPanel, Viewfinder, type VerdictView } from "../scan-parts";
import { OFFLINE_LABEL, PreviewStrip } from "./PreviewStrip";

const REJECT_REASONS = {
  "거부 · 유효하지 않은 QR": "유효하지 않은 QR입니다",
  "거부 · 다른 회차": "이 회차 티켓이 아니거나 발권되지 않은 티켓입니다",
  "거부 · 취소·무효": "취소되었거나 무효가 된 티켓입니다",
  "거부 · 옛 QR": "양도·취소·재발급된 티켓의 옛 QR입니다",
  "거부 · 키 미반영": "키가 아직 반영되지 않았습니다. 부스나 책임자에게 안내하세요",
  "거부 · 위조 의심": "위조가 의심됩니다",
  "거부 · 시각 초과": "유효시간이 지난 QR입니다",
  "거부 · 다른 게이트": "다른 게이트 티켓입니다(서문)",
} as const;
type RejectState = keyof typeof REJECT_REASONS;

export const SCAN_STATES = [
  "통과",
  "거부",
  "확인 필요",
  "확인 스캔",
  "오프라인",
  "카메라 권한 대기",
  "카메라 고장(스태프)",
  "카메라 고장(책임자)",
  "퇴장 모드",
  "예외 통과",
  "거부 · 유효하지 않은 QR",
  "거부 · 다른 회차",
  "거부 · 취소·무효",
  "거부 · 옛 QR",
  "거부 · 키 미반영",
  "거부 · 위조 의심",
  "거부 · 시각 초과",
  "거부 · 다른 게이트",
  "판정 오류",
] as const satisfies readonly string[];
type ScanState = (typeof SCAN_STATES)[number];

const SEAT = "R구역 12열 8번";
/** 좌석을 알 수 없는 거부(디코딩 실패·목록에 없는 티켓)는 좌석 줄을 두지 않는다(추천안) */
const NO_SEAT: ReadonlySet<string> = new Set(["거부 · 유효하지 않은 QR", "거부 · 다른 회차", "판정 오류"]);

function verdictFor(st: ScanState): VerdictView | null {
  if (st === "통과" || st === "오프라인") return { tone: "pass", verdict: "통과", seat: SEAT };
  if (st === "거부") return { tone: "reject", verdict: "거부", reason: "이미 입장한 티켓입니다(19:02, 동문)", seat: SEAT };
  if (st === "확인 필요")
    return { tone: "check", verdict: "확인 필요", reason: "퇴장 기록 없음", note: "현장 책임자 확인 전에는 들여보내지 마세요", seat: SEAT };
  if (st === "퇴장 모드") return { tone: "check", verdict: "확인 필요", reason: "입장 기록 없음", seat: SEAT };
  if (st === "확인 스캔") return { tone: "verify", verdict: "통과", verify: true, seat: "R구역 12열 7번" };
  // d5 '판정 중 오류 → 통과시키지 않는다 · 다시 찍어 주세요'. 색·아이콘은 황색·다시(추천안)
  if (st === "판정 오류") return { tone: "check", verdict: "다시 찍어 주세요", icon: "refresh" };
  if (st in REJECT_REASONS) {
    const reason = REJECT_REASONS[st as RejectState];
    return { tone: "reject", verdict: "거부", reason, seat: NO_SEAT.has(st) ? undefined : SEAT };
  }
  return null; // 카메라 상태·예외 통과
}

const SAMPLE_TICKET = { ticketId: "sample", seatLabel: overrideMatch.seat, gateZone: placement.zone, blocked: false, entered: false };
const OVERRIDE_SAMPLE: OverrideSource = {
  find: (query) => (query === "" ? [] : [SAMPLE_TICKET]),
  record: async () => true,
  initial: { query: overrideMatch.query, ticketId: SAMPLE_TICKET.ticketId, reason: "OVERRIDE_CAMERA" },
};

const RECENT = recentScans.map((r) => ({ key: r.at, at: r.at, tone: r.verdict, verdict: r.verdict === "pass" ? "통과" : "거부", seat: r.seat, ...(r.reason ? { reason: r.reason } : {}) }));

export function ScanPreview() {
  const { state, layout } = usePreviewState(SCAN_STATES, "통과");
  // 상태가 바뀌면 화면 안의 켜고 끄는 값(확인 스캔 대기, 대화상자)을 처음으로 돌린다
  return (
    <>
      <PreviewBody key={state} st={state} layout={layout} />
      <PreviewSwitcher states={SCAN_STATES} current={state} />
    </>
  );
}

function PreviewBody({ st, layout }: { st: ScanState; layout: ScannerLayout }) {
  const [verifying, setVerifying] = useState(st === "확인 스캔");
  const [dialogOpen, setDialogOpen] = useState(st === "예외 통과");
  const closeDialog = useCallback(() => setDialogOpen(false), []);

  const isStaff = st === "카메라 고장(스태프)";
  const offline = st === "오프라인";
  const mode = st === "퇴장 모드" ? "out" : "in";
  const manageLink = isStaff ? undefined : <ManageLink />;
  const verdict = verdictFor(st);
  const instead: Partial<Record<ScanState, ReactNode>> = {
    "카메라 권한 대기": <CameraPermissionCard layout={layout} />,
    "카메라 고장(스태프)": <CameraBrokenCard layout={layout} onRetry={() => undefined} />,
    "카메라 고장(책임자)": <OverrideInline layout={layout} source={OVERRIDE_SAMPLE} />,
  };
  const cameraBlocked = st in instead;

  return (
    <>
      <ScannerShell
        strip={<PreviewStrip asStaff={isStaff} online={!offline} mode={mode} queue={offline ? sync.queue : 0} />}
        stripStyle={stripStyle(layout)}
        bottom={layout === "l" ? undefined : manageLink}
        bottomStyle={bottomStyle(layout)}
        {...scanMain(layout)}
      >
        <ScanLayout
          layout={layout}
          modeBar={<ModeBar layout={layout} mode={mode} zone={placement.zone} />}
          banners={offline ? <OfflineScanBanner layout={layout} label={OFFLINE_LABEL} /> : null}
          view={instead[st] ?? <Viewfinder layout={layout} verifying={verifying} crowded={offline} />}
          tools={
            cameraBlocked ? null : (
              <LeadTools layout={layout} verifying={verifying} onOverride={() => setDialogOpen(true)} onVerify={() => setVerifying((v) => !v)} />
            )
          }
          result={verdict ? <VerdictPanel layout={layout} verdict={verdict} /> : null}
          recent={<RecentScans rows={RECENT} />}
          manageLink={manageLink}
        />
      </ScannerShell>
      {dialogOpen ? <OverrideDialog layout={layout} source={OVERRIDE_SAMPLE} onClose={closeDialog} /> : null}
    </>
  );
}
