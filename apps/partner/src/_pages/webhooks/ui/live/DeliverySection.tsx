'use client';
// SCR-025 고른 주소로 보낸 이벤트와 재시도, 다시 보내기(openapi listPartnerWebhookDeliveries·createPartnerWebhookDeliveryRedelivery)
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAdminGate } from '@/features/admin-only';
import { redeliverWebhook, type WebhookDelivery } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard, RefreshError } from '@/shared/ui/Async';
import { deliveryResult, deliveryView, deliveryWhen, eventTypeLabel } from '../../model/live';
import type { SetWebhookNotice } from '../../model/notice';
import { deliveriesChanged, deliveriesQuery } from '../../model/queries';
import { adminButton } from './member-gate';

type DeliveryFilter = 'all' | 'RETRYING' | 'DEAD' | 'SUCCEEDED';

const DELIVERY_FILTERS: readonly { value: DeliveryFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'RETRYING', label: '재시도 중' },
  { value: 'DEAD', label: 'DLQ' },
  { value: 'SUCCEEDED', label: '성공' },
];

/** 꺼져 있어 다시 보낼 수 없는 까닭의 id */
const OFF_WHY = 'wh-off-why';

/** 응답 코드가 이보다 크거나 같으면 받는 서버가 거절한 것이다 */
const HTTP_ERROR_FROM = 400;

export interface DeliverySectionProps {
  /** null이면 그리지 않는다. 새 주소를 등록하는 동안에도 고른 거르기를 기억하게 부품은 화면에 남긴다 */
  endpointId: string | null;
  /** 꺼진 주소로는 다시 보내지 않는다 */
  isEndpointOff: boolean;
  setNotice: SetWebhookNotice;
}

export function DeliverySection({ endpointId, isEndpointOff, setNotice }: DeliverySectionProps) {
  const { isMember, noteRefusal } = useAdminGate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<DeliveryFilter>('all');
  const [redelivering, setRedelivering] = useState<string | null>(null);
  const ofThisEndpoint = deliveriesQuery(endpointId ?? '', filter);
  const deliveries = asyncReadOf(useQuery({ ...ofThisEndpoint, enabled: endpointId !== null }));

  async function redeliver(d: WebhookDelivery) {
    if (endpointId === null) return;
    setRedelivering(d.deliveryId);
    setNotice(null);
    try {
      await redeliverWebhook(d.deliveryId);
      setNotice({ endpointId, kind: 'ok', text: '같은 webhook-id로 다시 보냅니다.' });
      deliveriesChanged(queryClient, endpointId);
    } catch (e) {
      noteRefusal(e);
      setNotice({ endpointId, kind: 'error', text: problemMessage(e, '다시 보내지 못했습니다.') });
    } finally {
      setRedelivering(null);
    }
  }

  if (endpointId === null) return null;
  return (
    <section className="col" style={{ gap: 12 }} aria-labelledby="h-log">
      <div className="section-title">
        <h2 id="h-log">보낸 이벤트와 재시도</h2>
        <span className="t-sm muted max-md:text-xs">최근 50건</span>
      </div>
      <p className="t-sm muted">
        받는 서버가 실패로 응답하면 1분·5분·30분·2시간·6시간·12시간 뒤에 자동으로 다시 보냅니다. 끝내 받지 못한 이벤트는 DLQ(실패 보관함)로 옮깁니다. DLQ와 성공한 이벤트는 여기서 다시 보낼 수
        있습니다.
      </p>
      {isEndpointOff ? (
        <p className="t-sm tx-warning" id={OFF_WHY}>
          보내기를 멈춘 동안에는 다시 보낼 수 없습니다. 다시 켠 뒤에 보내세요
        </p>
      ) : null}
      <div className="row wrap" style={{ gap: 8 }} role="group" aria-label="발송 상태로 거르기">
        {DELIVERY_FILTERS.map((f) => (
          <button key={f.value} className={filter === f.value ? 'chip is-selected' : 'chip'} type="button" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
      {deliveries.status === 'loading' ? <LoadingCard label="발송 기록을 불러오는 중입니다" /> : null}
      {deliveries.status === 'error' ? <ErrorCard error={deliveries.error} onRetry={deliveries.reload} fallback="발송 기록을 불러오지 못했습니다" /> : null}
      <RefreshError read={deliveries} title="발송 기록을 다시 불러오지 못했습니다" />
      {deliveries.status === 'ready' ? <DeliveryTable rows={deliveries.data.items} isMember={isMember} isEndpointOff={isEndpointOff} onRedeliver={(d) => void redeliver(d)} busy={redelivering} /> : null}
    </section>
  );
}

interface DeliveryTableProps {
  rows: WebhookDelivery[];
  isMember: boolean;
  isEndpointOff: boolean;
  onRedeliver: (d: WebhookDelivery) => void;
  busy: string | null;
}

function DeliveryTable({ rows, isMember, isEndpointOff, onRedeliver, busy }: DeliveryTableProps) {
  const redeliverButton = (d: WebhookDelivery) =>
    isEndpointOff && !isMember ? ({ 'aria-disabled': true, 'aria-describedby': OFF_WHY } as const) : adminButton(isMember, () => onRedeliver(d), busy === d.deliveryId);
  if (rows.length === 0) return <EmptyCard title="보낸 이벤트가 없습니다" />;
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="보낸 이벤트와 재시도 표" tabIndex={0}>
      <table className="table dense" style={{ minWidth: 760 }}>
        <caption className="sr-only">웹훅 발송 기록: 사건, 응답, 시도 횟수, 시각, 상태</caption>
        <thead>
          <tr>
            <th scope="col">사건</th>
            <th scope="col">응답</th>
            <th scope="col" className="r">
              시도
            </th>
            <th scope="col">시각(KST)</th>
            <th scope="col">상태</th>
            <th scope="col">
              <span className="sr-only">다시 보내기</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const view = deliveryView(d);
            return (
              <tr key={d.deliveryId}>
                <td>
                  <div className="col" style={{ gap: 2 }}>
                    <span className="fw-m">{eventTypeLabel(d.eventType)}</span>
                    <span className="t-xs muted mono">{d.webhookId}</span>
                  </div>
                </td>
                <td className={d.lastHttpStatus && d.lastHttpStatus >= HTTP_ERROR_FROM ? 'tx-danger' : undefined}>{deliveryResult(d)}</td>
                <td className="r">{d.attemptCount}</td>
                <td className="num">{deliveryWhen(d)}</td>
                <td>
                  <span className={view.badge}>{view.label}</span>
                </td>
                <td>
                  {view.canRedeliver ? (
                    <button className="btn btn-outline btn-sm max-md:hidden" type="button" {...redeliverButton(d)}>
                      다시 보내기
                    </button>
                  ) : d.nextAttemptAt ? (
                    <span className="t-xs muted">자동으로 다시 보냅니다</span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
