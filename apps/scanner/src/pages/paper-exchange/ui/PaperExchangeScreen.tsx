// 예매 찾기(매표 담당·현장 책임자), 경로 /paper-exchange(실제 연결, SCR-074). 정본: docs/features/box-office.md §7.4.
// 휴대폰을 못 쓰는 온라인 예매자에게 종이 표를 준다. 매표소 판매를 켜지 않은 회차에서도 쓴다.
import type { CSSProperties } from "react";
import { isLeadStaff } from "../../../shared/api/staff";
import { useScannerLayout } from "../../../shared/lib/layout";
import { Link, useLocation } from "../../../shared/lib/router";
import { LiveShell, useLiveView, useOnline, withLive } from "../../../widgets/live-session";
import { usePaperExchangeDesk } from "../model/use-paper-exchange-desk";
import { PaperExchangeBody } from "./PaperExchangeBody";

const MAIN: CSSProperties = { padding: "12px 16px 16px", gap: 12 };

export function PaperExchangeScreen() {
  const { search } = useLocation();
  const view = useLiveView();
  const desk = usePaperExchangeDesk(view);
  const online = useOnline();
  return (
    <LiveShell
      view={view}
      layout={useScannerLayout(search)}
      bottom={
        <Link className="btn btn-outline" href={withLive("/box-office", search)} style={{ height: 44 }}>
          <i className="ic ic-arrow-left" aria-hidden="true" />
          매표소로 돌아가기
        </Link>
      }
      mainClassName="col"
      mainStyle={MAIN}
    >
      {desk ? <PaperExchangeBody desk={desk} isLead={isLeadStaff(view.staff)} online={online} /> : <h1 className="t-xl">예매 찾기</h1>}
    </LiveShell>
  );
}
