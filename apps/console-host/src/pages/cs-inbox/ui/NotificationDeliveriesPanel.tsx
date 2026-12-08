// SCR-045 CS 처리함의 '알림 미도달 건' 패널(d5 §7.6, notify §4.10.1, ADR-0389, F-06-9).
// 목록은 listOpsNotificationDeliveries(가린 받는 사람만), [다시 보내기]는 cs_lead만 createOpsNotificationResend로 부른다.
// 사유 대화상자 → 재인증(act OPS_COMMAND) → Idempotency-Key·X-Requested-With·X-Reauth-Token → 202 → 목록 다시 읽기.
// 토큰은 메모리에만 두고 그 요청 하나에 쓰며, 사유 초안은 화면 상태에만 둔다(브라우저 저장소 0).
// F-06-9-queue: 줄마다 CS 건 열기 상태 글을 보이고, 대기열이 DEAD면 [CS 건 다시 열기](cs_agent·cs_lead)를
// createOpsNotificationCsCaseRetry로 부른다(본문 없음, X-Requested-With만, 재인증·멱등 키 없음) → 알림 → 목록 다시 읽기.
import { type KeyboardEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import {
  RESEND_REASON_MAX,
  channelText,
  csCaseQueueNoteOf,
  csCaseRetryActionFor,
  csCaseRetryResultOf,
  deliveryActionFor,
  deliveryKindLabel,
  deliveryListErrorOf,
  deliveryPageOf,
  deliveryStatusLabel,
  providerStatusLabel,
  resendErrorOf,
  resendKeyAfter,
  resendReasonLength,
  type CsCaseRetryResult,
  type DeliveryView,
  type ProblemLike,
} from '../model/deliveries';
import { kstText } from '../model/live';

const ops = () => import('@peaket/api-client/endpoints/ops');
const ALLOWED_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead', 'operator', 'commander']);
const FILTER_STATUSES = ['', 'DEAD', 'EXPIRED', 'FAILED'] as const;
const FILTER_TEXT: Readonly<Record<string, string>> = { '': '미도달(실패·끝남·기한 지남)', DEAD: '끝남(DEAD)', EXPIRED: '기한 지남', FAILED: '실패' };

type ListLoad = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; items: DeliveryView[]; nextCursor: string | null } | { kind: 'error'; text: string };
interface Dialog {
  delivery: DeliveryView;
  reason: string;
  error: string | null;
  busy: boolean;
}

const statusText = (v: string): string => FILTER_TEXT[v] ?? v;

export function NotificationDeliveriesPanel({ role }: { role: string }) {
  const [filter, setFilter] = useState<string>('');
  const [list, setList] = useState<ListLoad>({ kind: 'idle' });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  /** CS 건 다시 열기를 보내는 중인 배송 ID(두 번 누르지 않게) */
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const token = useRef<string | null>(null);
  const key = useRef<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(
    async (status: string, cursor?: string) => {
      if (!ensureConsoleApi() || !opsApiAvailable()) {
        setList({ kind: 'idle' });
        return;
      }
      if (!cursor) setList({ kind: 'loading' });
      try {
        const { listOpsNotificationDeliveries } = await ops();
        const r = await listOpsNotificationDeliveries({ ...(status ? { status: status as never } : {}), limit: 50, ...(cursor ? { cursor } : {}) });
        const page = deliveryPageOf(r.data);
        setList((prev) => (cursor && prev.kind === 'ready' ? { kind: 'ready', items: [...prev.items, ...page.items], nextCursor: page.nextCursor } : { kind: 'ready', ...page }));
      } catch (e) {
        const mapped = deliveryListErrorOf(e as ProblemLike);
        setList({ kind: 'error', text: mapped.text });
      }
    },
    [],
  );

  useEffect(() => {
    if (!ALLOWED_ROLES.has(role)) {
      setList({ kind: 'idle' });
      return;
    }
    void load(filter);
  }, [filter, role, load]);

  if (!ALLOWED_ROLES.has(role)) return null;

  const openDialog = (delivery: DeliveryView) => {
    key.current = crypto.randomUUID();
    setNotice(null);
    setDialog({ delivery, reason: '', error: null, busy: false });
    requestAnimationFrame(() => reasonRef.current?.focus());
  };

  const closeDialog = () => {
    if (dialog?.busy) return;
    setDialog(null);
    key.current = null;
  };

  const send = async (delivery: DeliveryView, reason: string, requestKey: string, reauthToken: string) => {
    const { createOpsNotificationResend } = await ops();
    return createOpsNotificationResend(delivery.deliveryId, { reason }, { headers: { 'Idempotency-Key': requestKey, 'X-Requested-With': 'XMLHttpRequest', 'X-Reauth-Token': reauthToken } as HeadersInit });
  };

  const submit = async (reauthToken?: string) => {
    if (!dialog) return;
    const reason = dialog.reason.trim();
    const length = resendReasonLength(reason);
    if (length < 1 || length > RESEND_REASON_MAX) {
      setDialog({ ...dialog, error: '사유는 1~200자로 적어 주세요' });
      requestAnimationFrame(() => reasonRef.current?.focus());
      return;
    }
    if (!reauthToken) {
      setReauthOpen(true);
      return;
    }
    const requestKey = key.current ?? crypto.randomUUID();
    key.current = requestKey;
    setDialog({ ...dialog, reason, busy: true, error: null });
    setNotice(null);
    try {
      await send(dialog.delivery, reason, requestKey, reauthToken);
      key.current = resendKeyAfter(requestKey, { status: 202 });
      token.current = null;
      setDialog(null);
      setNotice({ tone: 'ok', text: '다시 보내기를 요청했습니다. 결과는 목록의 상태로 확인해 주세요' });
      await load(filter);
    } catch (e) {
      const mapped = resendErrorOf(e as ProblemLike);
      const problemOf = (e ?? {}) as ProblemLike;
      const status = typeof problemOf.status === 'number' ? problemOf.status : 0;
      const type = typeof problemOf.type === 'string' ? problemOf.type.split('/').pop() : undefined;
      key.current = resendKeyAfter(requestKey, { status, ...(type ? { type } : {}) });
      // 재인증 토큰은 한 번 쓰면 끝난다. 다음 시도는 새로 인증한다
      token.current = null;
      setDialog({ ...dialog, reason, busy: false, error: mapped.text });
    }
  };

  const retryCsCase = async (delivery: DeliveryView) => {
    setRetryingId(delivery.deliveryId);
    setNotice(null);
    let outcome: CsCaseRetryResult;
    try {
      const { createOpsNotificationCsCaseRetry } = await ops();
      await createOpsNotificationCsCaseRetry(delivery.deliveryId, { headers: { 'X-Requested-With': 'XMLHttpRequest' } as HeadersInit });
      outcome = csCaseRetryResultOf({ status: 202 });
    } catch (e) {
      outcome = csCaseRetryResultOf(e as ProblemLike);
    } finally {
      setRetryingId(null);
    }
    setNotice({ tone: outcome.reload ? 'ok' : 'bad', text: outcome.text });
    if (outcome.reload) await load(filter);
  };

  const items = list.kind === 'ready' ? list.items : [];

  return (
    <section className="widget" aria-labelledby="h-deliveries">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-deliveries">
          알림 미도달 건
        </h2>
        <span className="t-xs muted">예매 확정 알림이 끝내 닿지 않은 배송입니다. 다시 보내기는 CS 책임자(cs_lead)가 사유를 적어 합니다.</span>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
          <label className="field" style={{ maxWidth: 260 }}>
            <span className="field-label">배송 상태</span>
            <select className="input" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {FILTER_STATUSES.map((s) => (
                <option key={s || 'ALL'} value={s}>
                  {statusText(s)}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void load(filter)}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>

        {notice ? (
          <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
            <div className="banner-body">{notice.text}</div>
          </div>
        ) : null}
        {list.kind === 'loading' ? <p className="t-sm muted">불러오는 중…</p> : null}
        {list.kind === 'error' ? (
          <p className="t-sm" role="alert">
            {list.text}
          </p>
        ) : null}
        {list.kind === 'ready' && items.length === 0 ? (
          <div className="state" role="status">
            <h3 className="t-lg">미도달 알림이 없습니다</h3>
          </div>
        ) : null}
        {items.length > 0 ? (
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
                {items.map((v) => {
                  const action = deliveryActionFor(v, role);
                  const reasonId = `resend-reason-${v.deliveryId}`;
                  const provider = providerStatusLabel(v.providerStatus);
                  const csNote = csCaseQueueNoteOf(v);
                  const csAction = csCaseRetryActionFor(v, role);
                  const csReasonId = `cs-case-retry-reason-${v.deliveryId}`;
                  return (
                    <tr key={v.deliveryId}>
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
                          <button className="btn btn-outline btn-sm" type="button" disabled={!action.enabled || dialog?.busy} aria-disabled={!action.enabled || undefined} aria-describedby={action.reason ? reasonId : undefined} onClick={() => openDialog(v)}>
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
                                onClick={() => void retryCsCase(v)}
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
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        {list.kind === 'ready' && list.nextCursor ? (
          <button className="btn btn-outline" type="button" onClick={() => void load(filter, list.nextCursor ?? undefined)}>
            더 보기
          </button>
        ) : null}
      </div>

      {dialog ? (
        <ResendDialog
          dialog={dialog}
          reasonRef={reasonRef}
          onSubmit={() => void submit(token.current ?? undefined)}
          onCancel={closeDialog}
          onReason={(reason) => setDialog({ ...dialog, reason, error: null })}
          onReauth={() => setReauthOpen(true)}
        />
      ) : null}
      <ReauthDialog
        open={reauthOpen}
        act="OPS_COMMAND"
        title="알림 다시 보내기"
        description="알림을 다시 보내는 일은 CS 책임자의 재인증이 필요합니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={(reauthToken) => {
          token.current = reauthToken;
          setReauthOpen(false);
          void submit(reauthToken);
        }}
        onClose={() => setReauthOpen(false)}
      />
    </section>
  );
}

function ResendDialog(p: {
  dialog: Dialog;
  reasonRef: RefObject<HTMLTextAreaElement | null>;
  onSubmit(): void;
  onCancel(): void;
  onReason(reason: string): void;
  onReauth(): void;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      p.onCancel();
    }
  };
  const length = resendReasonLength(p.dialog.reason);
  return (
    <div className="widget" role="dialog" aria-modal="true" aria-labelledby="h-resend" aria-describedby="d-resend" onKeyDown={onKeyDown}>
      <div className="widget-body col" style={{ gap: 10 }}>
        <h3 className="t-sm fw-b" id="h-resend">
          알림을 다시 보낼까요?
        </h3>
        <p className="t-sm" id="d-resend">
          {deliveryKindLabel(p.dialog.delivery.kind)} · {channelText(p.dialog.delivery)} · 받는 사람 {p.dialog.delivery.recipientMasked ?? '—'}. 같은 배송은 3회, 같은 주문은 하루 3회까지 다시 보낼 수 있습니다.
        </p>
        <label className="field">
          <span className="field-label">사유(필수, 1~200자)</span>
          <textarea className="input" ref={p.reasonRef} rows={3} value={p.dialog.reason} onChange={(e) => p.onReason(e.target.value)} aria-invalid={p.dialog.error ? 'true' : undefined} autoComplete="off" />
          <span className="t-xs muted">{length}/{RESEND_REASON_MAX}</span>
        </label>
        {p.dialog.error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {p.dialog.error}
            {p.dialog.error.includes('다시 인증') ? (
              <>
                {' '}
                <button className="link" type="button" onClick={p.onReauth}>
                  다시 인증하기
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" type="button" disabled={p.dialog.busy} onClick={p.onSubmit}>
            {p.dialog.busy ? '보내는 중…' : '다시 보내기'}
          </button>
          <button className="btn btn-outline" type="button" disabled={p.dialog.busy} onClick={p.onCancel}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
