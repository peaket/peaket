// 매표소 본문. 실제 연결 화면과 퍼블리싱 화면이 함께 그린다.
import type { CSSProperties } from "react";
import type { BoxOfficeDesk } from "../../../features/box-office";
import type { ScannerLayout } from "../../../shared/lib/layout";
import { useDeskView } from "../model/use-box-office-desk";
import { OfficeCard } from "./OfficeCard";
import { PrintDialog } from "./PrintDialog";
import { SalePanel } from "./SalePanel";
import { SalesList } from "./SalesList";
import { SeatPicker } from "./SeatPicker";

export function boxOfficeMain(layout: ScannerLayout): { mainClassName: string; mainStyle: CSSProperties } {
  return { mainClassName: "col", mainStyle: layout === "t" ? { padding: "20px 24px 24px", gap: 16 } : { padding: "12px 16px 16px", gap: 12 } };
}

export interface BoxOfficeBodyProps {
  desk: BoxOfficeDesk;
  /** 매표 담당이면 판다. 아니면 현장 책임자다 */
  isSeller: boolean;
  online: boolean;
  /** 서버 시각에 맞춘 지금(ms) */
  nowMs: number;
  layout: ScannerLayout;
}

export function BoxOfficeBody({ desk, isSeller, online, nowMs, layout }: BoxOfficeBodyProps) {
  const view = useDeskView(desk);
  const { office, current, printing, notice } = view;
  // 연결이 없거나 앞 요청의 답을 기다리는 동안에는 아무것도 보내지 않는다
  const isLocked = !online || view.isSending;
  const columns: CSSProperties = layout === "p" ? {} : { display: "grid", gridTemplateColumns: "minmax(0,3fr) minmax(0,2fr)", alignItems: "start" };

  return (
    <>
      <h1 className={layout === "t" ? "t-2xl" : "t-xl"}>매표소</h1>
      {online ? null : (
        <div className="banner banner-offline" role="status">
          <i className="ic ic-wifi-off" aria-hidden="true" />
          <div className="banner-body fw-b">연결이 끊겼습니다. 다시 연결될 때까지 팔지 마세요. 종이에 적어 팔아도 안 됩니다</div>
        </div>
      )}
      {notice ? (
        <div className={`banner banner-${notice.tone}`} role={notice.tone === "success" ? "status" : "alert"}>
          <i className={notice.tone === "success" ? "ic ic-check-circle" : "ic ic-alert"} aria-hidden="true" />
          <div className="banner-body fw-b">{notice.text}</div>
        </div>
      ) : null}
      {view.state === "loading" ? <p role="status">매표소 정보를 불러오는 중입니다</p> : null}
      {view.state === "failed" ? <LoadFailed onRetry={() => void desk.refresh()} /> : null}
      {office ? (
        <>
          <OfficeCard office={office} isLead={!isSeller} isLocked={isLocked} onOpen={desk.openOffice} onClose={desk.closeOffice} />
          <div className="col" style={{ gap: 12, ...columns }}>
            <div className="col" style={{ gap: 12 }}>
              {current ? <SalePanel key={current.saleId} sale={current} desk={desk} isSeller={isSeller} isLocked={isLocked} nowMs={nowMs} /> : null}
              {!current && isSeller && office.status === "OPEN" ? (
                <SeatPicker seats={view.seats} picked={view.picked} max={office.maxSeatsPerSale} isLocked={isLocked} onToggle={(seat) => desk.togglePick(seat)} onHold={() => void desk.holdSeats()} />
              ) : null}
              {!current && !isSeller && view.sales.length > 0 ? <p className="t-md muted">판매를 누르면 취소하거나 표를 다시 뽑을 수 있습니다.</p> : null}
            </div>
            <SalesList sales={view.sales} currentId={current?.saleId} isSeller={isSeller} onOpen={(saleId) => desk.openSale(saleId)} />
          </div>
        </>
      ) : null}
      {office && printing ? (
        <PrintDialog key={printing.tickets[0]?.qr} office={office} tickets={printing.tickets} isLocked={isLocked} onPrinted={() => void desk.confirmPrinted()} onClose={() => desk.closePrinting()} />
      ) : null}
    </>
  );
}

function LoadFailed({ onRetry }: { onRetry(): void }) {
  return (
    <section className="card col" role="alert" style={{ padding: 20, gap: 12 }}>
      <h2 className="t-lg">매표소 정보를 불러오지 못했습니다</h2>
      <p className="t-sm">연결을 확인한 뒤 다시 불러와 주세요.</p>
      <button className="btn btn-outline btn-lg" type="button" onClick={onRetry}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 불러오기
      </button>
    </section>
  );
}
