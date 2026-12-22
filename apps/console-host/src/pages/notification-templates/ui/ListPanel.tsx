// SCR-073 목록(d5 §7.20): 종류·언어별 판과 지금 ACTIVE 판, 상태·제공자 상태·검토에 머문 시간·다음 할 일.
import { countText } from '@/shared/lib/count';
import type { OpsNotificationTemplate } from '@peaket/api-client/model';
import {
  daysSince,
  LOCALES,
  LOCALE_LABEL,
  nextAction,
  PROVIDER_STATUS_LABEL,
  STATUSES,
  STATUS_LABEL,
  STATUS_TONE,
  templateTitle,
  type NotificationLayout,
  type NotificationRole,
  type NotificationStatus,
} from '../model/notification-templates';

export type ListFilters = { kind: string; locale: string; status: string };

export function ListPanel({
  role,
  layout,
  items,
  known = true,
  filters,
  onFilters,
  onOpen,
  onCreate,
}: {
  role: NotificationRole;
  layout: NotificationLayout;
  items: OpsNotificationTemplate[];
  /** 거짓이면 목록을 아직 받지 못했다('없음'이 아니다) */
  known?: boolean;
  filters: ListFilters;
  onFilters: (next: ListFilters) => void;
  onOpen: (templateId: string) => void;
  onCreate: () => void;
}) {
  const readOnly = role === 'viewer' || role === 'cs_agent';
  // 등록은 operator·commander가 데스크톱·태블릿에서만 한다. 막힌 단추는 까닭을 옆에 보인다(disabled-with-reason)
  const canCreate = !readOnly && layout !== 'phone' && (role === 'operator' || role === 'commander');
  return (
    <section className="widget" aria-labelledby="h-notification-templates">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-notification-templates">
          알림 템플릿
        </h2>
        <span className="actions">
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            aria-disabled={canCreate ? undefined : 'true'}
            aria-describedby={canCreate ? undefined : 'nt-create-why'}
            onClick={() => {
              if (canCreate) onCreate();
            }}
          >
            새 판 등록
          </button>
        </span>
      </div>
      {!canCreate ? (
        <p className="hint" id="nt-create-why">
          {layout === 'phone' ? '휴대폰에서는 보기만 합니다. 데스크톱에서 등록할 수 있습니다' : '등록은 operator·commander가 합니다'}
        </p>
      ) : null}
      <div className="widget-body" style={{ padding: 12, display: 'grid', gap: 12 }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <label className="field" htmlFor="nt-filter-kind">
            <span className="label">종류</span>
            <input
              className="input input-sm"
              id="nt-filter-kind"
              name="notification-template-kind"
              type="search"
              placeholder="BOOKING_CONFIRMED"
              value={filters.kind}
              onChange={(e) => onFilters({ ...filters, kind: e.target.value })}
            />
          </label>
          <label className="field" htmlFor="nt-filter-locale">
            <span className="label">언어</span>
            <select className="input input-sm" id="nt-filter-locale" value={filters.locale} onChange={(e) => onFilters({ ...filters, locale: e.target.value })}>
              <option value="">전체</option>
              {LOCALES.map((locale) => (
                <option key={locale} value={locale}>
                  {LOCALE_LABEL[locale]}
                </option>
              ))}
            </select>
          </label>
          <label className="field" htmlFor="nt-filter-status">
            <span className="label">상태</span>
            <select className="input input-sm" id="nt-filter-status" value={filters.status} onChange={(e) => onFilters({ ...filters, status: e.target.value })}>
              <option value="">전체</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">알림 템플릿 판 {countText(known, items.length, '개')}</caption>
            <thead>
              <tr>
                <th scope="col">종류·언어·판</th>
                <th scope="col">상태</th>
                <th scope="col">제공자</th>
                <th scope="col">검토 기간</th>
                <th scope="col">다음 할 일</th>
                <th scope="col">
                  <span className="sr-only">작업</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    {known ? '아직 등록한 알림 템플릿이 없습니다. 코드에 있는 판을 [새 판 등록]으로 올려 주세요.' : '알림 템플릿 목록을 아직 받지 못했습니다.'}
                  </td>
                </tr>
              ) : null}
              {items.map((row) => (
                <tr key={row.templateId}>
                  <td>
                    <strong className="fw-b">{templateTitle(row)}</strong>
                    <span className="t-xs muted" style={{ display: 'block' }}>
                      {row.templateCode}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${row.active ? STATUS_TONE.ACTIVE : STATUS_TONE[row.status]}`}>{row.active ? '지금 판' : STATUS_LABEL[row.status]}</span>
                    {row.status === 'SUSPENDED' ? (
                      <span className="t-xs muted" style={{ display: 'block' }}>
                        문자 대체로 발송 중
                      </span>
                    ) : null}
                  </td>
                  <td className="muted">{row.providerStatus ? (PROVIDER_STATUS_LABEL[row.providerStatus] ?? row.providerStatus) : '제출 전'}</td>
                  <td className="muted">{daysSince(row.createdAt)}일</td>
                  <td className="muted">{nextAction(row.status as NotificationStatus)}</td>
                  <td>
                    <button className="btn btn-ghost btn-sm" type="button" onClick={() => onOpen(row.templateId)} aria-label={`${templateTitle(row)} 상세`}>
                      상세
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">문안은 코드에 고정합니다. 화면은 코드에 있는 판을 장부에 올리고 심사·활성 상태만 관리합니다.</p>
      </div>
    </section>
  );
}
