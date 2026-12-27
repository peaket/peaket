// SCR-045 알림 미도달 표(d5 §7.6). 받는 사람과 주문은 서버가 가린 값만 그린다.
// F-06-9-queue: 줄마다 CS 건 열기 상태 글을 보이고, 대기열이 DEAD면 [CS 건 다시 열기]를 둔다.
import {
  channelText,
  csCaseQueueNoteOf,
  csCaseRetryActionFor,
  deliveryActionFor,
  deliveryKindLabel,
  deliveryStatusLabel,
  providerStatusLabel,
  type DeliveryView,
} from '../model/deliveries';
import { kstText } from '../model/live';

interface DeliveryActionsProps {
  role: string;
  /** 다시 보내기를 보내는 중이다 */
  isResending: boolean;
  /** CS 건 다시 열기를 보내는 중인 배송 ID */
  retryingId: string | null;
  onResend: (delivery: DeliveryView) => void;
  onRetryCsCase: (delivery: DeliveryView) => void;
}

export function DeliveryTable({ items, ...actions }: { items: readonly DeliveryView[] } & DeliveryActionsProps) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense">
        <caption className="sr-only">알림 미도달 건. 배송 상태·CS 건 열기 상태·받는 사람(가림)·마지막 시도 시각이고, CS 책임자만 다시 보낼 수 있으며 CS 건을 열지 못한 줄은 CS 담당자가 다시 엽니다</caption>
        <thead>
          <tr>
            <th scope="col">알림</th>
            <th scope="col">채널</th>
            <th scope="col">상태</th>
            <th scope="col">받는 사람</th>
            <th scope="col">마지막 시도</th>
            <th scope="col">다시 보냄</th>
            <th scope="col">동작</th>
          </tr>
        </thead>
        <tbody>
          {items.map((v) => (
            <DeliveryRow key={v.deliveryId} v={v} {...actions} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeliveryRow({ v, role, isResending, retryingId, onResend, onRetryCsCase }: { v: DeliveryView } & DeliveryActionsProps) {
  const action = deliveryActionFor(v, role);
  const reasonId = `resend-reason-${v.deliveryId}`;
  const provider = providerStatusLabel(v.providerStatus);
  const csNote = csCaseQueueNoteOf(v);
  const csAction = csCaseRetryActionFor(v, role);
  const csReasonId = `cs-case-retry-reason-${v.deliveryId}`;
  return (
    <tr>
      <td>
        <span className="fw-b">{deliveryKindLabel(v.kind)}</span> <span className="mono t-xs muted">{v.orderIdMasked}</span>
      </td>
      <td>{channelText(v)}</td>
      <td>
        {deliveryStatusLabel(v.status)}
        <span className="t-xs muted"> · {provider}</span>
        {v.providerResultCode ? <span className="mono t-xs muted"> ({v.providerResultCode})</span> : null}
        {csNote ? <div className="t-xs">{csNote.tone === 'warning' ? <span className="badge badge-warning">{csNote.text}</span> : <span className="muted">{csNote.text}</span>}</div> : null}
      </td>
      <td className="mono t-xs">{v.recipientMasked ?? '—'}</td>
      <td className="t-xs">{kstText(v.lastAttemptAt)}</td>
      <td>{v.resendNo}회</td>
      <td>
        <div className="col" style={{ gap: 2 }}>
          <button className="btn btn-outline btn-sm" type="button" disabled={!action.enabled || isResending} aria-disabled={!action.enabled || undefined} aria-describedby={action.reason ? reasonId : undefined} onClick={() => onResend(v)}>
            다시 보내기
          </button>
          {action.reason ? (
            <span className="t-xs muted" id={reasonId}>
              {action.reason}
            </span>
          ) : null}
          {csAction ? (
            <>
              <button
                className="btn btn-outline btn-sm"
                type="button"
                disabled={!csAction.enabled || retryingId !== null}
                aria-disabled={!csAction.enabled || undefined}
                aria-describedby={csAction.reason ? csReasonId : undefined}
                onClick={() => onRetryCsCase(v)}
              >
                {retryingId === v.deliveryId ? '여는 중…' : 'CS 건 다시 열기'}
              </button>
              {csAction.reason ? (
                <span className="t-xs muted" id={csReasonId}>
                  {csAction.reason}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
