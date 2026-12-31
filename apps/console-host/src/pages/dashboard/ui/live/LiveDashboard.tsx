// SCR-029 중앙 관제 대시보드의 실제 값 화면(/dashboard?event=&tab=, d5 §7.2). 견본 보드(?state=)와는 파일을 나눠 두고 아무것도 나눠 쓰지 않는다.
// ?tab=이 없으면 서버가 정한 회차 단계(GET /v1/ops/events/{eventId}/readiness)의 탭을 연다.
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useSearchParams } from 'react-router';
import { EventStart, useSelectedEvent } from '@/features/event-picker';
import { useHideAssistant } from '@/widgets/analysis-assistant';
import { useHost } from '@/features/preview-host';
import { reloadAlerts } from '@/shared/api/live';
import { readinessQuery } from '@/shared/api/readiness-query';
import { useLayout } from '@/shared/lib/layout';
import { useDocumentTitle } from '@/shared/lib/title';
import { useLiveHost } from '@/shared/model/live-host';
import { useMainStyle } from '@/shared/model/shell';
import { isTabKey, tabOfStage, type TabKey } from '../../model/live-stage';
import { ReadPending } from '../ReadState';
import { AutoActionPanel } from './AutoActionPanel';
import { BudgetExhaustedGuide } from './BudgetExhaustedGuide';
import { IncidentTodoBanner } from './incident/IncidentTodoBanner';
import { ControlBanner } from './ControlBanner';
import { DashboardReadySignal } from './DashboardReadySignal';
import { EntryLive } from './EntryLive';
import { LiveAlertPanel } from './LiveAlertPanel';
import { LiveHeader } from './LiveHeader';
import { LiveTabs } from './LiveTabs';
import { ReadinessPanel } from './ReadinessPanel';
import { WidgetBoard } from './WidgetBoard';

const ReportTab = lazy(() => import(/* webpackChunkName: "scr-029-report" */ './report/ReportTab').then((m) => ({ default: m.ReportTab })));

/** 위 상태 바의 경보 링크(#w-alert)로 오면 그 자리로 옮긴다. 같은 링크를 다시 눌러도 옮긴다 */
function useScrollToHash(): void {
  const { hash, key } = useLocation();
  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    target?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: true });
  }, [hash, key]);
}

function Alerts({ eventId }: { eventId: string | null }) {
  const alerts = useLiveHost((s) => s.alerts);
  const isKnown = useLiveHost((s) => s.alertsKnown);
  return <LiveAlertPanel alerts={alerts} eventId={eventId} known={isKnown} onRetry={reloadAlerts} />;
}

function IdleNotice() {
  return (
    <section className="widget" data-slot-state="value">
      <div className="state" style={{ padding: '56px 24px' }}>
        <span className="state-icon">
          <i className="ic ic-chart" aria-hidden="true" />
        </span>
        <h2 className="t-lg">이 회차는 지금 지켜볼 단계가 아닙니다</h2>
        <p className="t-sm muted">판매 시작 30분 전부터 단계가 정해집니다. 위 탭으로 단계마다의 값을 열어 볼 수 있습니다.</p>
      </div>
    </section>
  );
}

function tabContent(tab: TabKey, eventId: string, role: string): ReactNode {
  switch (tab) {
    case 't30':
      return <ReadinessPanel eventId={eventId} role={role} />;
    case 't0':
    case 'live':
      return (
        <>
          <BudgetExhaustedGuide eventId={eventId} />
          <WidgetBoard tab={tab} eventId={eventId} />
        </>
      );
    case 'after':
      return (
        <Suspense fallback={<ReadPending text="리포트 화면을 불러오는 중입니다…" />}>
          <ReportTab eventId={eventId} />
        </Suspense>
      );
    case 'entry':
      return <EntryLive key={eventId} eventId={eventId} />;
  }
}

/** 걸린 자동 조치를 맨 위에 보이는 탭(d5 §7.2) */
const AUTO_ACTION_TABS: readonly TabKey[] = ['t30', 't0', 'live'];

function EventBoard({ eventId, role }: { eventId: string; role: string }) {
  const [params] = useSearchParams();
  const { data, isPending } = useQuery(readinessQuery(eventId));
  const now = tabOfStage(data?.stage);
  const asked = params.get('tab');
  // 단계를 모르면 T=0부터 보인다. 단계 배지가 '받지 못함'이라고 알린다
  const byStage = data ? now : 't0';
  const tab = isTabKey(asked) ? asked : byStage;
  const isDeciding = !isTabKey(asked) && isPending;
  // 급한 조작과 경보를 가리지 않게, 어느 탭인지 정해지기 전에도 숨긴다(ADR-0669 결정 1)
  useHideAssistant(isDeciding || tab === 't0' || tab === 'live');
  return (
    <>
      <LiveTabs selected={isDeciding ? null : tab} now={now} />
      <Alerts eventId={eventId} />
      <IncidentTodoBanner eventId={eventId} role={role} />
      {isDeciding ? <ReadPending text="회차 단계를 확인하는 중입니다…" /> : null}
      {!isDeciding && tab === null ? <IdleNotice /> : null}
      {!isDeciding && tab !== null ? (
        <div className="col" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} data-live-board={tab} style={{ gap: 12 }}>
          {AUTO_ACTION_TABS.includes(tab) ? <AutoActionPanel /> : null}
          {tabContent(tab, eventId, role)}
        </div>
      ) : null}
    </>
  );
}

export function LiveDashboard() {
  useDocumentTitle('중앙 관제 대시보드');
  const layout = useLayout();
  useMainStyle(layout === 'phone' ? undefined : { gap: 12 }, `dashboard-${layout}`);
  useScrollToHash();
  const eventId = useSelectedEvent('dashboard');
  const { role } = useHost().session;
  const control = useLiveHost((s) => s.control);
  return (
    <>
      <DashboardReadySignal />
      <div className="col" data-dashboard-board="" style={{ gap: 12 }}>
        <LiveHeader eventId={eventId} />
        {eventId ? <ControlBanner control={control} /> : null}
        {role === 'viewer' ? <p className="t-xs muted">읽기 전용(열람자)입니다. 판정·명령·결정 기록은 할 수 없습니다.</p> : null}
        {eventId ? (
          <EventBoard key={eventId} eventId={eventId} role={role} />
        ) : (
          // 회차를 고르지 않은 첫 화면: 빈 위젯을 늘어놓지 않고 고르기와 경보만 보인다
          <>
            <EventStart title="지켜볼 회차 고르기" />
            <Alerts eventId={null} />
          </>
        )}
      </div>
    </>
  );
}
