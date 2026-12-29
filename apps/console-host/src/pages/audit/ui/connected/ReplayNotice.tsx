// 인시던트 리플레이에 빠진 것이 있을 때의 안내. 빠진 것을 알리지 않으면 '그때 경보가 없었다'로 읽힌다.
import type { AuditFilterValue } from '../../model/audit-filter';
import type { AlertHistory, AlertHistoryStatus } from '../../model/use-alert-history';

const ALERT_NOTICE: Record<AlertHistoryStatus, string | null> = {
  loading: '경보를 불러오는 중입니다. 지금은 명령만 보입니다.',
  ready: null,
  partial: '이 기간의 경보가 500건을 넘어 뒤의 경보가 빠졌습니다. 기간을 줄이거나 회차를 골라 주세요.',
  failed: '경보를 읽지 못해 명령만 보입니다.',
  forbidden: '경보는 열람자·운영자·총괄 책임자만 볼 수 있어 명령만 보입니다.',
};

export interface ReplayNoticeProps {
  history: AlertHistory;
  period: AuditFilterValue['period'];
  /** 이 기간의 명령을 아직 다 불러오지 않았는가 */
  isPartial: boolean;
  /** 한 회차가 아니라 모든 회차를 보고 있는가 */
  isAllEvents: boolean;
}

export function ReplayNotice({ history: { status, reload }, period, isPartial, isAllEvents }: ReplayNoticeProps) {
  const alertNotice = ALERT_NOTICE[status];
  const isCapped = period === 'all' && (status === 'ready' || status === 'partial');
  return (
    <>
      {isAllEvents ? <p className="t-xs muted">모든 회차의 경보와 명령이 함께 보입니다. 한 공연에서 생긴 일만 보려면 위 거르기에서 회차를 고르세요.</p> : null}
      {alertNotice ? (
        <div className="row wrap" role={status === 'failed' ? 'alert' : 'status'} style={{ gap: 8 }}>
          <p className="t-sm">{alertNotice}</p>
          {status === 'failed' ? (
            <button className="btn btn-outline btn-sm" type="button" onClick={reload}>
              경보 다시 읽기
            </button>
          ) : null}
        </div>
      ) : null}
      {isCapped ? <p className="t-xs muted">경보는 최근 31일 것까지만 보입니다.</p> : null}
      {isPartial ? <p className="t-xs muted">이 기간의 명령을 다 불러오지 않아 앞부분이 비어 보일 수 있습니다. 위 표에서 ‘더 오래된 기록 보기’를 눌러 주세요.</p> : null}
    </>
  );
}
