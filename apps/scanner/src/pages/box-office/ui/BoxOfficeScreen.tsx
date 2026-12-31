// 매표소(매표 담당·현장 책임자), 경로 /box-office(실제 연결). 정본: docs/features/box-office.md §5·§8.
// 매표 담당은 좌석을 팔고, 현장 책임자는 열고 닫고 취소하고 표를 다시 뽑는다. 한 사람이 둘 다 하지 못한다.
import { isBoxOfficeStaff } from "../../../shared/api/staff";
import { useScannerLayout } from "../../../shared/lib/layout";
import { Link, useLocation } from "../../../shared/lib/router";
import { InvitationsLink, LiveShell, ManageLink, PaperExchangeLink, useLiveView, useNow, useOnline, withLive } from "../../../widgets/live-session";
import { useBoxOfficeDesk } from "../model/use-box-office-desk";
import { BoxOfficeBody, boxOfficeMain } from "./BoxOfficeBody";

export function BoxOfficeScreen() {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const view = useLiveView();
  const desk = useBoxOfficeDesk(view);
  const online = useOnline();
  const nowMs = useNow() + (view.clockOffsetMs ?? 0);
  const isSeller = isBoxOfficeStaff(view.staff);
  return (
    <LiveShell
      view={view}
      layout={layout}
      bottom={
        isSeller ? (
          <>
            <InvitationsLink />
            <PaperExchangeLink />
          </>
        ) : (
          <>
            <Link className="btn btn-outline" href={withLive("/scan", search)} style={{ height: 44 }}>
              <i className="ic ic-arrow-left" aria-hidden="true" />
              스캔으로 돌아가기
            </Link>
            <InvitationsLink />
            <ManageLink />
            <PaperExchangeLink />
          </>
        )
      }
      {...boxOfficeMain(layout)}
    >
      {desk ? <BoxOfficeBody desk={desk} isSeller={isSeller} online={online} nowMs={nowMs} layout={layout} /> : <h1 className="t-xl">매표소</h1>}
    </LiveShell>
  );
}
