// 입장 탭의 현장 입장 현황: 기기 준비·동기화, 구역별 입장, 거부·확인 필요 사유. 30초마다 다시 읽는다.
import { TimeSeriesChart } from '@peaket/ds/TimeSeriesChart';
import { FRESHNESS, pollEvery } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { gateStatusViewOf, type GateDeviceRow, type GateReasonRow, type GateTile, type GateTrend, type GateZoneRow } from '../../model/gate-status';
import { ageText } from '../../model/entry-live';
import { Meter } from './Meter';
import { Sparkline } from './Sparkline';

export const gateStatusQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/gate-status', { params: { eventId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventGateStatus(eventId, { signal })),
    ...FRESHNESS.account,
  });

function Tiles({ tiles }: { tiles: readonly GateTile[] }) {
  return (
    <div role="group" aria-label="현장 입장 요약" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 }}>
      {tiles.map(({ label, text, meta, isBreached }) => (
        <div key={label} className={`stat${isBreached ? ' is-breached' : ''}`}>
          <span className="stat-label">{label}</span>
          <span className="stat-value">{text ?? '세지 못함'}</span>
          <span className="stat-meta">{meta}</span>
        </div>
      ))}
    </div>
  );
}

function Zones({ zones }: { zones: readonly GateZoneRow[] | null }) {
  if (zones === null) return <p className="t-xs muted">구역별 입장을 세지 못했습니다.</p>;
  if (zones.length === 0) return <p className="t-xs muted">게이트 구역이 정해진 티켓이 없습니다.</p>;
  return (
    <ul className="col" style={{ gap: 9 }}>
      {zones.map(({ zone, entered, percent, pace, trend }) => (
        <li key={zone} className="col" style={{ gap: 4 }}>
          <div className="row between t-xs" style={{ gap: 8 }}>
            <span className="fw-b">{zone}</span>
            <span className="num">{[entered, percent === null ? null : `${percent}%`, pace].filter(Boolean).join(' · ')}</span>
          </div>
          {percent === null ? null : <Meter label={`${zone} 입장`} ratio={percent / 100} />}
          {trend && trend.length > 0 ? <Sparkline values={trend} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** 최근 30분의 1분마다 입장한 사람(모든 구역 합) */
function EntryTrend({ trend }: { trend: GateTrend }) {
  const isEmpty = trend.counts.every((n) => n === 0);
  return (
    <TimeSeriesChart
      title="1분마다 입장한 사람"
      description="최근 30분 · 모든 구역 합 · 끝 막대는 아직 차는 중"
      kind="bar"
      height={180}
      labels={trend.labels}
      series={[{ id: 'entries', label: '입장', data: trend.counts }]}
      unit="명"
      summary={trend.summary}
      state={isEmpty ? 'empty' : 'ready'}
      emptyText="최근 30분에 입장한 사람이 없습니다"
    />
  );
}

function Reasons({ title, rows }: { title: string; rows: readonly GateReasonRow[] | null }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      <h3 className="eyebrow">{title}</h3>
      {rows === null ? <p className="t-xs muted">세지 못했습니다.</p> : null}
      {rows?.length === 0 ? <p className="t-xs muted">아직 없습니다.</p> : null}
      <ul className="col t-xs" style={{ gap: 6 }}>
        {(rows ?? []).map(({ code, label, count, share, ratio }) => (
          <li key={code} className="col" style={{ gap: 4 }}>
            <div className="row between" style={{ gap: 8 }}>
              <span>{label}</span>
              <span className="num">{`${count} · ${share}`}</span>
            </div>
            <Meter label={`${label} 비율`} ratio={ratio} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Devices({ devices }: { devices: readonly GateDeviceRow[] }) {
  if (devices.length === 0) return <p className="t-xs muted">이 회차에 배치한 기기가 없습니다.</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <caption className="sr-only">배치한 기기의 준비와 동기화</caption>
        <thead>
          <tr>
            <th scope="col">기기</th>
            <th scope="col">구역</th>
            <th scope="col">방향</th>
            <th scope="col">준비</th>
            <th scope="col">스태프</th>
            <th scope="col">마지막 동기화</th>
            <th scope="col">받지 못한 변경</th>
            <th scope="col">올리지 못한 기록</th>
          </tr>
        </thead>
        <tbody>
          {devices.map((d) => (
            <tr key={d.key}>
              <th scope="row">{d.name}</th>
              <td>{d.zone}</td>
              <td>{d.mode}</td>
              <td>{d.ready}</td>
              <td>{d.signedIn}</td>
              <td>
                {d.sync}
                {d.isLate ? <span className="badge badge-danger">동기화 지연</span> : null}
              </td>
              <td className="num">{d.missed}</td>
              <td className="num">{d.pending}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface GateStatusPanelProps {
  eventId: string;
  refreshMs: number;
  nowMs: number;
  /** 입장 중인가. 늦은 동기화를 경보로 볼 때만 쓴다 */
  isEntryOpen: boolean;
}

export function GateStatusPanel({ eventId, refreshMs, nowMs, isEntryOpen }: GateStatusPanelProps) {
  const { data, error, dataUpdatedAt, isPending, isFetching, refetch } = useQuery({ ...gateStatusQuery(eventId), refetchInterval: pollEvery(refreshMs) });
  if (isPending) {
    return (
      <p className="t-sm muted" role="status">
        현장 입장 현황을 불러오는 중입니다…
      </p>
    );
  }
  const retry = (
    <button className="btn btn-outline btn-sm" type="button" disabled={isFetching} onClick={() => void refetch()}>
      <i className="ic ic-refresh" aria-hidden="true" />
      {isFetching ? '다시 읽는 중…' : '현황 다시 읽기'}
    </button>
  );
  if (!data) {
    return (
      <section className="widget is-error" aria-labelledby="w-gate">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="w-gate">
            현장 입장 현황
          </h2>
        </div>
        <div className="widget-body" role="alert" style={{ alignItems: 'flex-start', gap: 8 }}>
          <p className="t-sm">현장 입장 현황을 받지 못했습니다. 입장이 0건이라는 뜻이 아닙니다.</p>
          {retry}
        </div>
      </section>
    );
  }
  const now = Math.max(nowMs, dataUpdatedAt);
  const { tiles, zones, trend, rejects, checks, flags, devices } = gateStatusViewOf(data, { nowMs: now, isEntryOpen });
  return (
    <>
      {error ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">현장 입장 현황을 새로 읽지 못했습니다</span>
            {ageText(now - dataUpdatedAt)}에 읽은 값을 보여 줍니다.
          </div>
          {retry}
        </div>
      ) : null}
      {trend ? <EntryTrend trend={trend} /> : null}
      <Tiles tiles={tiles} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 12 }}>
        <section className="widget" aria-labelledby="w-gate-zone">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="w-gate-zone">
              게이트 구역별 입장
            </h2>
          </div>
          <div className="widget-body">
            <Zones zones={zones} />
          </div>
        </section>
        <section className="widget" aria-labelledby="w-gate-reason">
          <div className="widget-head">
            <h2 className="t-sm fw-b" id="w-gate-reason">
              거부·확인 필요·이상 표시
            </h2>
          </div>
          <div className="widget-body" style={{ gap: 12 }}>
            <Reasons title="거부 사유" rows={rejects} />
            <Reasons title="확인 필요 사유" rows={checks} />
            <Reasons title="처리하지 않은 이상 표시" rows={flags} />
          </div>
        </section>
      </div>
      <section className="widget" aria-labelledby="w-gate-device">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="w-gate-device">
            배치한 기기
          </h2>
        </div>
        <div className="widget-body">
          <Devices devices={devices} />
        </div>
      </section>
    </>
  );
}
