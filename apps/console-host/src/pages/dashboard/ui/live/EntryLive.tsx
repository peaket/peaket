// 관제 입장 탭(SCR-029 tab=entry)의 실제 값(F-05-8 GAT-360).
// - 회차 단계·입장 시작·마감: ops-svc GET /v1/ops/events/{eventId}/readiness.
// - 스캐너 신선도(SEV2)·중복 입장 급증(SEV3): ops-svc GET /v1/ops/alerts?eventId=의 기존 경보 원천.
// - 현장 입장 현황(기기·구역·사유): ops-svc GET /v1/ops/events/{eventId}/gate-status(GateStatusPanel이 따로 읽는다).
// 아직 값이 오지 않는 지표는 맨 아래 '아직 준비 중인 지표'에 이름만 모은다.
// 30초마다 다시 읽고, 60초가 넘거나 새로 읽지 못하면 '오래된 값'과 까닭을 보인다. 관제는 감시만 한다.
import { useEffect, useState, type ReactNode } from 'react';
import { FRESHNESS, pollEvery } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';
import { readinessQuery } from '@/shared/api/readiness-query';
import { kstDateTime } from '@/shared/lib/kst';
import { kst } from './frame';
import { GateStatusPanel, gateStatusQuery } from './GateStatusPanel';
import { PendingWidgets } from './PendingWidgets';
import {
  ageText,
  elapsedText,
  entryLiveFailureText,
  entryLiveHasAny,
  entrySnapshotOf,
  entryStageOf,
  isEntryLiveHeld,
  isEntryLiveStale,
  type EntryAlert,
  type EntryLiveSnapshot,
  type EntrySchedule,
} from '../../model/entry-live';

/** 자동 갱신 간격. '오래된 값' 기준(60초)의 절반이라 두 번 놓치면 늦음으로 보인다 */
const REFRESH_MS = 30_000;
/** 'n초 전'·'오래된 값'을 다시 세는 간격 */
const TICK_MS = 10_000;

const STAGE_TEXT: Record<string, string> = { before: '입장 전', open: '입장 중', closed: '입장 마감', unknown: '세지 못함' };
const timeText = (iso: string | null): string => (iso && Number.isFinite(Date.parse(iso)) ? kstDateTime(iso) : '세지 못함');

/** 서버가 아직 세지 않는 것 */
const PENDING = [
  { title: '게이트 구역별 분당 입장', instead: '구역별 누적 입장은 위에서 봅니다' },
  { title: '잘못 거부했을 수 있는 스캔' },
  { title: '이상 표시 종류별 건수', instead: '처리하지 않은 표시의 합계는 위에서 봅니다' },
  { title: '책임자별 예외 통과', instead: '합계는 위에서 봅니다' },
  { title: '입장 시작 뒤 첫 입장 키 등록 비율' },
  { title: '스캔 판정 시간, 폐기 목록 판 차이' },
  { title: '기기에 스태프가 로그인했는지' },
  { title: '입장 마감 뒤 보고하지 않은 기기', instead: '올리지 못한 기록이 남은 기기는 위 표에서 봅니다' },
];

export interface EntryLiveViewProps {
  snapshot: EntryLiveSnapshot | null;
  failure: string | null;
  /** 새로 읽지 못해 이전 값을 그대로 보이는 중인가 */
  held: boolean;
  refreshing: boolean;
  nowMs: number;
  onRefresh: () => void;
  /** 일정·경보 아래에 그릴 현장 입장 현황 */
  children?: ReactNode;
}

/** 실제 값 입장 탭의 그림. 서버 값이 없으면 고정 수 대신 '세지 못함'을 그린다 */
export function EntryLiveView({ snapshot, failure, held, refreshing, nowMs, onRefresh, children }: EntryLiveViewProps) {
  const hasData = entryLiveHasAny(snapshot);
  const stale = snapshot !== null && (held || isEntryLiveStale(snapshot.updatedAt, nowMs));
  const slotState = snapshot === null ? 'loading' : hasData ? 'value' : 'fallback';
  const schedule: EntrySchedule | null = snapshot?.schedule ?? null;
  const alerts: EntryAlert[] | null = snapshot?.alerts ?? null;
  const stage = schedule ? entryStageOf(schedule, nowMs) : 'unknown';
  const scannerAlerts = alerts === null ? null : alerts.filter((a) => a.kind === 'SCANNER_STALE');
  const surgeAlerts = alerts === null ? null : alerts.filter((a) => a.kind === 'DUPLICATE_SURGE');
  const updatedText = snapshot === null || !hasData ? '아직 읽지 못했습니다' : `${kst(new Date(snapshot.updatedAt).toISOString())} · ${ageText(nowMs - snapshot.updatedAt)}`;
  const countText = (list: EntryAlert[] | null): string => (list === null ? '세지 못함' : `${list.length}건`);
  const alertSlo = (list: EntryAlert[] | null, breachedText: string): { className: string; text: string } => {
    if (list === null) return { className: 'slo slo-stale', text: '경보 목록을 읽지 못함' };
    if (list.length > 0) return { className: 'slo slo-breached', text: breachedText };
    return { className: 'slo slo-ok', text: '열린 경보 없음' };
  };
  const scannerSlo = alertSlo(scannerAlerts, 'SEV2 · 기준 2분 초과');
  const surgeSlo = alertSlo(surgeAlerts, 'SEV3 · 10분 10건 기준');

  return (
    <div className="col" data-slot-state={slotState} style={{ gap: 12 }}>
      <p className="row t-sm muted" style={{ gap: 8 }}>
        <i className="ic ic-info ic-16" aria-hidden="true" />
        관제는 지켜보기만 합니다. 이상 표시 처리·예외 통과·기기 배치는 현장 책임자와 파트너가 합니다.
      </p>

      <div className="row between wrap" role="group" aria-label="입장 값 갱신" style={{ gap: 8 }}>
        <span className="row wrap t-xs muted" style={{ gap: 8 }}>
          <span>
            마지막 갱신 <span className="num">{updatedText}</span>
          </span>
          {stale ? <span className="badge badge-warning">오래된 값</span> : null}
          {!stale && failure ? <span className="badge badge-warning">일부 값 없음</span> : null}
          {!stale && !failure && hasData ? <span className="badge badge-outline">방금 읽음</span> : null}
        </span>
        <button className="btn btn-outline btn-sm" type="button" onClick={onRefresh} disabled={refreshing}>
          <i className="ic ic-refresh" aria-hidden="true" />
          {refreshing ? '새로고침 중…' : '새로고침'}
        </button>
      </div>

      {hasData && failure ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">{held ? '지금 값을 읽지 못해 마지막으로 읽은 값을 보여 줍니다' : '일부 입장 값을 읽지 못했습니다'}</span>
            {failure}
          </div>
        </div>
      ) : null}

      {hasData && schedule?.unavailable ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">입장 일정을 세지 못함</span>
            {schedule.unavailable}
          </div>
        </div>
      ) : null}

      {snapshot === null ? (
        <p className="t-sm muted" role="status" aria-live="polite">
          입장 값을 불러오는 중입니다…
        </p>
      ) : null}

      {snapshot !== null && !hasData ? (
        <div className="col" style={{ gap: 8 }}>
          <div className="banner banner-danger" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">입장 값을 읽지 못했습니다</span>
              {failure ?? entryLiveFailureText(snapshot)}
            </div>
          </div>
          <div className="row">
            <button className="btn btn-outline btn-sm" type="button" onClick={onRefresh} disabled={refreshing}>
              <i className="ic ic-refresh" aria-hidden="true" />
              {refreshing ? '다시 읽는 중…' : '다시 시도'}
            </button>
          </div>
        </div>
      ) : null}

      {snapshot !== null && hasData ? (
        <>
          <div role="group" aria-label="입장 일정과 경보" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 }}>
            <div className="stat">
              <span className="stat-label">현재 단계</span>
              <span className="stat-value">{STAGE_TEXT[stage] ?? '세지 못함'}</span>
              <span className="stat-meta">
                {snapshot.scheduleError ?? (schedule?.unavailable ?? '판매와 입장 시각으로 정합니다')}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">입장 시작</span>
              <span className="stat-value">{timeText(schedule?.entryOpensAt ?? null)}</span>
              <span className="stat-meta">
                {schedule?.entryOpensAt ? '판매 설정의 입장 시작' : (snapshot.scheduleError ?? schedule?.unavailable ?? '입장 시작 시각을 읽지 못했습니다')}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">입장 마감</span>
              <span className="stat-value">{schedule?.entryClosedAt ? timeText(schedule.entryClosedAt) : schedule ? '아직 마감 전' : '세지 못함'}</span>
              <span className="stat-meta">
                {snapshot.scheduleError ?? (schedule?.entryClosedAt ? '입장 기록을 마감한 때' : '마감하면 시각이 보입니다')}
              </span>
            </div>
            <div className={`stat${scannerAlerts !== null && scannerAlerts.length > 0 ? ' is-breached' : ''}`}>
              <span className="stat-label">스캐너 신선도 경보</span>
              <span className="stat-value">{countText(scannerAlerts)}</span>
              <span className={scannerSlo.className}>{scannerSlo.text}</span>
              <span className="stat-meta">
                {scannerAlerts === null ? (snapshot.alertsError ?? '경보 목록을 읽지 못했습니다') : '2분 넘게 명단을 새로 받지 못한 기기'}
              </span>
            </div>
            <div className={`stat${surgeAlerts !== null && surgeAlerts.length > 0 ? ' is-breached' : ''}`}>
              <span className="stat-label">중복 입장 급증</span>
              <span className="stat-value">{countText(surgeAlerts)}</span>
              <span className={surgeSlo.className}>{surgeSlo.text}</span>
              <span className="stat-meta">
                {surgeAlerts === null ? (snapshot.alertsError ?? '경보 목록을 읽지 못했습니다') : (surgeAlerts[0]?.title ?? '같은 티켓이 여러 번 찍히는 일')}
              </span>
            </div>
          </div>

          {alerts === null ? null : alerts.length === 0 ? (
            <p className="t-sm muted" role="status">
              지금 열린 스캐너 신선도·중복 입장 급증 경보가 없습니다.
            </p>
          ) : (
            <ul className="col" style={{ gap: 8 }} aria-label="입장 경보">
              {alerts.map((a, i) => (
                <li key={`${a.alertId}-${i}`} className="banner banner-warning" role="status">
                  <i className={`ic ${a.kind === 'SCANNER_STALE' ? 'ic-wifi-off' : 'ic-flag'}`} aria-hidden="true" />
                  <div className="banner-body">
                    <span className="banner-title">
                      {a.severity || 'SEV'} · {a.kind === 'SCANNER_STALE' ? '스캐너 동기화' : '중복 입장 급증'}
                    </span>
                    {a.title || '경보 제목을 읽지 못했습니다'}
                    {a.startsAt ? ` · 시작 ${timeText(a.startsAt)} · ${elapsedText(a.startsAt, nowMs)}` : ' · 시작 시각을 읽지 못했습니다'}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      {children}
      <PendingWidgets items={PENDING} />
    </div>
  );
}

const entryAlertsQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/alerts', { query: { eventId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsAlerts({ eventId }, { signal })),
    ...FRESHNESS.account,
  });

export function EntryLive({ eventId }: { eventId: string }) {
  const poll = { refetchInterval: pollEvery(REFRESH_MS) };
  const readiness = useQuery({ ...readinessQuery(eventId), ...poll });
  const alerts = useQuery({ ...entryAlertsQuery(eventId), ...poll });
  const queries = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([readiness.refetch(), alerts.refetch(), queries.refetchQueries({ queryKey: gateStatusQuery(eventId).queryKey })]);
    setRefreshing(false);
  };

  const isWaiting = readiness.isPending || alerts.isPending;
  const snapshot = isWaiting ? null : entrySnapshotOf(readiness, alerts);
  const hasProblem = snapshot !== null && (snapshot.scheduleError !== null || snapshot.alertsError !== null);
  // 막 받은 값이 마지막으로 센 시각보다 새것일 수 있다
  const nowMs = Math.max(tick, snapshot?.updatedAt ?? 0);
  const isEntryOpen = snapshot?.schedule ? entryStageOf(snapshot.schedule, nowMs) === 'open' : false;
  return (
    <EntryLiveView
      snapshot={snapshot}
      failure={hasProblem ? entryLiveFailureText(snapshot) : null}
      held={isEntryLiveHeld(readiness, alerts)}
      refreshing={refreshing}
      nowMs={nowMs}
      onRefresh={() => void refresh()}
    >
      <GateStatusPanel eventId={eventId} refreshMs={REFRESH_MS} nowMs={nowMs} isEntryOpen={isEntryOpen} />
    </EntryLiveView>
  );
}
