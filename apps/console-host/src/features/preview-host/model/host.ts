// 호스트 상태(docs/frontend.md §3.10). 슬라이스: session·scope·control·autoActions·alerts·commands·presence.
// 두 갈래다. 실제 화면은 서버가 준 값만 쓰고(live-view, shared/model/live-host), 보드(?state= 미리보기)만 견본(entities)과 usePreviewHost() 덮어쓰기를 쓴다.
// 실제 화면에 견본이 섞이지 않게 useHost()가 갈래를 정하므로, 화면이 usePreviewHost()를 잘못 불러도 실제 화면의 위 상태 바는 바뀌지 않는다.
// 견본 entities에 기대므로 shared가 아니라 features 층에 둔다(ADR-0170).
import { useLayoutEffect } from 'react';
import { useSearchParams } from 'react-router';
import { create } from 'zustand';
import type { ConsoleRole, ControlStatus } from '@peaket/ds/ConsoleShell';
import { designationsOf, isDesignationChoice, isRole, OPERATORS, type Designation, type DesignationChoice, type Operator } from '@/entities/operator';
import { CURRENT_RUN } from '@/entities/event-run';
import { opsApiAvailable } from '@/shared/api';
import { envLabelOf } from '@/shared/lib/console-env';
import { useLiveHost } from '@/shared/model/live-host';
import { firingCounts, foldAlerts } from '@/shared/model/alert-fold';
import { liveHostOf } from './live-view';

export interface HostState {
  /** 환경 배지(운영 환경 · 데모 환경) */
  env: { label: string; short: string };
  session: { name: string; initial: string; email: string; role: ConsoleRole; designations: readonly Designation[] };
  scope: { eventId: string | null; event: { label: string; short: string; href?: string } | null; stage?: string; tab?: string };
  /** null이면 위 상태 바에 자동 제어 표시를 두지 않는다(활성 회차 없음) */
  control: ControlStatus | null;
  autoActions: { count: number; needsHuman: boolean };
  /** known이 false면 아직 받지 못했다(0건이 아니다) */
  alerts: { sev1: number; sev2: number; sev3: number; note?: string; known?: boolean };
  /** null이면 모른다 */
  commands: { myApprovals: number | null };
  presence: { operators: number | null };
  /** 보드의 고정 시각. 실제 화면은 null이고 셸이 가는 시계를 그린다 */
  clock: string | null;
}

export type HostPatch = {
  [K in keyof HostState]?: K extends 'control' ? ControlStatus | null : HostState[K] extends object ? Partial<HostState[K]> : HostState[K];
};

/** 보드 견본 값. 실제 화면에서는 쓰지 않는다 */
const BASE: HostState = {
  env: { label: '운영 환경', short: '운영' },
  session: { ...OPERATORS.commander, designations: [] },
  scope: { eventId: CURRENT_RUN.id, event: { label: CURRENT_RUN.label, short: CURRENT_RUN.short }, stage: '판매 중' },
  control: { kind: 'ok' },
  autoActions: { count: 0, needsHuman: false },
  alerts: { sev1: 0, sev2: 1, sev3: 4 },
  commands: { myApprovals: 1 },
  presence: { operators: 3 },
  clock: '20:41:07 KST',
};

interface HostStore {
  /** 주소의 ?role=로 고른 역할(이동해도 남는다) */
  role: ConsoleRole;
  /** 주소의 ?designation=으로 고른 지정(이동해도 남는다). null이면 고르지 않음 */
  designation: DesignationChoice | null;
  /**
   * 서버 GET /v1/ops/auth/sessions/me에서 받은 로그인 세션(이름·역할·지정). null이면 아직 확인하지 못한 것이다.
   * 미리보기(?state=) 보드는 이 값을 쓰지 않는다(app/layout/ConsoleLayout의 ?role= 처리).
   */
  session: Operator | null;
  /** 화면이 보드 상태에 맞춰 덮어쓴 값(화면을 떠나면 지운다) */
  preview: HostPatch;
  setRole(role: ConsoleRole): void;
  setDesignation(choice: DesignationChoice): void;
  setSession(session: Operator | null): void;
  setPreview(patch: HostPatch): void;
  clearPreview(): void;
}

export const useHostStore = create<HostStore>()((set) => ({
  role: 'commander',
  designation: null,
  session: null,
  preview: {},
  setRole: (role) => set({ role }),
  setDesignation: (designation) => set({ designation }),
  setSession: (session) => set({ session }),
  setPreview: (preview) => set({ preview }),
  clearPreview: () => set({ preview: {} }),
}));

/**
 * 보드(견본)를 그리는 화면인가: 개발 서버의 ?state= 미리보기이거나, 관제 API 주소가 없는 빌드다.
 * 거짓이면 실제 화면이라 견본 값(BASE)과 화면 덮어쓰기(usePreviewHost)를 쓰지 않는다.
 */
export function useBoardHost(): boolean {
  const [params] = useSearchParams();
  return (__PREVIEW__ && params.get('state') !== null) || !opsApiAvailable();
}

/** 셸·화면이 읽는 호스트 상태. 실제 화면은 서버 값만(live-view), 보드는 견본 ← 역할 ← 화면 덮어쓰기다 */
export function useHost(): HostState {
  const board = useBoardHost();
  const role = useHostStore((s) => s.role);
  const signed = useHostStore((s) => s.session);
  const p = useHostStore((s) => s.preview);
  const designation = useHostStore((s) => s.designation);
  const live = useLiveHost((s) => s);
  if (!board) {
    return liveHostOf({
      env: envLabelOf(__CONSOLE_ENV__, __PREVIEW__),
      session: signed,
      eventId: live.scope.eventId,
      eventInfo: live.eventInfo,
      control: live.control,
      autoActions: live.autoActions,
      // 경보 수는 펼친 걸린 경보만 센다(접힌 경보는 뺀다, F-03-3)
      alerts: { known: live.alertsKnown, ...firingCounts(foldAlerts(live.alerts).shown) },
      myApprovals: live.commands.known ? live.commands.pending.length : null,
      operators: live.presence.length,
    });
  }
  // 지정은 화면 덮어쓰기(보드의 사람)보다 주소에서 고른 값이 이긴다
  const chosen = designation ? { designations: designationsOf(designation) } : {};
  const who = OPERATORS[role];
  const base = { ...BASE.session, ...who, designations: who.designations ?? [] };
  const session: HostState['session'] = {
    ...base,
    ...p.session,
    ...chosen,
    designations: chosen.designations ?? p.session?.designations ?? base.designations,
  };
  return {
    env: { ...BASE.env, ...p.env },
    session,
    scope: { ...BASE.scope, ...p.scope },
    control: p.control !== undefined ? p.control : BASE.control,
    autoActions: { ...BASE.autoActions, ...p.autoActions },
    alerts: { ...BASE.alerts, ...p.alerts },
    commands: { myApprovals: session.role === 'viewer' ? 0 : BASE.commands.myApprovals, ...p.commands },
    presence: { ...BASE.presence, ...p.presence },
    clock: p.clock ?? BASE.clock,
  };
}

/**
 * 화면이 보드 상태에 맞춰 위 상태 바 값을 바꾼다. 화면을 떠나면 되돌린다.
 * 예: usePreviewHost({ control: { kind: 'no-input' }, alerts: { sev2: 2 } }, [state])
 */
export function usePreviewHost(patch: HostPatch, deps: unknown[]) {
  const setPreview = useHostStore((s) => s.setPreview);
  const clear = useHostStore((s) => s.clearPreview);
  useLayoutEffect(() => {
    setPreview(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useLayoutEffect(() => clear, [clear]);
}

/** 고른 지정(?designation= 또는 앞서 고른 값). 미리보기 밖에서는 고르지 않은 것으로 본다. 고르지 않았으면 null */
export function useChosenDesignation(): DesignationChoice | null {
  const [params] = useSearchParams();
  const signed = useHostStore((s) => s.session);
  const stored = useHostStore((s) => s.designation);
  if (signed) return null;
  const p = __PREVIEW__ && params.get('state') !== null ? params.get('designation') : null;
  if (isDesignationChoice(p)) return p;
  return stored;
}

/**
 * 지금 쓸 수 있는 역할. 실제 세션이 있으면 그 역할(서버 GET /v1/ops/auth/sessions/me)이고,
 * 미리보기에서는 주소의 ?role= 또는 앞서 고른 역할이다. 고르지 않았으면 null(보드의 역할을 쓴다).
 * 처음 값 commander를 다시 고르고 다른 화면으로 옮기면 고르지 않은 것과 같게 본다(퍼블리싱 한계).
 */
export function useChosenRole(): ConsoleRole | null {
  const [params] = useSearchParams();
  const stored = useHostStore((s) => s.role);
  const signed = useHostStore((s) => s.session);
  if (signed) return signed.role;
  const p = __PREVIEW__ && params.get('state') !== null ? params.get('role') : null;
  if (isRole(p)) return p;
  return stored !== 'commander' ? stored : null;
}
