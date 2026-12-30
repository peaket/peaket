'use client';
// SCR-038 ⑥ 202 결과 카드(d5 §5.20, ADR-0672). 취소 POST가 끝난 뒤에만 그리므로 첫 묶음에서 빼고 늦게 싣는다(frontend §5.8).
// 표마다 결과나 거절된 까닭을 보이고, 다시 할 수 있는 표가 있으면 그 표만 골라 이어 간다.
import Link from 'next/link';
import { Button } from '@peaket/ds/Button';
import { NoticeBanner } from '@peaket/ds/NoticeBanner';
import { retryableIdsOf, type TicketResult } from '../model/cancel-tickets';
import type { ResultView } from '../model/view';

const won = (n: number) => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;

const META: Readonly<Record<ResultView['kind'], { badge: string; tone: string; title: string }>> = {
  refunded: { badge: '환급 완료', tone: 'badge-success', title: '환급을 마쳤습니다' },
  deferred: { badge: '환급 보류', tone: 'badge-warning', title: '입장 기록 마감 뒤 환급합니다' },
  'pending-account': { badge: '환급 대기', tone: 'badge-warning', title: '환불받을 계좌가 필요합니다' },
  pending: { badge: '환급 지연', tone: 'badge-warning', title: '환급이 지연되고 있습니다' },
};

interface ResultCardProps {
  results: readonly TicketResult[];
  accountUsed: boolean;
  onRetry: (ticketIds: readonly string[]) => void;
}

export function ResultCard({ results, accountUsed, onRetry }: ResultCardProps) {
  const retryable = retryableIdsOf(results);
  return (
    <section className="card col gap-3.5 p-4 md:px-5 md:py-[18px]" aria-labelledby="h-result">
      <h2 className="t-md fw-b lg:text-lg" id="h-result">
        취소 결과
      </h2>
      <ul className="col gap-3.5">
        {results.map((r) => (
          <li className="col gap-2" key={r.ticketId}>
            {r.result ? <Cancelled seatLabel={r.seatLabel} result={r.result} accountUsed={accountUsed} /> : <NotCancelled ticketId={r.ticketId} seatLabel={r.seatLabel} error={r.error} />}
          </li>
        ))}
      </ul>
      {retryable.length > 0 ? (
        <Button variant="secondary" onClick={() => onRetry(retryable)}>
          취소하지 못한 {retryable.length}장 다시 취소하기
        </Button>
      ) : null}
      <Link className="link-more" href="/my/orders">
        예매·주문 내역에서 진행 상태 보기
        <i className="ic ic-chevron-right" aria-hidden="true" />
      </Link>
    </section>
  );
}

interface CancelledProps {
  seatLabel: string;
  result: ResultView;
  accountUsed: boolean;
}

function Cancelled({ seatLabel, result, accountUsed }: CancelledProps) {
  const meta = META[result.kind];
  return (
    <>
      <div className="row between gap-2">
        <p className="t-sm fw-b">{seatLabel || '티켓'}</p>
        <span className={`badge ${meta.tone}`}>{meta.badge}</span>
      </div>
      <p className="t-sm">{meta.title}</p>
      <dl className="kv">
        <dt>환급액</dt>
        <dd className="num">{won(result.refundAmount)}</dd>
        <dt>환급 수단</dt>
        <dd>{accountUsed ? '입력한 환불 계좌' : '원결제 수단'}</dd>
      </dl>
      {result.kind === 'pending-account' ? (
        <NoticeBanner tone="info" role={null}>
          환불받을 계좌를 입력하면 환급을 이어서 처리합니다
          <Link className="link-more" href={`/my/refunds/${encodeURIComponent(result.cancellationId)}/account`}>
            환불 계좌 입력하기
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        </NoticeBanner>
      ) : null}
      {result.kind === 'pending' ? (
        <NoticeBanner tone="warning" role="status">
          결제사 응답이 늦어 환급 요청을 자동으로 다시 보내고 있습니다. 따로 하실 일은 없습니다
        </NoticeBanner>
      ) : null}
      {result.kind === 'deferred' ? (
        <NoticeBanner tone="info" role={null}>
          입장 기록 마감 뒤 입장하지 않은 것이 확인되면 환급합니다
        </NoticeBanner>
      ) : null}
    </>
  );
}

type NotCancelledProps = Pick<TicketResult, 'ticketId' | 'seatLabel' | 'error'>;

function NotCancelled({ ticketId, seatLabel, error }: NotCancelledProps) {
  return (
    <>
      <div className="row between gap-2">
        <p className="t-sm fw-b">{seatLabel || '티켓'}</p>
        <span className="badge badge-danger">취소하지 못함</span>
      </div>
      <p className="t-sm">{error?.text}</p>
      {error?.kind === 'transfer' ? (
        <Link className="link" href={`/my/tickets/${encodeURIComponent(ticketId)}/transfer`}>
          요청 보기
        </Link>
      ) : null}
    </>
  );
}
