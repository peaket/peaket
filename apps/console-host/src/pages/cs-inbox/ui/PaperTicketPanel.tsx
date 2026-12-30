// SCR-045 종이 표 접수(ADR-0691, d5 §7.6 '종이 표 접수'). 매표소에서 표를 산 사람은 계정이 없어 표 번호와 카드 영수증으로 확인한다.
import { useLayout } from '@/shared/lib/layout';
import { CLAIM_LABELS, paperTicketStateTexts } from '../model/paper-ticket';
import { usePaperTicket } from '../model/use-paper-ticket';
import { kstText } from '../model/live';
import { DeskNoticeBanner } from './DeskNoticeBanner';

/** 휴대폰은 보기만 하는 화면이라 접수를 두지 않는다(d5 §3.9) */
export function PaperTicketPanel({ role }: { role: string }) {
  const isPhone = useLayout() === 'phone';
  return isPhone || (role !== 'cs_agent' && role !== 'cs_lead') ? null : <PaperTicketForm />;
}

function PaperTicketForm() {
  const { ticketId, setTicketId, ticket, receipt, setReceipt, notice, isBusy, look, claim } = usePaperTicket();
  return (
    <section className="widget" aria-labelledby="h-paper-ticket">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-paper-ticket">
          종이 표 접수
        </h2>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <p className="t-sm muted">매표소에서 표를 산 분의 연기 환불과 회차 취소 배상을 받습니다. 종이 표의 번호와 카드 영수증을 확인합니다.</p>
        <form
          className="row wrap"
          style={{ gap: 8, alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            look();
          }}
        >
          <label className="field grow">
            <span className="label">표 번호</span>
            <input className="input" value={ticketId} maxLength={64} autoComplete="off" onChange={(e) => setTicketId(e.target.value)} />
          </label>
          <button className="btn btn-outline" type="submit" disabled={isBusy}>
            표 찾기
          </button>
        </form>
        {notice ? <DeskNoticeBanner notice={notice} /> : null}
        {ticket ? (
          <>
            <dl className="kv">
              <dt>좌석</dt>
              <dd>
                {ticket.seatLabel} · {ticket.tierName}
              </dd>
              <dt>함께 산 표</dt>
              <dd>{ticket.ticketsInSale}장</dd>
              <dt>상태</dt>
              <dd>{paperTicketStateTexts(ticket).join('. ')}.</dd>
              {ticket.refundWindowClosesAt ? (
                <>
                  <dt>환급 신청 마감</dt>
                  <dd>{kstText(ticket.refundWindowClosesAt)}</dd>
                </>
              ) : null}
            </dl>
            {ticket.claims.length > 0 ? (
              <>
                <div className="row wrap" style={{ gap: 8 }}>
                  <label className="field">
                    <span className="label">영수증의 결제 금액</span>
                    <input className="input" inputMode="numeric" value={receipt.amount} autoComplete="off" onChange={(e) => setReceipt({ ...receipt, amount: e.target.value })} />
                  </label>
                  <label className="field">
                    <span className="label">영수증의 결제 시각</span>
                    <input className="input" type="datetime-local" value={receipt.paidAt} onChange={(e) => setReceipt({ ...receipt, paidAt: e.target.value })} />
                  </label>
                </div>
                {ticket.claims.includes('POSTPONEMENT_REFUND') ? <p className="t-sm muted">환불하면 함께 산 표 {ticket.ticketsInSale}장이 모두 무효가 되고 되돌릴 수 없습니다.</p> : null}
                <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                  {ticket.claims.map((kind) => (
                    <button key={kind} className="btn btn-primary" type="button" disabled={isBusy} onClick={() => claim(kind)}>
                      {CLAIM_LABELS[kind]}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
