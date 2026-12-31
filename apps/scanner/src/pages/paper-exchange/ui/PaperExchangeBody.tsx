// 예매 찾기 본문. 실제 연결 화면과 퍼블리싱 화면이 함께 그린다.
import { useSyncExternalStore } from "react";
import { PrintDialog } from "../../../features/box-office";
import { exchangedPaperNotices, type PaperExchangeDesk } from "../../../features/paper-exchange";
import { BookerForm } from "./BookerForm";
import { FoundTickets } from "./FoundTickets";

export interface PaperExchangeBodyProps {
  desk: PaperExchangeDesk;
  /** 현장 책임자인가. 이미 준 종이는 책임자만 다시 뽑는다 */
  isLead: boolean;
  online: boolean;
}

export function PaperExchangeBody({ desk, isLead, online }: PaperExchangeBodyProps) {
  const view = useSyncExternalStore(desk.subscribe, desk.snapshot);
  const { tickets, printing, notice } = view;
  const isLocked = !online || view.isSending;

  return (
    <>
      <h1 className="t-xl">예매 찾기</h1>
      <p className="t-md">휴대폰이 꺼졌거나 없는 예매자에게 종이 표를 드립니다.</p>
      {online ? null : (
        <p className="banner banner-offline fw-b" role="status">
          연결이 끊겼습니다. 다시 연결되면 찾을 수 있습니다. 급하면 현장 책임자가 예외 통과로 들여보내 주세요
        </p>
      )}
      {notice ? (
        <p className={`banner banner-${notice.tone} fw-b`} role={notice.tone === "success" ? "status" : "alert"}>
          {notice.text}
        </p>
      ) : null}
      {tickets ? (
        <FoundTickets tickets={tickets} view={view} desk={desk} isLead={isLead} isLocked={isLocked} />
      ) : (
        <BookerForm isLocked={isLocked} onFind={(input) => void desk.find(input)} />
      )}
      {printing ? (
        <PrintDialog
          key={printing.tickets[0]?.qr}
          office={printing.office}
          tickets={printing.tickets}
          notices={exchangedPaperNotices(printing.office.sellerName)}
          isLocked={isLocked}
          onPrinted={() => void desk.confirmPrinted()}
          onClose={desk.closePrinting}
        />
      ) : null}
    </>
  );
}
