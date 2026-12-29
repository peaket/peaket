// 실제 값 화면 위젯의 공통 틀(F-03-3 OPS-380): 머리의 '자세히 보기 ↗'(같은 회차·같은 시간대의 Grafana·Sentry 새 탭, ADR-0067), 접기,
// 아래 '판단:' 한 줄(d5 §7.2 '위젯의 연결 판단', ADR-0069). 화면 글자는 여기서 만들고 서버 값은 숫자·상태만 받는다.
import type { CSSProperties, ReactNode } from 'react';
import { detailConfigured, detailHref, NEW_TAB, recentRange, type TimeRange } from '@/shared/lib/links';
import { agoText, useNow } from '../../model/elapsed';
import { freshnessOf } from '../../model/live-widgets';
import { judgementOf } from '../../model/judgement';
import { useWidgetFold } from '../../model/widget-fold';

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

export { fmt } from '../../model/number-text';

/** KST 시각 글(HH:MM:SS KST) */
export function kst(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return `${new Date(ms + 9 * 3_600_000).toISOString().slice(11, 19)} KST`;
}

export function DetailAnchor({ title, kind = 'grafana', panel, eventId, range }: { title: string; kind?: 'grafana' | 'sentry'; panel: string; eventId: string | null | undefined; range?: TimeRange }) {
  if (!detailConfigured(kind)) return null;
  const { fromMs, toMs } = range ?? recentRange();
  return (
    <a className="link-more" href={detailHref({ kind, panel, eventId, fromMs, toMs })} {...NEW_TAB} aria-label={`${title} 자세히 보기, ${kind === 'sentry' ? 'Sentry' : 'Grafana'} 새 탭`}>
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

/** 값을 받지 못한 칸 */
export const NotReceived = () => <span className="slo slo-stale">받지 못함</span>;

/** 위젯 값의 신선도('n초 전', 5초를 넘으면 '오래된 값' 경고). 값을 받았을 때만 단다: 받지 못한 답의 시각을 적으면 방금 받은 값처럼 읽힌다. nowMs는 시험용 */
export function FreshnessBadge({ at, nowMs }: { at: string | null | undefined; nowMs?: number }) {
  const ticking = useNow(1_000);
  const now = nowMs ?? ticking;
  const freshness = now === 0 ? null : freshnessOf(at, now);
  if (!freshness) return null;
  return <span className={freshness.stale ? 'slo slo-burning' : 'slo slo-ok'}>{freshness.text}</span>;
}

/** 1분마다 갱신하는 값의 시각. 위젯 흐름의 5초 기준으로 '오래된 값'이라고 하지 않는다 */
export function FreshnessText({ at }: { at: string }) {
  const now = useNow(1_000);
  const text = now === 0 ? null : agoText(at, now);
  return text ? <span className="t-xs muted">{text}</span> : null;
}

/** 접은 위젯의 한 줄(제목·핵심 숫자). 원격 위젯의 접힌 줄과 같은 꼴이다 */
export function FoldedWidget({ title, keyValue, onOpen }: { title: string; keyValue: ReactNode; onOpen(): void }) {
  return (
    <details className="widget" style={{ alignSelf: 'start' }} data-slot-state="value">
      <summary
        className="widget-head"
        aria-label={`${title} 펼치기`}
        onClick={(e) => {
          e.preventDefault();
          onOpen();
        }}
      >
        <span>{title}</span>
        <span className="fold-meta">
          {keyValue}
          <i className="ic ic-chevron-down fold-ic" aria-hidden="true" />
        </span>
      </summary>
    </details>
  );
}

export interface LiveFrameProps {
  id: string;
  title: string;
  /** '판단:' 줄을 찾는 이름(위젯 키) */
  widgetKey: string;
  panel: string;
  /** '자세히 보기'가 여는 도구 */
  detailKind?: 'grafana' | 'sentry';
  eventId: string | null | undefined;
  range?: TimeRange | undefined;
  /** 제목 바로 뒤의 배지 */
  badges?: ReactNode;
  /** 머리 오른쪽의 상태(자세히 보기 앞) */
  status?: ReactNode;
  style?: CSSProperties | undefined;
  /** 접을 수 있는 위젯이면 접기 이름과 접힌 줄의 핵심 숫자 */
  fold?: { name: string; keyValue: ReactNode } | undefined;
  /** 위젯 자리 상태(FE-T29 첫 그림 표시): 값이 아직 없으면 loading, 값·빈 상태면 value, 대체 카드면 fallback */
  state?: 'loading' | 'value' | 'fallback';
  children: ReactNode;
}

export function LiveFrame({ id, title, widgetKey, panel, detailKind = 'grafana', eventId, range, badges, status, style, fold, state = 'value', children }: LiveFrameProps) {
  const { isFolded, setFolded } = useWidgetFold();
  if (fold && isFolded(fold.name)) return <FoldedWidget title={title} keyValue={fold.keyValue} onOpen={() => setFolded(fold.name, false)} />;
  return (
    <section className="widget" role="region" aria-labelledby={id} style={style} data-widget={widgetKey} data-slot-state={state}>
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id={id}>
          {title}
        </h2>
        {badges}
        <div className="actions" style={{ gap: 12 }}>
          {status}
          {fold ? (
            <button className="btn btn-ghost btn-sm" type="button" aria-label={`${title} 접기`} onClick={() => setFolded(fold.name, true)}>
              <i className="ic ic-chevron-up" aria-hidden="true" />
              접기
            </button>
          ) : null}
          <DetailAnchor title={title} kind={detailKind} panel={panel} eventId={eventId} {...(range ? { range } : {})} />
        </div>
      </div>
      <div className="widget-body grow" style={{ gap: 8 }}>
        {children}
        <JudgementLine widgetKey={widgetKey} />
      </div>
    </section>
  );
}
