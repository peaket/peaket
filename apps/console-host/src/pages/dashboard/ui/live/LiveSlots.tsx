// 실제 값 화면(ctx.live)에서 ui/live 부품을 데이터와 잇는 작은 자리들(F-03-3 OPS-380).
// - 위젯 값: 위젯 조회(GET /v1/ops/widgets/{key}, 처음 그릴 때) + 위젯 흐름(보이는 동안) — 원격 위젯과 같은 통로(slotFor)
// - T-30분 점검: GET /v1/ops/events/{eventId}/readiness로 처음 채우고 위젯 키 ops-readiness.checklist로 항목·미리 보기를 바꾼다. 판정은 POST …/go-no-go-judgements
// - 경보 패널·배너: 호스트 alerts·control 슬라이스(늘 여는 흐름)
// - 원천이 없는 위젯(서버 키 없음): 고정 숫자 대신 '원천 없음' 카드(LiveNoSource). 위젯 아홉의 표는 model/live-widgets.ts.
// 서버 그리기·첫 그림에서는 효과가 돌기 전이라 '불러오는 중' 자리를 그린다. 값이 오래되면(5초 초과) '오래된 값'을 단다.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { WidgetKey } from '@peaket/console-contract';
import { ensureConsoleApi } from '@/shared/api';
import { slotFor } from '@/shared/api/live';
import { recentRange } from '@/shared/lib/links';
import { useLiveHost } from '@/shared/model/live-host';
import { BudgetWidget, type BudgetValue } from './BudgetWidget';
import { ControlBanner } from './ControlBanner';
import { DiagnosticsRow, type DiagnosticsValue } from './DiagnosticsRow';
import { JudgementDialog } from './JudgementDialog';
import { LiveAlertPanel } from './LiveAlertPanel';
import { ReadinessChecklist, type Readiness } from './ReadinessChecklist';
import { SaturationWidget, type SaturationValue } from './SaturationWidget';
import { DetailAnchor, fmt, FreshnessBadge, isUnavailable, JudgementLine, kst, SourceUnavailableCard } from './frame';
import { FailCard } from '../WidgetSlot';
import { liveValueStateOf, type LiveValueState } from '../../model/live-widgets';

/** 위젯 값 하나의 지금 상태: 값·오류·다시 시도 */
export interface LiveWidgetResult<T> {
  value: T | undefined;
  failed: boolean;
  state: LiveValueState;
  /** 그 칸만 위젯 조회를 다시 읽는다(흐름 구독은 그대로) */
  reload: () => void;
}

/** 위젯 키 하나의 지금 값(없으면 undefined = 아직 받지 않음) */
export function useWidgetValue<T>(key: string, eventId: string | null): T | undefined {
  return useWidgetResult<T>(key, eventId).value;
}

/**
 * 위젯 키 하나의 값·오류·상태. 조회가 실패하면 그 칸만 [다시 시도]로 다시 읽고,
 * 구독이 값을 주면 오류를 지운다. 값의 at이 5초를 넘으면 '오래된 값'이다(오래된 값도 그대로 보인다).
 */
export function useWidgetResult<T>(key: string, eventId: string | null): LiveWidgetResult<T> {
  const slot = useMemo(() => slotFor(`live-${key}`), [key]);
  const [value, setValue] = useState<T | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => () => slot.dispose(), [slot]);
  useEffect(() => {
    let alive = true;
    setValue(undefined);
    setFailed(false);
    slot.services.data
      .query<T>(key as WidgetKey, { eventId })
      .then((v) => {
        if (alive) setValue((cur) => cur ?? v);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    const stop = slot.services.data.subscribe<T>(key as WidgetKey, {}, (v) => {
      if (alive) {
        setFailed(false);
        setValue(v);
      }
    });
    return () => {
      alive = false;
      stop();
    };
  }, [slot, key, eventId, attempt]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const probe = value as unknown as { error?: string; at?: string } | undefined;
  return { value, failed, state: liveValueStateOf(probe, failed, now), reload };
}

/** 값의 at(오래된 값 표시에 쓴다) */
function atOf(value: unknown): string | undefined {
  return (value as { at?: string } | undefined)?.at;
}

/** 원천이 없는 위젯 자리(서버 키 없음). 고정 숫자를 그리지 않는다 */
export function LiveNoSource(p: { id: string; title: string; origin: string; reason: string; eventId: string | null; kind?: 'grafana' | 'sentry'; style?: CSSProperties; widget?: string }) {
  return <SourceUnavailableCard {...p} range={recentRange()} />;
}

export function LiveBudgetSlot({ eventId, id }: { eventId: string | null; id: string }) {
  const r = useWidgetResult<BudgetValue>('ops-budget.journeys', eventId);
  if (r.state === 'error') return <FailCard title="여정별 남은 허용 실패·소진 배수" onRetry={r.reload} />;
  const value = r.value ?? { error: 'source-unavailable' as const, eventId };
  return (
    <BudgetWidget
      id={id}
      value={value}
      range={recentRange()}
      loading={r.value === undefined}
      state={r.value === undefined ? 'loading' : isUnavailable(r.value) ? 'fallback' : 'value'}
      status={<><FreshnessBadge at={atOf(r.value)} />{r.value !== undefined && isUnavailable(r.value) ? <span className="slo slo-stale">원천 없음</span> : null}</>}
    />
  );
}

export function LiveSaturationSlot({ eventId, id }: { eventId: string | null; id: string }) {
  const r = useWidgetResult<SaturationValue>('ops-saturation.summary', eventId);
  if (r.state === 'error') return <FailCard title="포화도 요약" onRetry={r.reload} />;
  const value = r.value ?? { error: 'source-unavailable' as const, eventId };
  return (
    <SaturationWidget
      id={id}
      value={value}
      range={recentRange()}
      loading={r.value === undefined}
      state={r.value === undefined ? 'loading' : isUnavailable(r.value) ? 'fallback' : 'value'}
      status={<FreshnessBadge at={atOf(r.value)} />}
    />
  );
}

export function LiveDiagnosticsSlot({ eventId, id }: { eventId: string | null; id: string }) {
  const r = useWidgetResult<DiagnosticsValue>('ops-diagnostics.summary', eventId);
  if (r.state === 'error') return <FailCard title="진단 힌트" onRetry={r.reload} />;
  const value = r.value ?? { error: 'source-unavailable' as const, eventId };
  return (
    <DiagnosticsRow
      id={id}
      value={value}
      range={recentRange()}
      loading={r.value === undefined}
      state={r.value === undefined ? 'loading' : isUnavailable(r.value) ? 'fallback' : 'value'}
      status={<FreshnessBadge at={atOf(r.value)} />}
    />
  );
}

export function LiveAlertSlot({ style }: { style?: CSSProperties }) {
  const alerts = useLiveHost((s) => s.alerts);
  const eventId = useLiveHost((s) => s.scope.eventId);
  const known = useLiveHost((s) => s.alertsKnown);
  return <LiveAlertPanel alerts={alerts} eventId={eventId} known={known} style={style} />;
}

export function LiveControlBanner() {
  const control = useLiveHost((s) => s.control);
  return <ControlBanner control={control} />;
}

const CONTROL_TEXT: Record<string, string> = {
  ok: '정상',
  paused: '일시정지',
  'raise-stopped': '자동 증액 멈춤',
  'no-input': '입력 없음',
  'emergency-stop': '긴급 정지',
  unknown: '받지 못함',
};

/** T=0 탭 '자동 제어' 위젯(호스트 control 슬라이스) */
export function LiveControlCard({ eventId }: { eventId: string | null }) {
  const c = useLiveHost((s) => s.control);
  const tone = c.kind === 'ok' ? 'slo slo-ok' : c.kind === 'unknown' ? 'slo slo-stale' : c.kind === 'raise-stopped' || c.kind === 'paused' ? 'slo slo-burning' : 'slo slo-breached';
  return (
    <section className="widget" role="region" aria-labelledby="w-ctl" data-slot-state="value">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="w-ctl">
          자동 제어
        </h2>
        <div className="actions" style={{ gap: 12 }}>
          <span className={tone}>{CONTROL_TEXT[c.kind] ?? '받지 못함'}</span>
          <DetailAnchor title="자동 제어" panel="control" eventId={eventId} range={recentRange()} />
        </div>
      </div>
      <div className="widget-body grow" style={{ gap: 6 }}>
        <ul className="col t-xs" style={{ gap: 6 }}>
          <li className="row between">
            <span>지금 동시 입장 목표</span>
            <span className="num">{typeof c.targetNow === 'number' ? `${fmt(c.targetNow)}명` : '—'}</span>
          </li>
          {c.since ? (
            <li className="row between">
              <span>입력 없음 시작</span>
              <span className="num">{kst(c.since)}</span>
            </li>
          ) : null}
          {c.inputStaleKinds && c.inputStaleKinds.length > 0 ? (
            <li className="row between">
              <span>없는 입력</span>
              <span>{c.inputStaleKinds.join('·')}</span>
            </li>
          ) : null}
          {c.budgetHoldAt ? (
            <li className="row between">
              <span>버짓 연동 감축</span>
              <span className="num">{kst(c.budgetHoldAt)}</span>
            </li>
          ) : null}
          <li className="row between">
            <span>읽은 시각</span>
            <span className="num">{c.updatedAt ? kst(c.updatedAt) : '—'}</span>
          </li>
        </ul>
        <JudgementLine widgetKey="ops-control.status" />
      </div>
    </section>
  );
}

const problemText = (e: unknown): string => {
  const p = e as { status?: number; data?: { type?: string; title?: string } } | null;
  const type = String(p?.data?.type ?? '');
  if (type.endsWith('/judgement-window-closed')) return '판정 창(오픈 30분 전~20분 전) 밖이라 기록하지 않았습니다';
  if (type.endsWith('/recommended-reason-required')) return '실패한 권고 항목의 사유를 적어 주세요';
  if (p?.status === 403) return '이 역할로는 판정할 수 없습니다';
  return p?.data?.title ?? '판정을 기록하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
};

/** T-30분 점검 탭(체크리스트·판정 자리·대화상자) */
export function LiveReadinessPanel({ eventId, role }: { eventId: string | null; role: string | null | undefined }) {
  const [readiness, setReadiness] = useState<Readiness | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [reload, setReload] = useState(0);
  const live = useWidgetResult<{ items?: Readiness['items']; preview?: Readiness['preview']; error?: string; at?: string }>('ops-readiness.checklist', eventId);

  useEffect(() => {
    let alive = true;
    if (!eventId || !ensureConsoleApi()) return undefined;
    void import('@peaket/api-client/endpoints/ops')
      .then(({ getOpsEventReadiness }) => getOpsEventReadiness(eventId))
      .then((r) => {
        if (alive) {
          setReadiness(r.data as unknown as Readiness);
          setFailed(false);
        }
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [eventId, reload]);

  // 위젯 흐름의 항목·미리 보기로 바꾼다(원천 실패 값이면 그대로 둔다)
  const liveValue = live.value;
  const shown: Readiness | undefined = readiness && liveValue && Array.isArray(liveValue.items) && liveValue.preview ? { ...readiness, items: liveValue.items, preview: liveValue.preview } : readiness;

  const submit = async (recommendedReasons: Record<string, string>) => {
    if (!eventId || !ensureConsoleApi()) return;
    setBusy(true);
    setError(undefined);
    try {
      const { createOpsGoNoGoJudgement } = await import('@peaket/api-client/endpoints/ops');
      await createOpsGoNoGoJudgement(eventId, { recommendedReasons });
      setOpen(false);
      setReload((n) => n + 1);
    } catch (e) {
      setError(problemText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!shown) {
    return (
      <section className={failed ? 'widget is-error' : 'widget'} role="region" aria-labelledby="w-pf" style={{ gridColumn: '1 / -1' }} data-slot-state={failed || !eventId ? 'fallback' : 'loading'}>
        <div className="widget-head wrap">
          <h2 className="t-sm fw-b" id="w-pf">
            T-30분 점검
          </h2>
          <div className="actions">
            <DetailAnchor title="T-30분 점검" panel="readiness" eventId={eventId} range={recentRange()} />
          </div>
        </div>
        <div className="widget-body" style={{ gap: 8 }}>
          <p className="t-xs muted" role={failed ? 'alert' : 'status'}>
            {!eventId ? '회차를 고르면 점검 값을 읽습니다.' : failed ? '점검 값을 받지 못했습니다(core-svc 판매 설정·지표 창고). 그 칸만 다시 읽을 수 있습니다.' : '점검 값을 불러오는 중입니다…'}
          </p>
          {failed ? (
            <button className="btn btn-outline btn-sm" type="button" onClick={() => setReload((n) => n + 1)}>
              <i className="ic ic-refresh" aria-hidden="true" />
              다시 시도
            </button>
          ) : null}
        </div>
      </section>
    );
  }
  return (
    <>
      <ReadinessChecklist readiness={shown} role={role} onJudge={() => setOpen(true)} status={<FreshnessBadge at={liveValue?.at} />} />
      {open ? <JudgementDialog readiness={shown} onSubmit={(r) => void submit(r)} onClose={() => setOpen(false)} busy={busy} {...(error ? { error } : {})} /> : null}
    </>
  );
}
