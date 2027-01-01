// 종이 표 인쇄(docs/features/box-office.md §7.1). 브라우저의 인쇄 창으로 이 창구의 프린터에 보낸다.
// 초대권(ADR-0712)도 같은 종이에 뽑는다. 가격 대신 초대권이라고 적고, 안내에서 영수증과 환불을 뺀다.
// 다 나왔다고 확인하기 전에는 같은 표를 몇 번이든 다시 뽑을 수 있다. 확인한 뒤에는 현장 책임자만 새 표로 바꿔 뽑는다.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "@peaket/ds/Dialog";
import { invitationTicketNotices, paperTicketNotices, RESTRICTED_VIEW_PAPER, won } from "../model/box-office-text.ts";
import type { BoxOfficeInfo, PaperTicket } from "../../../shared/api/client";
import { qrDataUrlOf } from "../../../shared/api/device-login";
import { kstDateTime } from "../../../shared/lib/time";

interface PrintableTicket extends PaperTicket {
  qrImage: string;
}

export interface PrintDialogProps {
  office: BoxOfficeInfo;
  /** 돈을 받지 않은 초대권인가 */
  isInvitation?: boolean;
  tickets: readonly PaperTicket[];
  /** 표 아래에 적는 안내. 없으면 초대권이나 매표소에서 판 표의 안내다 */
  notices?: readonly string[];
  isLocked: boolean;
  /** 표가 모두 나왔다 */
  onPrinted(): void;
  onClose(): void;
}

export function PrintDialog({ office, isInvitation = false, tickets, notices = isInvitation ? invitationTicketNotices() : paperTicketNotices(office.sellerName), isLocked, onPrinted, onClose }: PrintDialogProps) {
  const [printable, setPrintable] = useState<readonly PrintableTicket[] | "failed">();

  useEffect(() => {
    let isCurrent = true;
    void withQrImages(tickets).then((made) => isCurrent && setPrintable(made ?? "failed"));
    return () => {
      isCurrent = false;
    };
  }, [tickets]);

  const isReady = Array.isArray(printable);

  return (
    <>
      <Dialog
        open
        dismissible={false}
        onClose={onClose}
        title={`표 ${tickets.length}장이 모두 나왔나요?`}
        description="QR이 잘 보이는지도 확인해 주세요. 나오지 않았으면 다시 인쇄할 수 있습니다."
        align="start"
        actions={
          <>
            <button className="btn btn-outline btn-lg" type="button" disabled={!isReady} onClick={() => window.print()}>
              다시 인쇄
            </button>
            <button className="btn btn-primary btn-lg" type="button" disabled={isLocked || !isReady} onClick={onPrinted}>
              모두 나왔습니다
            </button>
          </>
        }
      >
        {printable === "failed" ? (
          <p className="t-md fw-b" role="alert" style={{ color: "var(--danger)" }}>
            표의 QR을 그리지 못했습니다. 닫고 다시 해 주세요.
          </p>
        ) : null}
        <button className="btn btn-ghost btn-lg" type="button" onClick={onClose}>
          나중에 인쇄
        </button>
      </Dialog>
      {isReady ? <PaperSheet office={office} isInvitation={isInvitation} tickets={printable} notices={notices} onReady={() => window.print()} /> : null}
    </>
  );
}

/** 하나라도 그리지 못하면 undefined다 */
async function withQrImages(tickets: readonly PaperTicket[]): Promise<PrintableTicket[] | undefined> {
  const made = await Promise.all(tickets.map(async (t) => ({ ...t, qrImage: await qrDataUrlOf(t.qr) })));
  return made.every((t): t is PrintableTicket => t.qrImage !== undefined) ? made : undefined;
}

/** 화면에는 보이지 않고 인쇄할 때만 나온다(app/styles의 .paper-sheet) */
function PaperSheet({ office, isInvitation, tickets, notices, onReady }: { office: BoxOfficeInfo; isInvitation: boolean; tickets: readonly PrintableTicket[]; notices: readonly string[]; onReady(): void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady);

  useEffect(() => {
    let isCurrent = true;
    // QR 그림을 다 읽기 전에 인쇄 창을 열면 빈 네모가 찍힌다
    const images = [...(sheet.current?.querySelectorAll("img") ?? [])];
    void Promise.all(images.map((img) => img.decode())).then(() => isCurrent && ready.current());
    return () => {
      isCurrent = false;
    };
  }, []);

  return createPortal(
    <div className="paper-sheet" aria-hidden="true" ref={sheet}>
      {tickets.map((t) => (
        <article className="paper-ticket" key={t.ticketId}>
          <h1>{office.eventTitle ?? "공연 입장권"}</h1>
          <p>{kstDateTime(office.closesAt)} 시작</p>
          <p className="paper-seat">{t.seatLabel}</p>
          {t.restrictedView ? <p className="paper-view">{RESTRICTED_VIEW_PAPER}</p> : null}
          <p>
            {t.gateZone ? `입장 게이트 ${t.gateZone} · ` : ""}
            {t.tierName} {isInvitation ? "초대권 0원" : won(t.price)}
          </p>
          <img src={t.qrImage} alt="" />
          <p>표 번호 {t.ticketId}</p>
          <ul>
            {notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        </article>
      ))}
    </div>,
    document.body,
  );
}
