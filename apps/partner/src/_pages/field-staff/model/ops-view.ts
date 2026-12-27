// SCR-037 현장 운영 탭이 그리는 값의 모양(OpsView). 실제 응답은 gate-view.ts가, 미리보기 목업은 ops-preview.ts가 이 모양으로 옮긴다.
// 계약(openapi GateStatus·GateFlag)에 없는 값은 지어내지 않고 null로 두어 화면이 '원천 없음'을 보이게 한다.
import type { OpsMode } from './fixtures';

export interface OpsTimeView {
  /** '16:30 KST' */
  entryOpens: string | null;
  /** '17:12 KST'. 마감 뒤에는 null */
  now: string | null;
  startsAt: string | null;
  /** 실제 입장 기록 마감 시각. 아직 마감 전이면 null */
  entryCloses: string | null;
  closed: boolean;
}

export interface OpsTileView {
  label: string;
  value: string;
  sub?: string;
  meta?: string;
  muted?: boolean;
}

export interface OpsReadinessView {
  readyCount: number | null;
  deviceCount: number | null;
  pre: boolean;
  /** 미리보기의 '16:00 KST 점검 완료'. 실제 응답에는 점검 시각이 없다 */
  doneAt: string | null;
  /** 미리보기에서만 체크 상자를 그린다. 실제 경로는 응답에 없는 항목을 '원천 없음'으로 보인다 */
  interactive: boolean;
  spareNote: string | null;
  boothNote: string | null;
}

export interface OpsPlacementView {
  key: string;
  device: string;
  zone: string | null;
  mode: string | null;
  /** 배치 바꾸기의 If-Match로 보낼 판. 아직 배치하지 않은 기기는 0이고, 미리보기에는 없다 */
  version?: number;
}

export interface OpsDeviceView {
  key: string;
  device: string;
  zone: string | null;
  mode: string | null;
  /** 준비 보고가 있었는가. 응답에 없으면 null */
  ready: boolean | null;
  login: string;
  loginMissing: boolean;
  serial: string;
  lastSync: string;
  syncAge: string | null;
  syncLate: boolean;
  pendingUploads: string;
  pendingBold: boolean;
  badge: string;
  label: string;
  warn: boolean;
}

export interface OpsZoneView {
  zone: string;
  count: string;
  meta: string;
  /** 막대 폭(%). 응답에 티켓 수가 없으면 null */
  bar: number | null;
  now: number | null;
  text: string;
}

export interface OpsRejectRow {
  key: string;
  reason: string;
  verdict: string;
  count: string;
}

export interface OpsFlagRow {
  key: string;
  seat: string;
  kind: string;
  at: string;
  result: string;
  badge: string;
}

export interface OpsCloseView {
  openFlags: string;
  overrides: string;
  booths: string;
  unreported: string;
}

/** 미리보기 '기기 배치' 머리의 구역별 티켓·권장 기기 줄 */
export interface OpsZoneSummaryView {
  zone: string;
  tickets: string;
  /** 권장 기기 수(미리보기만) */
  recommend?: string;
  placed: string;
}

export interface OpsSourceNotes {
  readiness?: string;
  devices?: string | undefined;
  zones?: string;
  rejects?: string;
}

export interface OpsView {
  mode: OpsMode;
  time: OpsTimeView;
  tiles: readonly OpsTileView[];
  readiness: OpsReadinessView;
  placements: readonly OpsPlacementView[];
  devices: readonly OpsDeviceView[];
  /** 기기 준비 상태 제목 곁의 글 */
  devicesSub: string;
  zones: readonly OpsZoneView[];
  rejects: readonly OpsRejectRow[];
  flags: readonly OpsFlagRow[];
  flagsSub: string;
  close: OpsCloseView;
  syncAlerts: readonly string[];
  sourceNotes: OpsSourceNotes;
  editPlacements: boolean;
  reentryAllowed: boolean | null;
  zoneSummary: readonly OpsZoneSummaryView[] | null;
  /** 기기를 배치할 수 있는 구역(티켓이 있거나 지금 기기를 둔 구역) */
  gateZones: readonly string[];
  stale: boolean;
}
