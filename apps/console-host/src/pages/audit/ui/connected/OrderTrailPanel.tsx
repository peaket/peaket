// SCR-031 '주문 이력' 탭: 예매번호나 주문 ID로 그 주문이 겪은 일을 시각 차례로 다시 본다(control-tower §7, ADR-0679).
// 같은 좌석을 잡았던 다른 사람도 함께 보여 '누가 먼저 잡았나'를 한 줄에서 견준다. 이름과 연락처는 서버가 주지 않는다.
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OpsOrderTrail } from '@peaket/api-client/model';
import { orderStatusLabel } from '@/entities/order';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { failureOf } from '@/shared/api/ops-read';
import { kstExact } from '@/shared/lib/kst';
import { orderTrailQuery } from '../../model/audit-queries';
import { orderRefOf, trailLinesOf, type TrailLine } from '../../model/order-trail';

function Who({ line }: { line: TrailLine }) {
  if (line.who === 'SYSTEM') return <span className="muted">시스템</span>;
  if (line.who === 'ADMIN') return <StaffName accountId={line.actorId} />;
  if (line.who === 'FAN') return <>예매한 사람</>;
  return <>다른 사람{line.actorId ? ` …${line.actorId.slice(-6)}` : '(매표소)'}</>;
}

function Summary({ order }: { order: OpsOrderTrail['order'] }) {
  return (
    <dl className="cmd-kv">
      <dt>예매번호</dt>
      <dd>{order.bookingNo ?? '번호가 없는 옛 주문'}</dd>
      <dt>주문 ID</dt>
      <dd>{order.orderId}</dd>
      <dt>회차</dt>
      <dd>
        <EventName eventId={order.eventId} />
      </dd>
      <dt>지금 상태</dt>
      <dd>{orderStatusLabel(order.status)}</dd>
      <dt>금액</dt>
      <dd>{order.amount.toLocaleString('ko-KR')}원</dd>
      <dt>좌석</dt>
      <dd>{order.seats.map((s) => [s.seatLabel ?? `좌석 …${s.seatId.slice(-6)}`, s.tierName].filter(Boolean).join(' · ')).join(', ')}</dd>
      <dt>예매한 계정</dt>
      <dd>{order.accountId}</dd>
    </dl>
  );
}

function Timeline({ trail }: { trail: OpsOrderTrail }) {
  const lines = trailLinesOf(trail);
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense" style={{ minWidth: 720 }}>
        <caption className="sr-only">이 주문이 겪은 일. 오래된 것부터 보입니다</caption>
        <thead>
          <tr>
            <th scope="col">시각</th>
            <th scope="col">무슨 일</th>
            <th scope="col">자세히</th>
            <th scope="col">누가</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key}>
              <td className="cmd-nowrap">{kstExact(line.occurredAt)}</td>
              <td>{line.what}</td>
              <td>{line.detail || '—'}</td>
              <td className="cmd-nowrap">
                <Who line={line} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface OrderTrailPanelProps {
  /** 찾은 번호. 탭을 다녀와도 남게 화면이 든다 */
  orderRef: string | null;
  onOrderRef(orderRef: string): void;
}

export function OrderTrailPanel({ orderRef, onOrderRef }: OrderTrailPanelProps) {
  const [typed, setTyped] = useState(orderRef ?? '');
  const [isBadRef, setBadRef] = useState(false);
  const read = useQuery({ ...orderTrailQuery(orderRef ?? ''), enabled: orderRef !== null });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const ref = orderRefOf(typed);
    setBadRef(ref === null);
    if (ref === null) return;
    if (ref === orderRef) void read.refetch();
    else onOrderRef(ref);
  };
  const isMissing = read.isLoadingError && failureOf(read.error).status === 404;

  return (
    <section className="widget" aria-labelledby="audit-order-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-order-h">
          주문 이력
        </h2>
      </div>
      <div className="widget-body">
        <p className="t-sm">주문 하나가 언제 어떤 일을 겪었는지 봅니다. 같은 좌석을 먼저 잡았던 다른 사람도 함께 보입니다.</p>
        <form className="cmd-filter" role="search" onSubmit={submit}>
          <label className="field">
            <span className="label">예매번호나 주문 ID</span>
            <input className="input" type="search" value={typed} aria-invalid={isBadRef} aria-describedby={isBadRef ? 'order-ref-e' : undefined} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button className="btn btn-primary" type="submit">
            이력 찾기
          </button>
        </form>
        {isBadRef ? (
          <p className="error-msg" id="order-ref-e" role="alert">
            예매번호는 숫자 13자리입니다. 예매 확인 문자나 고객 조회 화면에서 확인해 주세요
          </p>
        ) : null}
        {read.isLoading ? (
          <p className="t-sm muted" role="status">
            주문 이력을 찾는 중…
          </p>
        ) : null}
        {isMissing ? (
          <div className="state" role="status">
            <h3 className="t-md">그 번호의 주문이 없습니다</h3>
            <p className="t-sm muted">번호를 다시 확인해 주세요. 굿즈 주문과 매표소 판매는 여기서 찾지 못합니다.</p>
          </div>
        ) : null}
        {read.isLoadingError && !isMissing ? (
          <div className="banner banner-danger" role="alert">
            <div className="banner-body">주문 이력을 읽지 못했습니다</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
              다시 시도
            </button>
          </div>
        ) : null}
        {read.data ? (
          <>
            <Summary order={read.data.order} />
            <Timeline trail={read.data} />
          </>
        ) : null}
      </div>
    </section>
  );
}
