// SCR-045 알림 미도달 표(d5 §7.6). 받는 사람과 주문은 서버가 가린 값만 그린다.
// F-06-9-queue: 줄마다 CS 건 열기 상태 글을 보이고, 대기열이 DEAD면 [CS 건 다시 열기]를 둔다.
// 역할 때문에 누를 수 없을 때 [다시 보내기]는 그리지 않고, [CS 건 다시 열기]는 꺼진 채 둔다: 열지 못한 줄은 누군가 챙겨야 하기 때문이다(d5 §7.6).
// 까닭은 표 위에 한 번만 있고(blockedActionNotesOf) 꺼진 단추가 그 글을 가리킨다.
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
  /** 휴대폰은 보기만 한다(d5 §3.9) */
  isReadOnly: boolean;
  /** 다시 보내기를 보내는 중이다 */
  isResending: boolean;
  /** CS 건 다시 열기를 보내는 중인 배송 ID */
  retryingId: string | null;
  onResend: (delivery: DeliveryView) => void;
  onRetryCsCase: (delivery: DeliveryView) => void;
}

const canResend = (p: Pick<DeliveryActionsProps, 'role' | 'isReadOnly'>): boolean => !p.isReadOnly && p.role === 'cs_lead';

/** 누를 수 없는 까닭을 모은 글의 ID. 꺼진 단추가 가리킨다 */
export const BLOCKED_NOTES_ID = 'delivery-blocked-notes';

export function DeliveryTable({ items, ...actions }: { items: readonly DeliveryView[] } & DeliveryActionsProps) {
  const hasActions = canResend(actions) || (!actions.isReadOnly && items.some((v) => v.csCaseQueue === 'DEAD'));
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
            {hasActions ? <th scope="col">동작</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((v) => (
            <DeliveryRow key={v.deliveryId} v={v} hasActions={hasActions} {...actions} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeliveryRow({ v, hasActions, ...actions }: { v: DeliveryView; hasActions: boolean } & DeliveryActionsProps) {
  const provider = providerStatusLabel(v.providerStatus);
  const csNote = csCaseQueueNoteOf(v);
  return (
    <tr>
      <td>
        <span className="fw-b">{deliveryKindLabel(v.kind)}</span> <span className="mono t-xs muted">{v.orderIdMasked}</span>
      </td>
      <td>{channelText(v)}</td>
      <td>
        {deliveryStatusLabel(v.status)}
        <span className="t-xs muted"> · {provider}</span>
        {v.providerResultCode ? <span className="t-xs muted"> · 결과 코드 {v.providerResultCode}</span> : null}
        {csNote ? <div className="t-xs">{csNote.tone === 'warning' ? <span className="badge badge-warning">{csNote.text}</span> : <span className="muted">{csNote.text}</span>}</div> : null}
      </td>
      <td className="mono t-xs">{v.recipientMasked ?? '—'}</td>
      <td className="t-xs">{kstText(v.lastAttemptAt)}</td>
      <td>{v.resendNo}회</td>
      {hasActions ? (
        <td>
          <DeliveryActions v={v} {...actions} />
        </td>
      ) : null}
    </tr>
  );
}

function DeliveryActions({ v, role, isReadOnly, isResending, retryingId, onResend, onRetryCsCase }: { v: DeliveryView } & DeliveryActionsProps) {
  const action = canResend({ role, isReadOnly }) ? deliveryActionFor(v, role) : null;
  const reasonId = `resend-reason-${v.deliveryId}`;
  const csAction = isReadOnly ? null : csCaseRetryActionFor(v, role);
  return (
    <div className="col" style={{ gap: 2 }}>
      {action ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={!action.enabled || isResending} aria-disabled={!action.enabled || undefined} aria-describedby={action.reason ? reasonId : undefined} onClick={() => onResend(v)}>
          다시 보내기
        </button>
      ) : null}
      {action?.reason ? (
        <span className="t-xs muted" id={reasonId}>
          {action.reason}
        </span>
      ) : null}
      {csAction ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={csAction.enabled && retryingId !== null} aria-disabled={!csAction.enabled || undefined} aria-describedby={csAction.enabled ? undefined : BLOCKED_NOTES_ID} onClick={() => csAction.enabled && onRetryCsCase(v)}>
          {retryingId === v.deliveryId ? '여는 중…' : 'CS 건 다시 열기'}
        </button>
      ) : null}
    </div>
  );
}
