'use client';
// 관제 입장 탭(SCR-029 tab=entry)의 실제 값(F-05-8 GAT-360).
// - 회차 단계·입장 시작·마감: ops-svc GET /v1/ops/events/{eventId}/readiness.
// - 스캐너 신선도(SEV2)·중복 입장 급증(SEV3): ops-svc GET /v1/ops/alerts?eventId=의 기존 경보 원천.
// 계약에 없는 기기 이름·구역·동기화 경과·건수는 그리지 않고 '원천 없음' 자리로 밝힌다.
// 30초마다 다시 읽고, 60초가 넘거나 새로 읽지 못하면 '오래된 값'과 까닭을 보인다. 관제는 감시만 한다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import {
  ageText,
  elapsedText,
  entryLiveFailureText,
  entryLiveHasAny,
  entrySourceErrorText,
  entryStageOf,
  isEntryLiveStale,
  loadEntryLive,
  type EntryAlert,
  type EntryLiveSnapshot,
  type EntrySchedule,
} from '../../model/entry-live';

const ops = () => import('@peaket/api-client/endpoints/ops');

/** 자동 갱신 간격. '오래된 값' 기준(60초)의 절반이라 두 번 놓치면 늦음으로 보인다 */
const REFRESH_MS = 30_000;
/** 'n초 전'·'오래된 값'을 다시 세는 간격 */
const TICK_MS = 10_000;

const STAGE_TEXT: Record<string, string> = { before: '입장 전', open: '입장 중', closed: '입장 마감', unknown: '세지 못함' };
const KST_DAY = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const KST_CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

const kstDay = (iso: string | null): string => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '세지 못함';
  return `${KST_DAY.format(new Date(iso))} KST`;
};
const kstClock = (ms: number): string => `${KST_CLOCK.format(new Date(ms))} KST`;

export interface EntryLiveViewProps {
  snapshot: EntryLiveSnapshot | null;
  failure: string | null;
  /** 새로 읽지 못해 이전 값을 그대로 보이는 중인가 */
  held: boolean;
  refreshing: boolean;
  nowMs: number;
  onRefresh: () => void;
}

/** 실제 값 입장 탭의 그림. 서버 값이 없으면 고정 수 대신 '세지 못함'/'원천 없음'만 그린다 */
export function EntryLiveView({ snapshot, failure, held, refreshing, nowMs, onRefresh }: EntryLiveViewProps) {
  const hasData = entryLiveHasAny(snapshot);
  const stale = snapshot !== null && (held || isEntryLiveStale(snapshot.updatedAt, nowMs));
  const slotState = snapshot === null ? 'loading' : hasData ? 'value' : 'fallback';
  const schedule: EntrySchedule | null = snapshot?.schedule ?? null;
  const alerts: EntryAlert[] | null = snapshot?.alerts ?? null;
  const stage = schedule ? entryStageOf(schedule, nowMs) : 'unknown';
  const scannerAlerts = alerts === null ? null : alerts.filter((a) => a.kind === 'SCANNER_STALE');
  const surgeAlerts = alerts === null ? null : alerts.filter((a) => a.kind === 'DUPLICATE_SURGE');
  const updatedText = snapshot === null || !hasData ? '아직 읽지 못했습니다' : `${kstClock(snapshot.updatedAt)} · ${ageText(nowMs - snapshot.updatedAt)}`;
  const countText = (list: EntryAlert[] | null): string => (list === null ? '세지 못함' : `${list.length}건`);
  const alertSlo = (list: EntryAlert[] | null, breachedText: string): { className: string; text: string } => {
    if (list === null) return { className: 'slo slo-stale', text: '경보 목록을 읽지 못함' };
    if (list.length > 0) return { className: 'slo slo-breached', text: breachedText };
    return { className: 'slo slo-ok', text: '열린 경보 없음' };
  };
  const scannerSlo = alertSlo(scannerAlerts, 'SEV2 · 기준 2분 초과');
  const surgeSlo = alertSlo(surgeAlerts, 'SEV3 · 10분 10건 기준');

  return (
    <div className="col" role="tabpanel" id="panel-entry" aria-labelledby="tab-entry" data-slot-state={slotState} style={{ gap: 12 }}>
      <p className="row t-sm muted" style={{ gap: 8 }}>
        <i className="ic ic-info ic-16" aria-hidden="true" />
        관제는 감시만 합니다. 이상 표시 처리·예외 통과·기기 배치는 현장 책임자와 파트너가 합니다.
      </p>

      <div className="row between wrap" role="group" aria-label="입장 값 갱신" style={{ gap: 8 }}>
        <span className="row wrap t-xs muted" style={{ gap: 8 }}>
          <span>
            마지막 갱신 <span className="num">{updatedText}</span>
          </span>
          {stale ? <span className="badge badge-warning">오래된 값</span> : null}
          {!stale && failure ? <span className="badge badge-warning">일부 원천 없음</span> : null}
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
                {snapshot.scheduleError ?? (schedule?.stage ? `readiness stage ${schedule.stage}` : (schedule?.unavailable ?? '회차 단계를 읽지 못했습니다'))}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">입장 시작</span>
              <span className="stat-value">{kstDay(schedule?.entryOpensAt ?? null)}</span>
              <span className="stat-meta">
                {schedule?.entryOpensAt ? 'readiness.schedule.entryOpensAt' : (snapshot.scheduleError ?? schedule?.unavailable ?? '입장 시작 시각을 읽지 못했습니다')}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">입장 마감</span>
              <span className="stat-value">{schedule?.entryClosedAt ? kstDay(schedule.entryClosedAt) : schedule ? '아직 마감 전' : '세지 못함'}</span>
              <span className="stat-meta">
                {schedule?.entryClosedAt ? 'readiness.schedule.entryClosedAt' : (snapshot.scheduleError ?? '아직 마감 전이거나 일정이 없습니다')}
              </span>
            </div>
            <div className={`stat${scannerAlerts !== null && scannerAlerts.length > 0 ? ' is-breached' : ''}`}>
              <span className="stat-label">스캐너 신선도 경보</span>
              <span className="stat-value">{countText(scannerAlerts)}</span>
              <span className={scannerSlo.className}>{scannerSlo.text}</span>
              <span className="stat-meta">
                {scannerAlerts === null ? (snapshot.alertsError ?? '경보 목록을 읽지 못했습니다') : 'sourceKind scanner-freshness:* · 기기별 경과는 응답에 없음'}
              </span>
            </div>
            <div className={`stat${surgeAlerts !== null && surgeAlerts.length > 0 ? ' is-breached' : ''}`}>
              <span className="stat-label">중복 입장 급증</span>
              <span className="stat-value">{countText(surgeAlerts)}</span>
              <span className={surgeSlo.className}>{surgeSlo.text}</span>
              <span className="stat-meta">
                {surgeAlerts === null ? (snapshot.alertsError ?? '경보 목록을 읽지 못했습니다') : (surgeAlerts[0]?.title ?? 'sourceKind duplicate-surge:*')}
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
                    {a.startsAt ? ` · 시작 ${kstDay(a.startsAt)} · ${elapsedText(a.startsAt, nowMs)}` : ' · 시작 시각을 읽지 못했습니다'}
                    {a.kind === 'SCANNER_STALE' ? <span className="t-xs muted"> · 기기 이름·구역·동기화 경과는 경보 목록 응답에 없습니다</span> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      <section className="widget" role="region" aria-labelledby="w-entry-src" data-source="unavailable" data-slot-state="fallback">
        <div className="widget-head wrap">
          <h2 className="t-sm fw-b" id="w-entry-src">
            원천 없음
          </h2>
          <span className="badge badge-outline">원천 없음</span>
        </div>
        <div className="widget-body grow" style={{ gap: 8 }}>
          <p className="t-xs muted">readiness·alerts 응답에 없는 입장 지표입니다. 고정값을 그리지 않고 원천이 붙을 때까지 이 자리를 비웁니다.</p>
          <ul className="col t-sm" style={{ gap: 6 }}>
            <li>로그인·준비 기기 수, 기기 이름·게이트 구역 — 응답에 기기 목록이 없습니다.</li>
            <li>기기별 마지막 동기화 경과, 업로드 대기 — 경보는 기준 초과만 알리고 경과·대기 건수를 싣지 않습니다.</li>
            <li>게이트 구역별 분당 입장 — 응답에 없습니다.</li>
            <li>거부 사유·오거부 후보·확인 필요 건수 — 응답에 없습니다.</li>
            <li>이상 표시 4종 건수 — 중복 입장 급증 경보 1건만 있고 종류별 집계는 없습니다.</li>
            <li>부스 재발급·예외 통과, 첫 키 등록 비율, 판정 p95, 폐기 목록 버전 차이 — 응답에 없습니다.</li>
            <li>입장 기록 마감 뒤 미보고 기기 — 응답에 없습니다.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}

type LoadMode = 'initial' | 'manual' | 'auto';

export function EntryLive({ eventId }: { eventId: string | null }) {
  const [snapshot, setSnapshot] = useState<EntryLiveSnapshot | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const latest = useRef<EntryLiveSnapshot | null>(null);
  const generation = useRef(0);

  const run = useCallback(
    async (mode: LoadMode): Promise<void> => {
      const gen = ++generation.current;
      setRefreshing(mode === 'manual');
      setNowMs(Date.now());
      const fail = (text: string): void => {
        if (gen !== generation.current) return;
        if (latest.current !== null) {
          setFailure(text);
          setHeld(true);
          return;
        }
        const empty: EntryLiveSnapshot = { schedule: null, scheduleError: text, alerts: null, alertsError: null, updatedAt: Date.now() };
        latest.current = empty;
        setSnapshot(empty);
        setFailure(text);
        setHeld(false);
      };
      try {
        if (!eventId) {
          fail('회차를 고르면 입장 값을 읽습니다');
          return;
        }
        if (!ensureConsoleApi() || !opsApiAvailable()) {
          fail('관제 API 주소가 없어 입장 값을 세지 못합니다');
          return;
        }
        const { getOpsEventReadiness, listOpsAlerts } = await ops();
        const next = await loadEntryLive(
          {
            readiness: async (id) => (await getOpsEventReadiness(id)).data,
            alerts: async (id) => (await listOpsAlerts({ eventId: id })).data,
          },
          eventId,
        );
        if (gen !== generation.current) return;
        const problem = next.scheduleError !== null || next.alertsError !== null;
        // 한쪽이라도 실패하면 마지막으로 함께 읽은 값을 그대로 두고 '오래된 값'으로 보인다
        if (problem && latest.current !== null) {
          setFailure(entryLiveFailureText(next));
          setHeld(true);
          return;
        }
        latest.current = next;
        setSnapshot(next);
        setFailure(problem ? entryLiveFailureText(next) : null);
        setHeld(false);
      } catch (e) {
        fail(entrySourceErrorText('입장 값', e));
      } finally {
        if (gen === generation.current) setRefreshing(false);
      }
    },
    [eventId],
  );

  useEffect(() => {
    generation.current += 1;
    latest.current = null;
    setSnapshot(null);
    setFailure(null);
    setHeld(false);
    void run('initial');
    const refresh = setInterval(() => {
      void run('auto');
    }, REFRESH_MS);
    return () => {
      clearInterval(refresh);
    };
  }, [run]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => {
      clearInterval(tick);
    };
  }, []);

  return <EntryLiveView snapshot={snapshot} failure={failure} held={held} refreshing={refreshing} nowMs={nowMs} onRefresh={() => void run('manual')} />;
}
