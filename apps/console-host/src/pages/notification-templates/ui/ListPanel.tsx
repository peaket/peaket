// SCR-073 목록(d5 §7.20): 종류·언어별 판과 지금 활성 판, 상태·제공자 상태·검토에 걸린 시간·다음 할 일.
import { countText } from '@/shared/lib/count';
import type { OpsNotificationTemplate } from '@peaket/api-client/model';
import {
  groupsWithoutActive,
  KIND_LABEL,
  kindLabel,
  kindWhen,
  LOCALES,
  LOCALE_LABEL,
  nextAction,
  notificationAvailability,
  providerStatusLabel,
  reviewPeriodText,
  STATUSES,
  STATUS_LABEL,
  STATUS_TONE,
  templateTitle,
  type NotificationLayout,
  type NotificationRole,
} from '../model/notification-templates';

export type ListFilters = { kind: string; locale: string; status: string };
export const NO_FILTERS: ListFilters = { kind: '', locale: '', status: '' };

export interface ListPanelProps {
  role: NotificationRole;
  layout: NotificationLayout;
  items: OpsNotificationTemplate[];
  /** 거짓이면 목록을 아직 받지 못했다('없음'이 아니다) */
  known?: boolean;
  /** 서버에 더 있다 */
  hasMore?: boolean;
  filters: ListFilters;
  onFilters: (next: ListFilters) => void;
  onOpen: (templateId: string) => void;
  onCreate: () => void;
}

export function ListPanel({ role, layout, items, known = true, hasMore = false, filters, onFilters, onOpen, onCreate }: ListPanelProps) {
  // 등록은 operator·commander가 데스크톱·태블릿에서만 한다. 막힌 단추는 까닭을 옆에 보인다(disabled-with-reason)
  const create = notificationAvailability({ role, layout, action: 'create' });
  const isFiltered = filters.kind !== '' || filters.locale !== '' || filters.status !== '';
  const isEmpty = known && items.length === 0;
  const inactive = filters.status === '' && !hasMore ? groupsWithoutActive(items) : [];
  const createButton = (label: string) => (
    <button
      className="btn btn-secondary btn-sm"
      type="button"
      aria-disabled={create.allowed ? undefined : 'true'}
      aria-describedby={create.allowed ? undefined : 'nt-create-why'}
      onClick={() => {
        if (create.allowed) onCreate();
      }}
    >
      {label}
    </button>
  );
  return (
    <section className="widget" aria-labelledby="h-notification-templates">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-notification-templates">
          알림 템플릿
        </h2>
        <span className="badge">{countText(known, items.length, '개')}</span>
        <span className="actions">{createButton('새 버전 등록')}</span>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        {!create.allowed ? (
          <p className="hint" id="nt-create-why">
            {create.reason}
          </p>
        ) : null}
        <Filters filters={filters} items={items} onFilters={onFilters} />
        {inactive.length > 0 ? (
          <div className="banner banner-warning" role="note">
            <div className="banner-body">
              <span className="banner-title">아직 사용 중인 버전이 없는 알림입니다. 심사를 끝내고 사용을 시작해 주세요</span>
              {inactive.join(', ')}
            </div>
          </div>
        ) : null}
        {!known ? <p className="t-sm muted">알림 템플릿 목록을 아직 받지 못했습니다.</p> : null}
        {isEmpty && isFiltered ? (
          <div className="state" role="status" style={{ padding: 32 }}>
            <p className="t-sm muted">이 조건에 맞는 버전이 없습니다.</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => onFilters(NO_FILTERS)}>
              거르기 지우기
            </button>
          </div>
        ) : null}
        {isEmpty && !isFiltered ? (
          <div className="state" role="status" style={{ padding: 32 }}>
            <p className="t-sm muted">아직 등록한 알림 템플릿이 없습니다.</p>
            {createButton('코드에 있는 첫 버전 등록')}
          </div>
        ) : null}
        {items.length > 0 ? <Templates items={items} onOpen={onOpen} /> : null}
        {hasMore ? <p className="t-xs muted">최근에 등록한 {items.length}개만 보입니다. 종류나 언어로 좁혀 주세요.</p> : null}
        <p className="hint">문구는 여기서 고치지 않습니다. 개발자가 새 버전을 배포하면 [새 버전 등록]으로 심사를 시작합니다.</p>
      </div>
    </section>
  );
}

function Filters({ filters, items, onFilters }: Pick<ListPanelProps, 'filters' | 'items' | 'onFilters'>) {
  // 이름을 아는 종류에, 목록에서 본 새 종류와 지금 고른 종류를 더한다
  const kinds = [...new Set([...Object.keys(KIND_LABEL), ...items.map((r) => r.kind), ...(filters.kind ? [filters.kind] : [])])];
  return (
    <div className="desk-filter">
      <label className="field" htmlFor="nt-filter-kind">
        <span className="label">종류</span>
        <select className="input input-sm" id="nt-filter-kind" value={filters.kind} onChange={(e) => onFilters({ ...filters, kind: e.target.value })}>
          <option value="">전체</option>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {kindLabel(kind)}
            </option>
          ))}
        </select>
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
  );
}

function Templates({ items, onOpen }: Pick<ListPanelProps, 'items' | 'onOpen'>) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense">
        <caption className="sr-only">알림 템플릿 버전 {items.length}개</caption>
        <thead>
          <tr>
            <th scope="col">종류·언어·버전</th>
            <th scope="col">상태</th>
            <th scope="col">카카오</th>
            <th scope="col">검토 기간</th>
            <th scope="col">다음 할 일</th>
            <th scope="col">
              <span className="sr-only">작업</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={row.templateId}>
              <td>
                <strong className="fw-b">{templateTitle(row)}</strong>
                <span className="t-xs muted" style={{ display: 'block' }}>
                  {kindWhen(row.kind)}
                </span>
              </td>
              <td>
                <span className={`badge ${row.active ? STATUS_TONE.ACTIVE : STATUS_TONE[row.status]}`}>{row.active ? '사용 중' : STATUS_LABEL[row.status]}</span>
                {row.status === 'SUSPENDED' ? (
                  <span className="t-xs muted" style={{ display: 'block' }}>
                    문자 대체로 발송 중
                  </span>
                ) : null}
              </td>
              <td className="muted">{providerStatusLabel(row.providerStatus)}</td>
              <td className="muted">{reviewPeriodText(row)}</td>
              <td className="muted">{nextAction(row.status)}</td>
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
  );
}
