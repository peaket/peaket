// SCR-029 중앙 관제 대시보드(/dashboard?event=&tab=, d5 §7.2). 보드 SCR-029-d(데스크톱 xl 4열)·lg(1280~1439 3열)·t(태블릿 2열)·m(휴대폰 접힌 목록)을 배치마다 옮겼다.
// 데스크톱의 T=0·판매 중 탭 위젯 일부는 원격 위젯 패키지(@peaket/widget-queue·purchase)로 그리고, 경보 패널은 ds AlertPanel이다.
// 위 상태 바(단계·자동 제어·자동 조치·SEV·시계·역할)는 퍼블리싱 화면에서만 보드의 머리 분기대로 상태마다 호스트 값을 덮어쓴다. 실제 값 화면은 서버 값만 쓰고
// ?tab=이 없으면 서버가 정한 회차 단계(GET /v1/ops/events/{eventId}/readiness)의 탭을 연다. 판매 설정이 없는 회차는 '대상 없음'(F-03-3 OPS-380).
// 보드 그림 셋(board-d·t·m)은 배치에 맞는 것만 늦게 싣는다(화면 덩어리 80KB [가정] 안, FE-T25, ADR-0361 결정 10). 상태 값(vals-*)만 바로 가져온다.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { previewHref } from '@peaket/ds/Preview';
import { OPERATORS } from '@/entities/operator';
import { useBoardPage } from '@/shared/lib/board';
import { useIsXl } from '@/shared/lib/layout';
import { usePreviewKeep } from '@/shared/lib/preview';
import { useHost, usePreviewHost, type HostPatch } from '@/features/preview-host';
import { useMainStyle } from '@/shared/model/shell';
import { opsApiAvailable } from '@/shared/api';
import { setLiveEvent } from '@/shared/api/live';
import { useLiveHost } from '@/shared/model/live-host';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { DEFAULT, STATES, TAB_STATE, type State } from '../states';

/** 서버 단계(readiness stage) → 그 탭의 대표 상태 */
const STAGE_STATE: Record<string, State> = { t30: TAB_STATE.t30, t0: TAB_STATE.t0, live: TAB_STATE.live, after: TAB_STATE.after, entry: TAB_STATE.entry, none: '대상 없음' };

/** 서버 단계 → 탭 */
const STAGE_TAB: Record<string, TabKey> = { t30: 't30', t0: 't0', live: 'live', after: 'after', entry: 'entry' };

/** 고른 회차의 서버 단계(셸이 60초마다 읽어 호스트 저장소에 둔다). 한 번 읽기가 실패해도 보던 탭이 바뀌지 않게 마지막 단계를 쥔다 */
function useServerStage(enabled: boolean, eventId: string | null): string | undefined {
  const info = useLiveHost((s) => s.eventInfo);
  const last = useRef<{ eventId: string; stage: string } | null>(null);
  if (info) last.current = { eventId: info.eventId, stage: info.stage };
  return enabled && eventId && last.current?.eventId === eventId ? last.current.stage : undefined;
}
import { valsD } from './vals-d';
import { valsM } from './vals-m';
import { valsT } from './vals-t';
import type { DashCtx, TabKey } from './ctx';

// 배치마다 따로 받는 보드 덩어리(같은 이름의 늦은 가져오기는 같은 덩어리다)
const MainD = lazy(() => import(/* webpackChunkName: "scr-029-d" */ './board-d').then((m) => ({ default: m.MainD })));
const OverlaysD = lazy(() => import(/* webpackChunkName: "scr-029-d" */ './board-d').then((m) => ({ default: m.OverlaysD })));
const MainT = lazy(() => import(/* webpackChunkName: "scr-029-t" */ './board-t').then((m) => ({ default: m.MainT })));
const OverlaysT = lazy(() => import(/* webpackChunkName: "scr-029-t" */ './board-t').then((m) => ({ default: m.OverlaysT })));
const MainM = lazy(() => import(/* webpackChunkName: "scr-029-m" */ './board-m').then((m) => ({ default: m.MainM })));
const OverlaysM = lazy(() => import(/* webpackChunkName: "scr-029-m" */ './board-m').then((m) => ({ default: m.OverlaysM })));

/** 보드 덩어리를 받는 동안(받지 못하면 경로 오류 경계가 그 화면 자리만 바꾼다) */
const boardFallback = (
  <p className="t-xs muted" role="status" aria-live="polite">
    대시보드를 불러오는 중입니다…
  </p>
);

/** 보드에 없고 d5 상태 표에만 있는 상태는 판매 중 탭을 바탕으로 그린다 */
const EXTRA_BASE: Partial<Record<State, State>> = {
  '위젯 로딩': '판매 중',
  '위젯 오류': '판매 중',
  '원격 위젯 적재 실패': '판매 중',
  '자동 조치 최근 풀림': '판매 중',
};

type Flags = ReturnType<typeof valsD>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 보드 머리(BarD)의 분기를 호스트 덮어쓰기로 옮긴다 */
function shellPatch(f: Flags): HostPatch {
  const stage = f.stageT0 ? 'T=0' : f.isT30 ? 'T-30분 점검' : f.isAfter ? '종료 후' : f.isEntry ? '입장(공연 당일)' : undefined;
  const control: HostPatch['control'] = f.isNoInput
    ? { kind: 'no-input' }
    : f.raiseStop
      ? { kind: 'raise-stopped' }
      : f.autoPause
        ? { kind: 'paused', remaining: '13:12' }
        : f.isEmpty
          ? null // 활성 회차가 없으면 보드 머리에 자동 제어 표시가 없다
          : { kind: 'ok' };
  const alerts = f.sevSupp
    ? { sev1: 1, sev2: 1, sev3: 4, note: '같은 여정의 SEV2 1건은 SEV1 아래에 접혀 있습니다' }
    : f.sevBud || f.sevB || f.isNoInput
      ? { sev1: 0, sev2: 2, sev3: 4 }
      : f.sevEmpty
        ? { sev1: 0, sev2: 0, sev3: 4 }
        : f.isAfter
          ? { sev1: 0, sev2: 0, sev3: 3 }
          : f.isEntry
            ? { sev1: 0, sev2: 1, sev3: 1 }
            : { sev1: 0, sev2: 1, sev3: 4 };
  const clock = f.stageT0
    ? '20:04:12 KST'
    : f.isT30
      ? '19:32:40 KST'
      : f.isAfter
        ? '10/15(목) 10:20:05 KST'
        : f.isEntry
          ? '10/25(일) 17:12:30 KST'
          : '10/16(금) 11:05:30 KST';
  const patch: HostPatch = {
    scope: f.isEmpty ? { event: null, stage: undefined } : { stage },
    control,
    autoActions: f.isAuto ? { count: 3, needsHuman: true } : f.isBudget ? { count: 1, needsHuman: true } : { count: 0, needsHuman: false },
    alerts: { note: undefined, ...alerts },
    clock,
  };
  if (f.isViewer) patch.session = { ...OPERATORS.viewer };
  return patch;
}

/** 실제 값 화면의 첫 그림 표시(F-03-6 FE-T29, docs/frontend.md §5.7): 보이는 보드의 위젯 자리가 모두 첫 값 또는 대체 카드를 그린 때 한 번 남긴다. */
function DashboardReadySignal({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return undefined;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (done) return;
      const board = document.querySelector('[data-dashboard-board]');
      const slots = board ? [...board.querySelectorAll('[data-slot-state]')] : [];
      if (!board || slots.length === 0 || slots.some((s) => s.getAttribute('data-slot-state') === 'loading')) {
        timer = setTimeout(check, 50);
        return;
      }
      done = true;
      const at = performance.now();
      performance.mark('peaket:dashboard-ready');
      performance.measure('peaket:dashboard-ready', { start: 0, end: at });
      observer.disconnect();
    };
    const observer = new MutationObserver(() => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      check();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-slot-state'] });
    check();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      observer.disconnect();
    };
  }, [enabled]);
  return null;
}

export function Page() {
  const [params] = useSearchParams();
  const { pathname, hash } = useLocation();
  // ?state=가 없으면 ?tab=의 대표 상태, 위 상태 바 '자동 조치 n'(#w-auto)로 왔으면 걸린 자동 조치 상태(목업)
  const tab = params.get('tab') as TabKey | null;
  // 실제 값 화면: ?state= 미리보기가 아니고 관제 API 주소가 있으면 위젯을 원격·실제 값으로 싣고 고른 회차(?event=)를 흐름 둘에 알린다(ADR-0360)
  const live = !(__PREVIEW__ && params.get('state')) && opsApiAvailable();
  const eventParam = params.get('event');
  const liveEvent = eventParam && UUID.test(eventParam) ? eventParam.toLowerCase() : null;
  const nowStage = useServerStage(live, liveEvent);
  const serverStage = nowStage ? STAGE_STATE[nowStage] : undefined;
  const fallback: State = hash === '#w-auto' ? '자동 조치 걸림' : tab && TAB_STATE[tab] ? TAB_STATE[tab] : (serverStage ?? DEFAULT);
  const { state, layout } = useBoardPage('중앙 관제 대시보드', STATES, fallback);
  // 보드가 열린 채로 그린 대화상자(T-30분 점검의 Go/No-Go 판정, 버짓 100% 소진의 Degraded 후보)는 닫으면 그 상태의 탭 내용만 남긴다
  const [dismissed, setDismissed] = useState<string | null>(null);
  const close = () => setDismissed(state);
  const showOverlays = dismissed !== state;
  const isXl = useIsXl();
  const keep = usePreviewKeep();
  const keepKey = JSON.stringify(keep);
  const host = useHost();
  const roleViewer = host.session.role === 'viewer';

  // 데스크톱·태블릿 보드에는 '메뉴 열림'이, 휴대폰 보드에는 '접은 위젯'이 없다(휴대폰은 처음부터 접힌 목록이다)
  const base: State =
    EXTRA_BASE[state] ?? (state === '메뉴 열림' && layout !== 'phone' ? 'T=0' : state === '접은 위젯' && layout === 'phone' ? '판매 중' : state);
  const recentReleased = state === '자동 조치 최근 풀림';
  // 휴대폰 '메뉴 열림'은 T=0 탭 위에 서랍을 연 그림이라 셸 값은 T=0 것을 쓴다
  const flagsD = valsD(base === '메뉴 열림' ? 'T=0' : base);
  // 보드의 머리 값. 실제 값 화면에서는 useHost()가 이 덮어쓰기를 쓰지 않는다(서버 값만)
  usePreviewHost(shellPatch(flagsD), [state, live]);
  useMainStyle(layout === 'phone' ? undefined : { gap: 12 }, `dashboard-${layout}`);

  useEffect(() => {
    if (live) setLiveEvent(liveEvent, 'dashboard');
  }, [live, liveEvent]);

  const ctx: DashCtx = useMemo(
    () => ({
      // 실제 값 화면의 탭 주소에는 ?state=를 넣지 않는다. 넣으면 미리보기 빌드에서 탭을 누르는 순간 견본으로 바뀐다
      tabHref: (t: TabKey) => previewHref(pathname, live ? undefined : TAB_STATE[t], { ...(JSON.parse(keepKey) as Record<string, string | undefined>), tab: t }),
      slot: state === '위젯 로딩' ? 'loading' : state === '위젯 오류' ? 'error' : state === '원격 위젯 적재 실패' ? 'remote-fail' : 'normal',
      recentReleased,
      live,
      eventId: liveEvent,
      nowTab: nowStage ? (STAGE_TAB[nowStage] ?? null) : null,
      role: host.session.role,
    }),
    [pathname, keepKey, state, recentReleased, live, liveEvent, nowStage, host.session.role],
  );

  // ?role=viewer로 볼 때도 판정·명령·결정 기록 버튼을 숨긴다(보드 notViewer 분기)
  const asViewer = <T extends { isViewer: boolean; notViewer: boolean }>(v: T): T => (roleViewer ? { ...v, isViewer: true, notViewer: false } : v);

  return (
    <Suspense fallback={boardFallback}>
      <DashboardReadySignal enabled={live} />
      <div data-dashboard-board="" style={{ display: 'contents' }}>
        {layout === 'desktop' ? (
          <div style={{ display: 'contents', ['--dash-cols' as string]: isXl ? 4 : 3 } as CSSProperties}>
            <MainD v={asViewer(flagsD)} close={close} ctx={ctx} />
            {showOverlays && !roleViewer && !live ? <OverlaysD v={flagsD} close={close} /> : null}
          </div>
        ) : null}
        {layout === 'tablet' ? (
          <>
            <MainT v={asViewer(valsT(base))} close={close} ctx={ctx} />
            {showOverlays && !roleViewer && !live ? <OverlaysT v={valsT(base)} close={close} /> : null}
          </>
        ) : null}
        {layout === 'phone' ? (
          <>
            <MainM v={asViewer(valsM(base))} close={close} ctx={ctx} />
            {showOverlays && !roleViewer && !live ? <OverlaysM v={valsM(base)} close={close} /> : null}
          </>
        ) : null}
      </div>
      {/* 상태 고르기는 견본 보드의 것이다. 실제 값 화면에 두면 누르는 순간 견본으로 바뀐다 */}
      {live ? null : <PreviewSwitcher states={STATES} current={state} />}
    </Suspense>
  );
}
