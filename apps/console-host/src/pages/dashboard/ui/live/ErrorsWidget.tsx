// 판매 중 탭 '새로 생긴 오류'(위젯 키 errors.summary, ADR-0356 결정 6): 마지막 배포 뒤 처음 난 오류 종류 수와 많이 난 오류 다섯.
import type { CSSProperties } from 'react';
import { FreshnessText, isUnavailable, LiveFrame, NotReceived, type WidgetUnavailableValue } from './frame';
import { fmt } from '../../model/number-text';

export interface ErrorsValue {
  widgetKey: 'errors.summary';
  at: string;
  eventId: string | null;
  newCount: number;
  hasMore: boolean;
  top: readonly { id: string; title: string; count: number }[];
}

export interface ErrorsWidgetProps {
  value: ErrorsValue | WidgetUnavailableValue;
  title: string;
  foldName: string;
  style: CSSProperties | undefined;
}

export function ErrorsWidget({ value, title, foldName, style }: ErrorsWidgetProps) {
  const v = isUnavailable(value) ? null : value;
  const newText = v ? `${fmt(v.newCount)}종${v.hasMore ? ' 이상' : ''}` : '받지 못함';
  return (
    <LiveFrame
      id={`w-live-${foldName}`}
      title={title}
      widgetKey="errors.summary"
      detailKind="sentry"
      panel={foldName}
      eventId={value.eventId}
      style={style}
      state={v ? 'value' : 'fallback'}
      status={v ? <FreshnessText at={v.at} /> : null}
      fold={{ name: foldName, keyValue: `새 오류 ${newText}` }}
    >
      {v ? (
        <>
          <p className="t-xs muted">모든 앱과 서버를 합친 값 · 1분마다 갱신</p>
          <p className="row between t-xs" style={{ gap: 8 }}>
            <span className="col" style={{ gap: 2 }}>
              마지막 배포 뒤 처음 난 오류
              <span className="muted">아직 닫지 않은 것만</span>
            </span>
            <span className="row" style={{ gap: 8 }}>
              <span className="num fw-b">{newText}</span>
              <span className={v.newCount > 0 ? 'slo slo-burning' : 'slo slo-ok'}>{v.newCount > 0 ? '주의' : '정상'}</span>
            </span>
          </p>
          <h3 className="eyebrow">많이 난 오류 · 최근 24시간</h3>
          {v.top.length === 0 ? <p className="t-xs muted">없습니다.</p> : null}
          <ul className="col t-xs" style={{ gap: 6 }}>
            {v.top.map((error) => (
              <li key={error.id} className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{error.title}</span>
                <span className="num nowrap">{`${fmt(error.count)}건`}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="t-xs muted">
          <NotReceived /> 오류 도구의 값을 받지 못했습니다. 오류가 없다는 뜻이 아닙니다.
        </p>
      )}
    </LiveFrame>
  );
}
