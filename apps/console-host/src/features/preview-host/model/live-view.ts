// 실제 화면의 위 상태 바 값(d5 §3.3). 서버가 준 값만으로 만들고, 모르는 값은 지어내지 않는다: 수는 null('—'), 경보는 known=false('받지 못함'),
// 자동 제어·단계는 비운다. 보드 견본(host.ts의 BASE)과 화면 덮어쓰기(usePreviewHost)는 여기에 들어오지 않는다.
import type { ConsoleRole, ControlStatus } from '@peaket/ds/ConsoleShell';
import type { Designation, Operator } from '@/entities/operator';
import type { LiveAutoAction, LiveControl, LiveEventInfo } from '@/shared/model/live-host';
import type { HostState } from './host';

/** 회차를 고르는 곳: 판매 승인 목록의 [승인됨]에서 공연을 열면 회차마다 '이 회차로 열기'가 있다 */
export const EVENT_PICK_HREF = '/sale-reviews?status=APPROVED';

/** 서버 단계(openapi OpsReadiness stage) → 단계 이름. none(활성 회차 아님)과 모르는 값은 비운다 */
const STAGE_LABEL: Record<string, string> = { t30: 'T-30분 점검', t0: 'T=0', live: '판매 중', after: '종료 후', entry: '입장(공연 당일)' };
export const stageLabelOf = (stage: string | undefined): string | undefined => (stage ? STAGE_LABEL[stage] : undefined);

const ENDED = new Set(['CLEARED', 'RELEASED', 'ENDED']);

/** 고른 회차 칩의 글. 이름을 주는 서버 값이 아직 없어 ID 끝자리를 적는다(판매 시각은 대시보드 머리에 있다) */
export function eventChipOf(eventId: string | null): { label: string; short: string; href: string } {
  const text = eventId ? `회차 …${eventId.slice(-8)}` : '회차 고르기';
  return { label: text, short: text, href: EVENT_PICK_HREF };
}

/** 호스트 control 슬라이스를 위 상태 바 배지 값으로(모르면 배지를 두지 않는다) */
export function controlStatusOf(c: Pick<LiveControl, 'kind'>): ControlStatus | null {
  switch (c.kind) {
    case 'ok':
    case 'raise-stopped':
    case 'no-input':
    case 'emergency-stop':
      return { kind: c.kind };
    case 'paused':
      return { kind: 'paused', remaining: '' };
    default:
      return null;
  }
}

/** 서버 세션을 읽지 못한 때의 사람. 견본 이름·commander를 쓰지 않고 가장 좁은 역할의 메뉴만 보인다(권한은 서버가 판단한다) */
export const UNKNOWN_OPERATOR: { name: string; initial: string; email: string; role: ConsoleRole; designations: readonly Designation[] } = {
  name: '계정 확인 못 함',
  initial: '?',
  email: '',
  role: 'viewer',
  designations: [],
};

export interface LiveHostInput {
  env: { label: string; short: string };
  session: Operator | null;
  eventId: string | null;
  eventInfo: LiveEventInfo | null;
  control: Pick<LiveControl, 'kind'>;
  autoActions: readonly LiveAutoAction[];
  alerts: { known: boolean; sev1: number; sev2: number; sev3: number };
  /** null이면 모른다 */
  myApprovals: number | null;
  /** 고른 회차의 접속자 수(내 연결도 센다). 0이면 아직 받지 못한 것이다 */
  operators: number;
}

export function liveHostOf(i: LiveHostInput): HostState {
  const session = { ...UNKNOWN_OPERATOR, ...i.session, designations: i.session?.designations ?? [] };
  const stage = i.eventInfo && i.eventInfo.eventId === i.eventId ? stageLabelOf(i.eventInfo.stage) : undefined;
  return {
    env: i.env,
    session,
    scope: { eventId: i.eventId, event: eventChipOf(i.eventId), ...(stage ? { stage } : {}) },
    control: i.eventId ? controlStatusOf(i.control) : null,
    autoActions: { count: i.autoActions.filter((a) => !ENDED.has(a.state) && !a.endedAt).length, needsHuman: false },
    alerts: { ...i.alerts },
    commands: { myApprovals: session.role === 'viewer' ? 0 : i.myApprovals },
    presence: { operators: i.operators > 0 ? i.operators : null },
    clock: null,
  };
}
