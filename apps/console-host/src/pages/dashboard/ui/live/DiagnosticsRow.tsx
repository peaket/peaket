// 판매 중 탭 아래 '진단 힌트'(F-03-3 OPS-380, 위젯 키 ops-diagnostics.summary, d5 §7.2 '진단 힌트 · 운영 명령 없음(엔지니어 호출만)', ADR-0069).
// 운영 명령이 없는 숫자라 판단 위젯과 나누고 '판단:' 줄을 두지 않는다. 원천마다 따로 비므로 칸마다 받지 못함을 가른다.
import type { TimeRange } from '@/shared/lib/links';
import { fmt, FreshnessBadge, isUnavailable, LiveFrame, NotReceived } from './frame';

interface SlowQuery {
  queryId?: string;
  db?: string;
  calls?: number;
  meanMs?: number;
  /** 지표를 내보내는 도구가 주지 않으면 null */
  maxMs?: number | null;
}

export interface DiagnosticsValue {
  widgetKey: 'ops-diagnostics.summary';
  source: string;
  at: string;
  eventId: string | null;
  rumInpP75Ms: number | null;
  rumLcpP75Ms: number | null;
  /** 쿼리 통계를 받지 못했으면 null */
  slowQueries: SlowQuery[] | null;
  network: 'ok' | 'warn' | 'unknown';
}

const ms = (v: number | null) => (v === null ? <NotReceived /> : <span className="num">{`${fmt(v)}ms`}</span>);
const cellMs = (v: number | null | undefined) => (typeof v === 'number' ? `${fmt(v, 1)}ms` : '—');

function Network({ state }: { state: DiagnosticsValue['network'] }) {
  if (state === 'unknown') return <NotReceived />;
  return <span className={state === 'ok' ? 'slo slo-ok' : 'slo slo-burning'}>{state === 'ok' ? '정상' : '주의'}</span>;
}

function SlowQueries({ queries }: { queries: readonly SlowQuery[] | null }) {
  const title = <span>DB 시간을 가장 많이 쓴 쿼리</span>;
  if (queries === null || queries.length === 0) {
    return (
      <p className="row t-xs" style={{ gap: 8 }}>
        {title}
        {queries === null ? <NotReceived /> : <span className="muted">최근 15분에 없음</span>}
      </p>
    );
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <caption className="t-xs muted" style={{ textAlign: 'left' }}>
          {title}
        </caption>
        <thead>
          <tr>
            <th scope="col">DB</th>
            <th scope="col">쿼리 번호</th>
            <th scope="col">호출</th>
            <th scope="col">평균</th>
            <th scope="col">최대</th>
          </tr>
        </thead>
        <tbody>
          {queries.map((q) => (
            <tr key={`${q.db}-${q.queryId}`}>
              <td>{q.db || '—'}</td>
              <td className="num">{q.queryId || '—'}</td>
              <td className="num">{typeof q.calls === 'number' ? `${fmt(q.calls)}번` : '—'}</td>
              <td className="num">{cellMs(q.meanMs)}</td>
              <td className="num">{cellMs(q.maxMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface DiagnosticsRowProps {
  value: DiagnosticsValue | { error: 'source-unavailable'; eventId: string | null; at?: string };
  range?: TimeRange;
  id?: string;
  foldName?: string;
}

export function DiagnosticsRow({ value, range, id = 'w-live-diag', foldName }: DiagnosticsRowProps) {
  const v = !isUnavailable(value) && 'network' in value ? value : null;
  return (
    <LiveFrame
      id={id}
      title="진단 힌트 · 운영 명령 없음"
      widgetKey="ops-diagnostics.summary"
      panel="diagnostics"
      eventId={value.eventId}
      range={range}
      style={{ gridColumn: '1 / -1' }}
      state={v ? 'value' : 'fallback'}
      badges={<span className="t-xs muted">엔지니어 호출만</span>}
      status={v ? <FreshnessBadge at={v.at} /> : null}
      fold={foldName ? { name: foldName, keyValue: <Network state={v?.network ?? 'unknown'} /> } : undefined}
    >
      {v ? (
        <>
          <p className="t-xs muted">모든 회차를 합친 값입니다. 화면 속도와 쿼리는 최근 15분, 네트워크는 최근 5분입니다.</p>
          <ul className="row wrap t-xs" style={{ gap: '6px 24px' }}>
            <li className="row" style={{ gap: 8 }}>
              <span>화면 반응 속도(INP p75)</span>
              {ms(v.rumInpP75Ms)}
            </li>
            <li className="row" style={{ gap: 8 }}>
              <span>화면 뜨는 속도(LCP p75)</span>
              {ms(v.rumLcpP75Ms)}
            </li>
            <li className="row" style={{ gap: 8 }}>
              <span>네트워크</span>
              <Network state={v.network} />
            </li>
          </ul>
          <SlowQueries queries={v.slowQueries} />
        </>
      ) : (
        <p className="t-xs muted">
          <NotReceived /> 화면 체감 속도·느린 쿼리·네트워크 값을 받지 못했습니다.
        </p>
      )}
    </LiveFrame>
  );
}
