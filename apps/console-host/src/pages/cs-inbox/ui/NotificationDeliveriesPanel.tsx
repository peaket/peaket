// SCR-045 CS 처리함의 '알림 미도달 건' 패널(d5 §7.6, notify §4.10.1, ADR-0389, F-06-9).
// 목록은 listOpsNotificationDeliveries(가린 받는 사람만)로 읽는다. [다시 보내기]는 model/use-delivery-resend.ts, [CS 건 다시 열기]는 model/use-cs-case-retry.ts가 보낸다.
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { useLayout } from '@/shared/lib/layout';
import { deliveriesChanged, deliveriesQuery } from '../model/case-queries';
import { blockedActionNotesOf, deliveryListErrorOf, type ProblemLike } from '../model/deliveries';
import type { DeskNotice } from '../model/use-case-desk';
import { useCsCaseRetry } from '../model/use-cs-case-retry';
import { useDeliveryResend } from '../model/use-delivery-resend';
import { BLOCKED_NOTES_ID, DeliveryTable } from './DeliveryTable';
import { DeskNoticeBanner } from './DeskNoticeBanner';
import { ResendDialog } from './ResendDialog';

const ALLOWED_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead', 'operator', 'commander']);
const FILTER_STATUSES = ['', 'DEAD', 'EXPIRED', 'FAILED'] as const;
const FILTER_TEXT: Readonly<Record<string, string>> = { '': '닿지 않은 배송 모두', DEAD: '최종 실패', EXPIRED: '기한 지남', FAILED: '실패' };

const statusText = (v: string): string => FILTER_TEXT[v] ?? v;

export function NotificationDeliveriesPanel({ role }: { role: string }) {
  const [filter, setFilter] = useState<string>('');
  const client = useQueryClient();
  const isPhone = useLayout() === 'phone';
  const list = useInfiniteQuery({ ...deliveriesQuery(filter), enabled: ALLOWED_ROLES.has(role) && opsApiAvailable() });
  const load = () => deliveriesChanged(client);
  /** 두 보내기의 결과. 하나를 새로 시작하면 앞의 알림을 지운다 */
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const resend = useDeliveryResend({ load, setNotice });
  const { retryingId, retryCsCase } = useCsCaseRetry({ load, setNotice });

  if (!ALLOWED_ROLES.has(role)) return null;

  const items = list.data ?? [];
  const blockedNotes = items.length > 0 ? blockedActionNotesOf({ role, isPhone, hasDeadQueue: items.some((v) => v.csCaseQueue === 'DEAD') }) : [];

  return (
    <section className="widget" aria-labelledby="h-deliveries">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-deliveries">
          알림 미도달 건
        </h2>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <p className="t-sm muted">예매 확정 알림이 끝내 닿지 않은 배송입니다. 다시 보내면 결과가 이 목록에 다시 나타납니다.</p>
        <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
          <label className="field" style={{ maxWidth: 260 }}>
            <span className="label">배송 상태</span>
            <select className="input input-sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {FILTER_STATUSES.map((s) => (
                <option key={s || 'ALL'} value={s}>
                  {statusText(s)}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-outline" type="button" onClick={() => void load()}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>

        {notice ? <DeskNoticeBanner notice={notice} /> : null}
        {list.isLoading ? <p className="t-sm muted">불러오는 중…</p> : null}
        {list.error ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">
              {deliveryListErrorOf(list.error as ProblemLike).text}{' '}
              <button className="btn btn-outline btn-sm" type="button" onClick={() => void list.refetch()}>
                다시 시도
              </button>
            </div>
          </div>
        ) : null}
        {list.data && items.length === 0 ? (
          <div className="state" role="status">
            <h3 className="t-lg">미도달 알림이 없습니다</h3>
          </div>
        ) : null}
        {blockedNotes.length > 0 ? (
          <div className="col" id={BLOCKED_NOTES_ID} role="note" style={{ gap: 4 }}>
            {blockedNotes.map((note) => (
              <p key={note} className="t-sm muted">
                {note}
              </p>
            ))}
          </div>
        ) : null}
        {items.length > 0 ? (
          <DeliveryTable items={items} role={role} isReadOnly={isPhone} isResending={resend.draft?.busy === true} retryingId={retryingId} onResend={resend.open} onRetryCsCase={(delivery) => void retryCsCase(delivery)} />
        ) : null}
        {list.hasNextPage ? (
          <button className="btn btn-outline" type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage({ cancelRefetch: false })}>
            더 보기
          </button>
        ) : null}
      </div>

      {resend.draft ? (
        <ResendDialog draft={resend.draft} reasonRef={resend.reasonRef} onSubmit={resend.submit} onCancel={resend.isReauthOpen ? () => undefined : resend.close} onReason={resend.setReason} onReauth={resend.openReauth} />
      ) : null}
      <ReauthDialog
        open={resend.isReauthOpen}
        act="OPS_COMMAND"
        title="알림 다시 보내기"
        description="알림을 다시 보내는 일은 CS 책임자의 재인증이 필요합니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onDone={resend.submitWithToken}
        onClose={resend.closeReauth}
      />
    </section>
  );
}
