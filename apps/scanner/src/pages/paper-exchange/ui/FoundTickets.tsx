// 찾은 예매의 표. 바꿀 표를 고르고 신분증을 확인한 뒤 종이로 바꾼다.
import { useState } from "react";
import { type PaperExchangeDesk, type PaperExchangeView, ticketStateOf } from "../../../features/paper-exchange";
import type { PaperExchangeTicket } from "../../../shared/api/client";
import { ReissuePaperDialog } from "./ReissuePaperDialog";

export interface FoundTicketsProps {
  tickets: readonly PaperExchangeTicket[];
  view: Pick<PaperExchangeView, "picked" | "isIdChecked">;
  desk: PaperExchangeDesk;
  isLead: boolean;
  isLocked: boolean;
}

export function FoundTickets({ tickets, view, desk, isLead, isLocked }: FoundTicketsProps) {
  const [reissuing, setReissuing] = useState<PaperExchangeTicket>();
  const { picked, isIdChecked } = view;
  const hasExchangeable = tickets.some(isExchangeable);

  return (
    <section className="col" style={{ gap: 12, maxWidth: 640 }} aria-label="찾은 예매">
      <p className="t-md fw-b" role="status">
        예매자 정보가 맞습니다. 표 {tickets.length}장
      </p>
      <ul className="col" style={{ gap: 8 }}>
        {tickets.map((t) => (
          <TicketRow
            key={t.ticketId}
            ticket={t}
            isPicked={picked.includes(t.ticketId)}
            isLocked={isLocked}
            onToggle={() => desk.togglePick(t.ticketId)}
            onReissue={isLead && isIdChecked && t.state === "ON_PAPER" ? () => setReissuing(t) : undefined}
          />
        ))}
      </ul>
      <label className="check-row" style={{ minHeight: 44, alignItems: "center" }}>
        <input className="cb" type="checkbox" checked={isIdChecked} onChange={(e) => desk.checkId(e.target.checked)} />
        신분증의 이름과 얼굴을 눈으로 확인했습니다
      </label>
      {hasExchangeable ? <p className="t-sm">종이로 바꾸면 그 표의 휴대폰 QR은 바로 쓸 수 없고, 되돌릴 수 없습니다.</p> : null}
      <div className="row wrap" style={{ gap: 8 }}>
        {hasExchangeable ? (
          <button className="btn btn-primary btn-lg" type="button" disabled={isLocked || !isIdChecked || picked.length === 0} onClick={() => void desk.exchange()}>
            종이 표 {picked.length}장 뽑기
          </button>
        ) : null}
        <button className="btn btn-outline btn-lg" type="button" onClick={desk.reset}>
          다음 손님
        </button>
      </div>
      {reissuing ? (
        <ReissuePaperDialog
          seatLabel={reissuing.seatLabel}
          isLocked={isLocked}
          onClose={() => setReissuing(undefined)}
          onSubmit={(reason) => {
            setReissuing(undefined);
            void desk.reissue(reissuing.ticketId, reason);
          }}
        />
      ) : null}
    </section>
  );
}

const isExchangeable = (t: PaperExchangeTicket): boolean => t.state === "READY" || t.state === "PRINTING";

interface TicketRowProps {
  ticket: PaperExchangeTicket;
  isPicked: boolean;
  isLocked: boolean;
  onToggle(): void;
  /** 다시 뽑을 수 있을 때만 있다 */
  onReissue: (() => void) | undefined;
}

function TicketRow({ ticket, isPicked, isLocked, onToggle, onReissue }: TicketRowProps) {
  const { label, tone, detail } = ticketStateOf(ticket);
  const seat = (
    <span className="col" style={{ gap: 2 }}>
      <span className="row wrap" style={{ gap: 8 }}>
        <span className="fw-b">{ticket.seatLabel}</span>
        <span className={`badge badge-${tone}`}>{label}</span>
      </span>
      {detail && !onReissue ? <span className="t-sm">{detail}</span> : null}
    </span>
  );
  return (
    <li className="card row between wrap" style={{ gap: 10, padding: "10px 14px", minHeight: 56 }}>
      {isExchangeable(ticket) ? (
        <label className="check-row" style={{ alignItems: "center" }}>
          <input className="cb" type="checkbox" checked={isPicked} disabled={isLocked} onChange={onToggle} />
          {seat}
        </label>
      ) : (
        seat
      )}
      {onReissue ? (
        <button className="btn btn-outline btn-lg" type="button" disabled={isLocked} aria-label={`${ticket.seatLabel} 표 다시 뽑기`} onClick={onReissue}>
          다시 뽑기
        </button>
      ) : null}
    </li>
  );
}
