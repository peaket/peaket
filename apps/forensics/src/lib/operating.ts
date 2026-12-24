// F-04-16 운영 빌드의 원천 해석·배지·격리 상태. 정본: docs/features/forensic-replay.md §2.1·§2.2·§4.2·§6.8,
// docs/design/d5 §7.17, docs/frontend.md §5.14.1·§5.19. 운영 빌드는 연 길(?case=·?export=)만 원천을 정하고 ?source=를 읽지 않는다.
import type { EventRow } from './forensics/events.ts';
import type { SourceSpec } from './source-spec.ts';
import { investigationSpec } from './source-specs/investigation.ts';
import { researchSpec } from './source-specs/research.ts';

export type BuildMode = 'demo' | 'operating';
export type OpenedSource = 'INVESTIGATION' | 'RESEARCH';

export interface OpenTarget {
  source: OpenedSource;
  sourceLabel: 'investigation' | 'research';
  eventId: string;
  caseId: string | null;
  exportId: string | null;
}

export type OpenResult =
  | { ok: true; target: OpenTarget }
  | { ok: false; code: 'open-path' | 'both-branches' | 'event-id' | 'case-id' | 'export-id'; message: string };

export interface ReplayRowView {
  sessionNo: number;
  kind: number;
  seat: number;
  section: number;
  result: number;
  member: boolean;
  postSeat: boolean;
  atMs: number;
}

const EVENT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function param(search: string | URLSearchParams, key: string): string | null {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  return p.get(key);
}

/**
 * 운영 주소의 ?case=·?export=로 연 길을 고른다. 둘 다 있으면 어느 원천인지 알 수 없어 거절하고,
 * 둘 다 없으면 콘솔에서 연 주소가 아니므로 거절한다. event=는 늘 있어야 한다.
 */
export function resolveOpen(search: string | URLSearchParams): OpenResult {
  const eventId = param(search, 'event');
  const caseId = param(search, 'case');
  const exportId = param(search, 'export');
  if (caseId !== null && exportId !== null) {
    return { ok: false, code: 'both-branches', message: '조사 원천과 연구 원천은 한 화면에서 열 수 없습니다' };
  }
  if (caseId === null && exportId === null) {
    return { ok: false, code: 'open-path', message: '사건 작업대나 연구 메뉴에서 연 주소로만 열 수 있습니다' };
  }
  if (eventId === null || !EVENT_ID.test(eventId)) {
    return { ok: false, code: 'event-id', message: '회차 ID가 없거나 꼴에 맞지 않습니다' };
  }
  if (caseId !== null) {
    if (!UUID.test(caseId)) return { ok: false, code: 'case-id', message: '사건 ID는 계약의 UUID 꼴이어야 합니다' };
    return { ok: true, target: { source: 'INVESTIGATION', sourceLabel: 'investigation', eventId, caseId, exportId: null } };
  }
  if (!UUID.test(exportId!)) return { ok: false, code: 'export-id', message: '내보내기 ID는 계약의 UUID 꼴이어야 합니다' };
  return { ok: true, target: { source: 'RESEARCH', sourceLabel: 'research', eventId, caseId: null, exportId } };
}

/** 원천 배지 글자. ds 부품(CMP-082)이 쓰는 값과 같다 */
export function operatingBadge(t: OpenTarget): '조사' | '연구' {
  return t.source === 'INVESTIGATION' ? '조사' : '연구';
}

/** 연 길의 회차·사건을 넣은 원천 문구·자리. 시간창은 원천 spec의 목업 값을 그대로 쓴다 */
export function operatingSpec(t: OpenTarget): SourceSpec {
  const event = `회차 ${t.eventId}`;
  if (t.source === 'RESEARCH') return { ...researchSpec, event };
  return { ...investigationSpec, event, caseLabel: `사건 ${t.caseId}`, consolePath: `/investigations/${t.caseId}` };
}

const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

/** 머리의 시간창 글. 파일이 실제로 담은 구간이다(판매 시작이 T+00:00) */
export function windowLabel(bounds: { fromMs: number; toMs: number }): string {
  return `시간창 T+${clock(bounds.fromMs)} ~ T+${clock(bounds.toMs)}`;
}

/** 돌아갈 관제 콘솔 경로. 조사는 그 사건 작업대, 연구는 대시보드다 */
export function consolePathFor(t: OpenTarget): string {
  return t.source === 'INVESTIGATION' ? `/investigations/${t.caseId}` : '/dashboard';
}

/** 교차 출처 격리(COOP·COEP)가 켜져 SharedArrayBuffer를 쓸 수 있는지 화면 말로 알린다 */
export function isolationLabel(crossOriginIsolated: boolean): '공유 메모리 켜짐' | '복사 방식' {
  return crossOriginIsolated ? '공유 메모리 켜짐' : '복사 방식';
}

/** 사건 한 행을 표 보기에 쓰는 값으로 바꾼다. 연 길(_t)은 지금 쓰지 않는다 */
export function replayRowView(row: EventRow, _t: OpenTarget): ReplayRowView {
  return {
    sessionNo: row.session ?? 0,
    kind: row.kind,
    seat: row.seat ?? 0xffffffff,
    section: row.section ?? 0,
    result: row.result ?? 0,
    member: (row.member ?? 0) !== 0,
    postSeat: (row.post_seat ?? 0) !== 0,
    atMs: row.t_ms,
  };
}
