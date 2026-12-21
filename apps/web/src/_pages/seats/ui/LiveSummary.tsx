// 좌석 선택 요약(CMP-025 자리, d5 §5.10 ③⑥⑨). 고른 좌석·금액·남은 한도·선택 남은 시간·홀드 남은 시간과 [결제하기]를 보인다.
// 좌석 클릭만으로 홀드/홀드취소가 끝나며, 홀드가 확정된 뒤에만 [결제하기]로 이동한다.
// 모바일에서는 하단 띠, 데스크톱에서는 우측 사이드바에 놓인다. 선점한 좌석은 카드별로 보이고 각 카드의 X 또는 전체 취소 버튼으로 푼다.
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { BookingNotice, SeatPick } from '../model/booking-machine';

const won = (n: number): string => `₩${n.toLocaleString('ko-KR')}`;

type TimerText = { text: string; ariaLabel: string; tone: 'normal' | 'warning' };

function TimerChip({ timer }: { timer: TimerText }) {
  return (
    <span className={timer.tone === 'warning' ? 'timer is-warning' : 'timer'} role="timer" aria-label={timer.ariaLabel}>
      <i className="ic ic-clock" aria-hidden="true" />
      {timer.text}
    </span>
  );
}

export interface SummaryProps {
  picks: SeatPick[];
  /** 등급 ID → 가격 */
  prices: ReadonlyMap<string, number>;
  limit: number;
  phase: 'selecting' | 'holding' | 'held' | 'amending' | 'paused' | 'saleEnded';
  notice: BookingNotice | null;
  /** 홀드한 좌석(서버가 준 이름·금액) */
  held: { labels: string[]; total: number } | null;
  /** 선점한 좌석 카드(있으면 좌석별 카드와 X를 보인다) */
  heldSeats?: readonly { seatId: string; label: string; tierName?: string; price: number }[];
  /** 예매 세션 남은 시간(선점 전·후 모두 표시) */
  sessionTimer: TimerText | null;
  /** 홀드 남은 시간 */
  holdTimer: TimerText | null;
  checkoutHref: string;
  /** 홀드 남은 시간이 1분 이하다(한 번 낭독한다, d5 §5.10 '1분 전') */
  oneMinute: boolean;
  onRelease(): void;
  /** 카드별 X. 그 좌석만 홀드에서 뺀다 */
  onReleaseSeat?(seatId: string): void;
  onCheckout?(): void;
}

export function noticeText(n: BookingNotice, limit: number): string {
  switch (n.kind) {
    case 'lost':
      return n.suggested.length > 0 ? `이 좌석은 방금 다른 분이 선택했습니다. 가까운 좌석: ${n.suggested.join(', ')}` : '이 좌석은 방금 다른 분이 선택했습니다';
    case 'recent':
      return n.availableAt ? `방금 놓은 좌석은 ${Math.max(1, Math.ceil((Date.parse(n.availableAt) - Date.now()) / 1000))}초 뒤에 다시 고를 수 있습니다` : '방금 놓은 좌석은 잠시 뒤에 다시 고를 수 있습니다';
    case 'limit':
      return `한 공연에서 최대 ${limit}매까지 구매할 수 있습니다`;
    case 'expired':
      return '홀드 시간이 끝나 좌석이 풀렸습니다. 요금은 청구되지 않습니다';
    case 'released':
      return '좌석을 놓았습니다. 방금 놓은 좌석은 30초 뒤에 다시 고를 수 있습니다';
    case 'in-payment':
      return '결제가 진행 중이라 좌석을 놓거나 시간을 늘릴 수 없습니다';
    case 'recent-pick':
      return `방금 놓은 좌석은 ${Math.max(1, Math.ceil((n.until - Date.now()) / 1000))}초 뒤에 다시 고를 수 있습니다`;
    default:
      return '요청을 처리하지 못했습니다. 다시 시도해 주세요';
  }
}

export function LiveSummary({ picks, prices, limit, phase, notice, held, heldSeats = [], sessionTimer, holdTimer, checkoutHref, oneMinute, onRelease, onReleaseSeat, onCheckout }: SummaryProps) {
  const payRef = useRef<HTMLAnchorElement>(null);
  // 홀드가 되면 초점을 [결제하기]로 옮긴다(누른 버튼이 사라져 키보드 사용자가 초점을 잃지 않게)
  useEffect(() => {
    if (phase === 'held') payRef.current?.focus();
  }, [phase]);
  const total = held?.total ?? picks.reduce((n, p) => n + (p.tier ? (prices.get(p.tier) ?? 0) : 0), 0);
  const labels = held?.labels ?? picks.map((p) => p.label);
  const left = Math.max(0, limit - picks.length);
  const blocked = phase === 'paused' ? '판매가 잠시 멈춰 좌석을 잡을 수 없습니다' : phase === 'saleEnded' ? '판매 시간이 끝났습니다' : null;
  const message = notice ? noticeText(notice, limit) : '';
  // 낭독 영역은 미리 두고 글만 바꾼다(글과 함께 새로 끼워 넣으면 읽히지 않을 수 있다)
  const status = notice && notice.kind !== 'limit' ? message : phase === 'held' ? (oneMinute ? '홀드 남은 시간이 1분입니다' : '좌석을 잡았습니다. 시간 안에 결제해 주세요') : '';
  return (
    <div className="card pad col rounded-none lg:rounded-(--r-xl)" style={{ gap: 8 }}>
      <p className="sr-only" role="status">
        {status}
      </p>
      <p className="sr-only" role="alert">
        {notice?.kind === 'limit' ? message : ''}
      </p>
      {sessionTimer || holdTimer ? (
        <div className="row wrap" style={{ justifyContent: 'flex-end', gap: 6 }}>
          {sessionTimer ? <TimerChip timer={sessionTimer} /> : null}
          {holdTimer ? <TimerChip timer={holdTimer} /> : null}
        </div>
      ) : null}
      {notice ? <p className={notice.kind === 'limit' ? 'error-msg' : 't-sm'}>{message}</p> : null}
      {(phase === 'held' || phase === 'amending') && heldSeats.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-label="선점한 좌석">
          {heldSeats.map((seat) => (
            <li className="li" key={seat.seatId} style={{ border: '1px solid var(--border)', borderRadius: 'var(--r-md)', padding: '8px 10px', gap: 8 }}>
              <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                <strong className="t-sm">{seat.label}</strong>
                <span className="t-xs muted num">
                  {[seat.tierName, seat.price > 0 ? won(seat.price) : ''].filter(Boolean).join(' · ')}
                </span>
              </span>
              <button
                className="icon-btn icon-btn-sm"
                type="button"
                aria-label={`${seat.label} 선점 취소`}
                onClick={() => (onReleaseSeat ? onReleaseSeat(seat.seatId) : onRelease())}
              >
                <i className="ic ic-close ic-16" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="row wrap between" style={{ gap: 8 }}>
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          {labels.length > 0 ? (
            <>
              <strong className="t-sm">{labels.join(', ')}</strong>
              <span className="t-sm muted num">
                {total > 0 ? `${won(total)} · ` : ''}
                {held || phase === 'amending' ? `${labels.length}매 홀드` : notice?.kind === 'limit' ? `1인 ${limit}매` : `남은 한도 ${left}매`}
              </span>
            </>
          ) : (
            <span className="t-sm muted">{phase === 'holding' || phase === 'amending' ? '좌석을 잡는 중' : '좌석을 골라 주세요'}</span>
          )}
          {blocked ? (
            <span className="t-xs muted" id="seat-hold-why">
              {blocked}
            </span>
          ) : null}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {phase === 'held' ? (
            <>
              <button className="btn btn-outline btn-sm" type="button" onClick={onRelease}>
                {heldSeats.length > 1 ? '모든 좌석 취소' : '선택 취소'}
              </button>
              <Link ref={payRef} className="btn btn-primary" href={checkoutHref} onClick={() => onCheckout?.()}>
                결제하기
              </Link>
            </>
          ) : phase === 'holding' || phase === 'amending' ? (
            <button className="btn btn-primary" type="button" disabled aria-busy="true">
              좌석을 잡는 중
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
