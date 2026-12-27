// SCR-045 CS 처리함의 '알림 미도달 건' 패널(d5 §7.6, notify §4.10.1, ADR-0389, F-06-9).
// 목록은 listOpsNotificationDeliveries(가린 받는 사람만)로 읽는다. [다시 보내기]는 model/use-delivery-resend.ts, [CS 건 다시 열기]는 model/use-cs-case-retry.ts가 보낸다.
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { deliveriesChanged, deliveriesQuery } from '../model/case-queries';
import { deliveryListErrorOf, type ProblemLike } from '../model/deliveries';
import type { DeskNotice } from '../model/use-case-desk';
import { useCsCaseRetry } from '../model/use-cs-case-retry';
import { useDeliveryResend } from '../model/use-delivery-resend';
import { DeliveryTable } from './DeliveryTable';
import { ResendDialog } from './ResendDialog';

const ALLOWED_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead', 'operator', 'commander']);
const FILTER_STATUSES = ['', 'DEAD', 'EXPIRED', 'FAILED'] as const;
const FILTER_TEXT: Readonly<Record<string, string>> = { '': '미도달(실패·끝남·기한 지남)', DEAD: '끝남(DEAD)', EXPIRED: '기한 지남', FAILED: '실패' };

const statusText = (v: string): string => FILTER_TEXT[v] ?? v;

export function NotificationDeliveriesPanel({ role }: { role: string }) {
  const [filter, setFilter] = useState<string>('');
  const client = useQueryClient();
  const list = useInfiniteQuery({ ...deliveriesQuery(filter), enabled: ALLOWED_ROLES.has(role) && opsApiAvailable() });
  const load = () => deliveriesChanged(client);
  /** 두 보내기의 결과. 하나를 새로 시작하면 앞의 알림을 지운다 */
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const resend = useDeliveryResend({ load, setNotice });
  const { retryingId, retryCsCase } = useCsCaseRetry({ load, setNotice });

  if (!ALLOWED_ROLES.has(role)) return null;

  const items = list.data ?? [];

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
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void load()}>
            <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
          </button>
        </div>

        {notice ? (
          <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
            <div className="banner-body">{notice.text}</div>
          </div>
        ) : null}
        {list.isLoading ? <p className="t-sm muted">불러오는 중…</p> : null}
        {list.error ? (
          <p className="t-sm" role="alert">
            {deliveryListErrorOf(list.error as ProblemLike).text}
          </p>
        ) : null}
        {list.data && items.length === 0 ? (
          <div className="state" role="status">
            <h3 className="t-lg">미도달 알림이 없습니다</h3>
          </div>
        ) : null}
        {items.length > 0 ? (
          <DeliveryTable items={items} role={role} isResending={resend.draft?.busy === true} retryingId={retryingId} onResend={resend.open} onRetryCsCase={(delivery) => void retryCsCase(delivery)} />
        ) : null}
        {list.hasNextPage ? (
          <button className="btn btn-outline" type="button" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage({ cancelRefetch: false })}>
            더 보기
          </button>
        ) : null}
      </div>

      {resend.draft ? (
        <ResendDialog draft={resend.draft} reasonRef={resend.reasonRef} onSubmit={resend.submit} onCancel={resend.close} onReason={resend.setReason} onReauth={resend.openReauth} />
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
