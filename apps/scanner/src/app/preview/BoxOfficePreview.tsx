// 매표소 퍼블리싱 화면(?state=). 실제 연결 화면과 같은 BoxOfficeBody·BoxOfficeDesk에 흉내 창구만 끼운다.
import { ScannerShell } from "@peaket/ds/ScannerShell";
import { useEffect, useMemo } from "react";
import { BoxOfficeBody, boxOfficeMain } from "../../pages/box-office";
import { BoxOfficeDesk } from "../../features/box-office";
import type { ScannerLayout } from "../../shared/lib/layout";
import { stripStyle, useNow } from "../../widgets/live-session";
import { PreviewSwitcher, usePreviewState } from "./preview";
import { PreviewStrip } from "./PreviewStrip";
import { previewBoxOffice } from "./box-office-preview-api";

export const BOX_OFFICE_STATES = ["좌석 고르기", "좌석 잡음", "결제 확인 중", "카드 거절됨", "표 인쇄 전", "취소·다시 뽑기(책임자)", "열기 전(책임자)", "오프라인", "좌석 없음"] as const;
export type BoxOfficePreviewState = (typeof BOX_OFFICE_STATES)[number];

export function BoxOfficePreview() {
  const { state, layout } = usePreviewState(BOX_OFFICE_STATES, "좌석 고르기");
  return (
    <>
      <PreviewDesk key={state} state={state} layout={layout} />
      <PreviewSwitcher states={BOX_OFFICE_STATES} current={state} />
    </>
  );
}

function PreviewDesk({ state, layout }: { state: BoxOfficePreviewState; layout: ScannerLayout }) {
  const isSeller = !state.includes("책임자");
  const nowMs = useNow();
  const desk = useMemo(
    () =>
      new BoxOfficeDesk({
        api: previewBoxOffice(state),
        eventId: "preview",
        isSeller,
        newKey: () => "preview",
        endIfRefused: () => false,
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      }),
    [state, isSeller],
  );
  useEffect(() => {
    desk.start();
    void desk.refresh().then(() => desk.openSale("sale-1"));
    return () => desk.stop();
  }, [desk]);
  return (
    <ScannerShell strip={<PreviewStrip asStaff={isSeller} online={state !== "오프라인"} queue={0} hidePlacement {...(isSeller ? { roleLabel: "매표 담당" } : {})} />} stripStyle={stripStyle(layout)} {...boxOfficeMain(layout)}>
      <BoxOfficeBody desk={desk} isSeller={isSeller} online={state !== "오프라인"} nowMs={nowMs} layout={layout} />
    </ScannerShell>
  );
}
