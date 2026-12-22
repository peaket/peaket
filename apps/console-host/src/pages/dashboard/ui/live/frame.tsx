// 실제 값 화면 위젯의 공통 틀(F-03-3 OPS-380): 머리의 '자세히 보기 ↗'(같은 회차·같은 시간대의 Grafana·Sentry 새 탭, ADR-0067)와
// 아래 '판단:' 한 줄(d5 §7.2 '위젯의 연결 판단', ADR-0069). 화면 글자는 여기서 만들고 서버 값은 숫자·상태만 받는다.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { detailConfigured, detailHref, NEW_TAB, recentRange, type TimeRange } from '@/shared/lib/links';
import { freshnessOf } from '../../model/live-widgets';
import { judgementOf } from '../../model/judgement';

/** 원천을 읽지 못한 위젯 값(openapi OpsWidgetUnavailable) */
export interface WidgetUnavailableValue {
  widgetKey: string;
  source: string;
  at: string;
  eventId: string | null;
  error: 'source-unavailable';
}

export const isUnavailable = (v: unknown): v is WidgetUnavailableValue =>
  typeof v === 'object' && v !== null && (v as { error?: unknown }).error === 'source-unavailable';

/** 수를 천 단위로 쓴다(ko-KR) */
export const fmt = (n: number, digits = 0): string => n.toLocaleString('ko-KR', { maximumFractionDigits: digits });

/** KST 시각 글(HH:MM:SS KST) */
export function kst(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return `${new Date(ms + 9 * 3_600_000).toISOString().slice(11, 19)} KST`;
}

export function DetailAnchor({ title, kind = 'grafana', panel, eventId, range }: { title: string; kind?: 'grafana' | 'sentry'; panel: string; eventId: string | null | undefined; range: TimeRange }) {
  if (!detailConfigured(kind)) return null;
  return (
    <a className="link-more" href={detailHref({ kind, panel, eventId, fromMs: range.fromMs, toMs: range.toMs })} {...NEW_TAB} aria-label={`${title} 자세히 보기, ${kind === 'sentry' ? 'Sentry' : 'Grafana'} 새 탭`}>
      자세히 보기
      <i className="ic ic-external" aria-hidden="true" />
    </a>
  );
}

export function JudgementLine({ widgetKey }: { widgetKey: string }) {
  const text = judgementOf(widgetKey);
  if (!text) return null;
  return (
    <p className="t-xs" style={{ marginTop: 'auto', paddingTop: 8, borderTop: '1px solid var(--border)' }}>
      <span className="fw-b">판단:</span> {text}
    </p>
  );
}

export interface LiveFrameProps {
  id: string;
  title: string;
  widgetKey: string;
  panel: string;
  eventId: string | null | undefined;
  range: TimeRange;
  kind?: 'grafana' | 'sentry';
  /** 머리 오른쪽의 상태 글(자세히 보기 앞) */
  status?: ReactNode;
  style?: CSSProperties;
  /** 원천 연결 전 카드면 'pending' */
  source?: 'pending';
  /** 위젯 자리 상태(F-03-6 FE-T29 첫 그림 표시): 값이 아직 없으면 loading, 값·빈 상태면 value, 대체 카드면 fallback */
  state?: 'loading' | 'value' | 'fallback';
  children: ReactNode;
}

export function LiveFrame({ id, title, widgetKey, panel, eventId, range, kind, status, style, source, state = 'value', children }: LiveFrameProps) {
  return (
    <section className="widget" role="region" aria-labelledby={id} style={style} data-source={source} data-slot-state={state}>
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id={id}>
          {title}
        </h2>
        <div className="actions" style={{ gap: 12 }}>
          {status}
          <DetailAnchor title={title} kind={kind} panel={panel} eventId={eventId} range={range} />
        </div>
      </div>
      <div className="widget-body grow" style={{ gap: 8 }}>
        {children}
        <JudgementLine widgetKey={widgetKey} />
      </div>
    </section>
  );
}

/** 위젯 값의 신선도('n초 전', 5초를 넘으면 '오래된 값' 경고). 서버 그리기에서는 시계가 없어 그리지 않는다(nowMs는 시험용) */
export function FreshnessBadge({ at, nowMs }: { at: string | null | undefined; nowMs?: number }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const atNow = nowMs ?? now;
  if (atNow === 0) return null;
  const f = freshnessOf(at, atNow);
  if (!f) return null;
  return <span className={f.stale ? 'slo slo-burning' : 'slo slo-ok'}>{f.text}</span>;
}

/** 원천 없음 카드(F-05-8 GAT-360의 '원천 없음' 자리와 같은 꼴). 서버에 위젯 키가 없어 고정 숫자를 그리지 않는다 */
export function SourceUnavailableCard({
  id,
  title,
  origin,
  reason,
  eventId,
  widget,
  kind,
  style,
  range = recentRange(),
}: {
  id: string;
  title: string;
  origin: string;
  reason: string;
  eventId: string | null | undefined;
  /** 원격 위젯 이름(어느 자리인지 data 속성으로 남긴다) */
  widget?: string;
  kind?: 'grafana' | 'sentry';
  style?: CSSProperties;
  range?: TimeRange;
}) {
  return (
    <section className="widget" role="region" aria-labelledby={id} style={style} data-source="unavailable" data-slot-state="fallback" data-widget={widget}>
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id={id}>
          {title}
        </h2>
        <span className="badge badge-outline">원천 없음</span>
        <div className="actions">
          <DetailAnchor title={title} kind={kind ?? 'grafana'} panel={id} eventId={eventId} range={range} />
        </div>
      </div>
      <div className="widget-body grow" style={{ alignItems: 'flex-start', gap: 8 }}>
        <div className="col" role="status" style={{ alignItems: 'flex-start', gap: 6 }}>
          <span className="state-icon">
            <i className="ic ic-chart" aria-hidden="true" />
          </span>
          <strong className="t-sm">이 위젯은 아직 원천이 없습니다</strong>
          <p className="t-xs muted">{reason}</p>
          <p className="t-xs muted">원천: {origin}. 고정 숫자를 그리지 않고, 원천이 붙으면 실제 값으로 바꿉니다.</p>
        </div>
      </div>
    </section>
  );
}

/** 값을 받지 못한 칸 */
export const NotReceived = () => <span className="slo slo-stale">받지 못함</span>;
