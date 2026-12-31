'use client';
// SCR-038 ① 같은 예매의 표에서 취소할 표를 고른다(ADR-0672). 한 장뿐이면 부르지 않는다.
import Link from 'next/link';
import type { CancelTarget } from '../model/cancel-tickets';

const won = (n: number) => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;

interface TicketPickerProps {
  targets: readonly CancelTarget[];
  selected: ReadonlySet<string>;
  /** 다시 로그인한 뒤에는 확인한 표를 바꿀 수 없다 */
  locked: boolean;
  onChange: (next: ReadonlySet<string>) => void;
}

export function TicketPicker({ targets, selected, locked, onChange }: TicketPickerProps) {
  const toggle = (ticketId: string) => {
    const next = new Set(selected);
    if (!next.delete(ticketId)) next.add(ticketId);
    onChange(next);
  };
  return (
    <fieldset className="card col gap-3 p-4 md:px-5 md:py-[18px]" disabled={locked}>
      <legend className="sr-only">취소할 티켓</legend>
      <div className="col gap-1">
        <h2 className="t-md fw-b lg:text-lg">취소할 티켓</h2>
        <p className="t-xs muted">취소할 좌석만 고를 수 있습니다. 여러 장을 골라도 다시 로그인은 한 번입니다</p>
      </div>
      <ul className="col gap-1">
        {targets.map(({ ticketId, seatLabel, quote, blocked, isTransferPending }, i) => (
          <li className="col gap-0.5" key={ticketId}>
            <label className="check-row" htmlFor={`tc-${ticketId}`}>
              <input
                className="cb"
                id={`tc-${ticketId}`}
                type="checkbox"
                checked={selected.has(ticketId)}
                disabled={quote === null}
                aria-describedby={`tc-${ticketId}-note`}
                onChange={() => toggle(ticketId)}
              />
              {seatLabel || `티켓 ${i + 1}`}
            </label>
            <p className="t-xs muted pl-8" id={`tc-${ticketId}-note`}>
              {quote ? `환급 예상액 ${won(quote.refundAmount)}` : blocked}
            </p>
            {isTransferPending ? <TransferRequestLink ticketId={ticketId} seatLabel={seatLabel} className="ml-8" /> : null}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** 취소를 막은 양도 요청을 보고 철회하는 화면으로 간다 */
export function TransferRequestLink({ ticketId, seatLabel, className = '' }: { ticketId: string; seatLabel: string; className?: string }) {
  return (
    <Link className={`link-more self-start ${className}`} href={`/my/tickets/${encodeURIComponent(ticketId)}/transfer`} aria-label={`${seatLabel || '이 티켓'} 양도 요청 보기`}>
      요청 보기
      <i className="ic ic-chevron-right" aria-hidden="true" />
    </Link>
  );
}
