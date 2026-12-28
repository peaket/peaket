// 실제 값 경보 패널(F-03-3 OPS-380, C-T32 ②③④, docs/features/control-tower.md §8, docs/frontend.md §5.7, ASVS 1.2.2·3.7.2).
// 런북·대시보드·실패 사건 보기 주소는 허용 호스트의 https일 때만 새 탭 링크이고 아니면 글자로만 보인다(자동 이동 없음).
// 줄이 50줄 [가정]을 넘으면 줄 높이를 고정한 창 그리기로 보이는 줄만 DOM에 두고, 전체 수·위치는 aria-setsize·aria-posinset으로 알린다.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { safeAlertHref, NEW_TAB } from '@/shared/lib/links';
import type { LiveAlert } from '@/shared/model/live-host';
import { groupAlerts, isAlertOf, type AlertRow } from '../../model/alert-groups';
import { agoText, useNow } from '../../model/elapsed';
import { kst } from './frame';

/** 이 줄 수를 넘으면 보이는 줄만 그린다 [가정] */
export const ALERT_VIRTUAL_AFTER = 50;
/** 고정 줄 높이(px)와 창 높이(px) [가정] */
const ROW_PX = 72;
const VIEW_PX = 576;
const OVERSCAN = 3;
const AGO_TICK_MS = 10_000;

const SEV_BADGE: Record<string, string> = { SEV1: 'badge badge-danger', SEV2: 'badge badge-warning', SEV3: 'badge' };
/** 심각도마다 누가 언제 움직이는가(docs/observability.md §5) */
const RESPONSE: Record<string, string> = { SEV1: '온콜 호출', SEV2: '운영자 판단', SEV3: '다음 업무일에 처리' };

function AlertLink({ label, url, title }: { label: string; url: string | undefined; title: string }) {
  if (!url) return null;
  const href = safeAlertHref(url);
  if (!href) return <span className="t-xs muted">{label}: 등록되지 않은 주소라 열 수 없음</span>;
  return (
    <a className="link-more" href={href} {...NEW_TAB} aria-label={`${title} ${label}, 새 탭`}>
      {label}
      <i className="ic ic-external" aria-hidden="true" />
    </a>
  );
}

function FoldedAlerts({ alerts }: { alerts: readonly LiveAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <details className="t-xs muted">
      <summary style={{ cursor: 'pointer' }}>{`관련 경보 ${alerts.length}건 접힘 · 알림은 보내지 않았습니다`}</summary>
      <ul className="col" style={{ gap: 2, padding: '4px 0 0 14px' }}>
        {alerts.map((a) => (
          <li key={a.alertId}>{`${a.severity} ${a.title} · ${kst(a.startsAt)}`}</li>
        ))}
      </ul>
    </details>
  );
}

interface AlertListProps {
  rows: readonly AlertRow[];
  label: string;
  eventId: string | null | undefined;
  nowMs: number;
  /** 줄마다 어느 회차 것인지 적는다(여러 회차가 섞이는 맨 위 묶음) */
  isScoped?: boolean;
}

function AlertLine({ row, eventId, nowMs, isScoped, style, pos, size }: Omit<AlertListProps, 'rows' | 'label'> & { row: AlertRow; style?: CSSProperties; pos: number; size: number }) {
  const { alert } = row;
  const isResolved = alert.status !== 'firing';
  const ago = isResolved || nowMs === 0 ? null : agoText(alert.startsAt, nowMs);
  const scope = !isScoped ? null : isAlertOf(alert, eventId) ? '이 회차' : alert.eventId ? '다른 회차' : '플랫폼';
  return (
    <li className="col" role="listitem" aria-posinset={pos} aria-setsize={size} style={{ gap: 4, padding: '7px 8px', borderRadius: 6, boxShadow: 'inset 0 0 0 1px var(--border)', ...style }}>
      <span className="row wrap" style={{ gap: '4px 8px' }}>
        <span className={SEV_BADGE[alert.severity] ?? 'badge'}>{alert.severity}</span>
        {scope ? <span className="badge badge-outline">{scope}</span> : null}
        <span className={isResolved ? 't-sm muted' : 't-sm fw-b'}>{alert.title}</span>
        <span className="t-xs muted num">
          {[kst(alert.startsAt), ago, isResolved ? `풀림 ${kst(alert.endsAt)}` : `대응: ${RESPONSE[alert.severity] ?? '확인 필요'}`].filter(Boolean).join(' · ')}
        </span>
        <span className="row wrap" style={{ gap: '4px 10px' }}>
          <AlertLink label="런북" url={alert.runbookUrl} title={alert.title} />
          <AlertLink label="대시보드" url={alert.dashboardUrl} title={alert.title} />
          <AlertLink label="실패 사건 보기" url={alert.exploreUrl} title={alert.title} />
        </span>
      </span>
      <FoldedAlerts alerts={row.folded} />
    </li>
  );
}

function AlertList({ rows, label, ...line }: AlertListProps) {
  return (
    <ul className="col" role="list" aria-label={label} style={{ gap: 6 }}>
      {rows.map((r, i) => (
        <AlertLine key={r.alert.alertId} row={r} pos={i + 1} size={rows.length} {...line} />
      ))}
    </ul>
  );
}

type LongAlertListProps = AlertListProps;

/** 줄이 많을 때: 보이는 줄만 그린다 */
function LongAlertList({ rows, label, ...line }: LongAlertListProps) {
  const [top, setTop] = useState(0);
  const first = Math.max(0, Math.floor(top / ROW_PX) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((top + VIEW_PX) / ROW_PX) + OVERSCAN);
  return (
    <div style={{ maxHeight: VIEW_PX, overflowY: 'auto' }} onScroll={(e) => setTop(e.currentTarget.scrollTop)} tabIndex={0} aria-label={`${label} ${rows.length}건(스크롤)`}>
      <ul role="list" aria-label={label} style={{ position: 'relative', height: rows.length * ROW_PX, margin: 0 }}>
        {rows.slice(first, last).map((r, i) => (
          <AlertLine
            key={r.alert.alertId}
            row={r}
            pos={first + i + 1}
            size={rows.length}
            {...line}
            style={{ position: 'absolute', top: (first + i) * ROW_PX, left: 0, right: 0, height: ROW_PX - 6, overflow: 'hidden auto' }}
          />
        ))}
      </ul>
    </div>
  );
}

function AlertGroup({ id, title, rows, children }: { id: string; title: string; rows: readonly AlertRow[]; children: ReactNode }) {
  return (
    <div className="col" role="group" aria-labelledby={id} style={{ gap: 6 }}>
      <h3 className="eyebrow" id={id}>
        {title}
      </h3>
      {rows.length === 0 ? <p className="t-sm muted">울리는 경보 없음</p> : children}
    </div>
  );
}

export interface LiveAlertPanelProps {
  alerts: readonly LiveAlert[];
  eventId: string | null | undefined;
  /** 거짓이면 경보 목록을 아직 받지 못했다. '울리는 경보 없음'이라고 적지 않는다 */
  known?: boolean;
  onRetry?: () => void;
}

export function LiveAlertPanel({ alerts, eventId, known = true, onRetry }: LiveAlertPanelProps) {
  const nowMs = useNow(AGO_TICK_MS);
  const { sev1, event, platform, counts } = groupAlerts(alerts, eventId);
  const List = event.length + platform.length > ALERT_VIRTUAL_AFTER ? LongAlertList : AlertList;
  const line = { eventId, nowMs };
  return (
    <section className="widget" role="region" aria-labelledby="w-alert-h" id="w-alert" tabIndex={-1} data-slot-state="value">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="w-alert-h">
          경보 패널
        </h2>
        {known ? <span className="t-xs muted">{`SEV1 ${counts.sev1} · SEV2 ${counts.sev2} · SEV3 ${counts.sev3}`}</span> : <span className="slo slo-stale">받지 못함</span>}
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {known ? null : (
          <div className="row wrap" role="status" style={{ gap: 10 }}>
            <p className="t-sm muted">경보 목록을 받지 못했습니다. 울리는 경보가 더 있을 수 있습니다.</p>
            {onRetry ? (
              <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
                <i className="ic ic-refresh" aria-hidden="true" />
                다시 시도
              </button>
            ) : null}
          </div>
        )}
        {sev1.length > 0 ? (
          <AlertGroup id="w-alert-s1" title="지금 가장 급한 경보" rows={sev1}>
            <AlertList rows={sev1} label="SEV1 경보" isScoped {...line} />
          </AlertGroup>
        ) : null}
        {eventId && (known || event.length > 0) ? (
          <AlertGroup id="w-alert-ev" title="이 회차 판단" rows={event}>
            <List rows={event} label="이 회차 판단 경보" {...line} />
          </AlertGroup>
        ) : null}
        {known || platform.length > 0 ? (
          <AlertGroup id="w-alert-pf" title="플랫폼·위생·법정" rows={platform}>
            <List rows={platform} label="플랫폼·위생·법정 경보" {...line} />
          </AlertGroup>
        ) : null}
      </div>
    </section>
  );
}
