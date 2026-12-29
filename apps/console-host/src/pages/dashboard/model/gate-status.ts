// 입장 탭의 현장 입장 현황(GET /v1/ops/events/{eventId}/gate-status, openapi GateStatus)을 화면 값으로 바꾼다.
// 건수 묶음(구역·사유)에 이름이 없는 것은 서버가 0건을 싣지 않은 것이다. 계약의 칸이 통째로 없으면 null로 두어 화면이 '세지 못함'을 보인다.
import type { GateStatus, GateStatusInsights } from '@peaket/api-client/model';
import { kstClock } from '@/shared/lib/kst';
import { ageText } from './entry-live';
import { fmt } from './number-text';

/** 입장 중에 마지막 동기화가 이만큼 지나면 SEV2 경보가 뜬다(control-tower §2 '공연 당일 입장') */
const SYNC_LATE_MS = 2 * 60_000;

/** 스캔 거부·확인 필요 사유(openapi ScanEvent.reason) */
const REASON_LABEL: Record<string, string> = {
  INVALID_QR: '잘못된 QR',
  UNSUPPORTED_VERSION: '지원하지 않는 QR',
  UNKNOWN_TICKET: '모르는 티켓',
  TICKET_CANCELLED: '취소된 티켓',
  KEY_REVOKED: '양도·재발급 전의 옛 QR',
  KEY_UNKNOWN: '아직 받지 못한 입장 키',
  BAD_SIGNATURE: '위조 의심',
  QR_EXPIRED: '유효 시간이 지난 QR',
  WRONG_ZONE: '다른 게이트 구역',
  ALREADY_IN: '이미 입장함',
  NO_EXIT_RECORD: '퇴장 기록 없음',
  NO_ENTRY_RECORD: '입장 기록 없음',
};

/** 이상 표시 종류(openapi GateFlag.kind) */
const FLAG_LABEL: Record<string, string> = {
  DUPLICATE: '중복 입장',
  NO_EXIT: '퇴장 기록 없음',
  AFTER_CANCEL: '취소 뒤 입장',
  OUT_OF_SESSION: '세션 밖 기록',
  AFTER_CLOSE: '마감 뒤 도착',
  TIME_UNCERTAIN: '시각 불확실',
  OVERRIDE_REVIEW: '예외 통과 사후 검토',
  STALE_VERSION: '낡은 목록으로 판정',
};
/** 서버가 받지 못한 변경을 세는 상한(gate_status.proto) */
const MISSED_CHANGES_MAX = 1_000;

export interface GateTile {
  label: string;
  /** 모르면 null */
  text: string | null;
  meta: string;
  isBreached?: boolean;
}
export interface GateZoneRow {
  zone: string;
  entered: string;
  /** 입장할 수 있는 티켓 가운데 들어온 비율(0~100). 티켓 수를 모르면 null */
  percent: number | null;
  /** 최근 몇 분의 평균 분당 입장. 모르면 null */
  pace: string | null;
  /** 최근 30분의 1분마다 입장 수. 모르면 null */
  trend: readonly number[] | null;
}
export interface GateReasonRow {
  code: string;
  label: string;
  count: string;
  share: string;
  /** 전체 가운데 몫(0~1) */
  ratio: number;
}
export interface GateDeviceRow {
  key: string;
  name: string;
  zone: string;
  mode: string;
  ready: string;
  sync: string;
  pending: string;
  signedIn: string;
  /** 마지막 동기화 뒤에 생겨 아직 받지 못한 변경 */
  missed: string;
  isLate: boolean;
}
/** 모든 구역을 합친 1분마다의 입장 수 */
export interface GateTrend {
  /** 저마다의 1분이 시작하는 시각('HH:mm') */
  labels: string[];
  counts: number[];
  summary: string;
}
export interface GateStatusView {
  tiles: GateTile[];
  zones: GateZoneRow[] | null;
  /** 추이를 모르면 null */
  trend: GateTrend | null;
  rejects: GateReasonRow[] | null;
  checks: GateReasonRow[] | null;
  flags: GateReasonRow[] | null;
  devices: GateDeviceRow[];
}

const sum = (counts: Readonly<Record<string, number>>): number => Object.values(counts).reduce((total, n) => total + n, 0);
const cases = (n: number | undefined): string | null => (n === undefined ? null : `${fmt(n)}건`);

type Insights = GateStatusInsights | undefined;

function zoneRows(entered: Record<string, number> | undefined, tickets: Record<string, number> | undefined, insights: Insights): GateZoneRow[] | null {
  if (!entered) return null;
  const paceOf = (zone: string) => (insights ? `분당 ${fmt((insights.recentEntriesByZone[zone] ?? 0) / insights.recentMinutes, 1)}명` : null);
  const zones = [...new Set([...Object.keys(tickets ?? {}), ...Object.keys(entered)])].sort((a, b) => a.localeCompare(b, 'ko'));
  return zones.map((zone) => {
    const count = entered[zone] ?? 0;
    const total = tickets?.[zone] ?? 0;
    return { zone, entered: total > 0 ? `${fmt(count)}명 / ${fmt(total)}장` : `${fmt(count)}명`, percent: total > 0 ? Math.min(100, Math.round((count / total) * 100)) : null, pace: paceOf(zone), trend: insights?.entryTrend ? (insights.entryTrend.zones[zone] ?? []) : null };
  });
}

function reasonRows(counts: Record<string, number> | undefined, labels: Record<string, string>, other: string): GateReasonRow[] | null {
  if (!counts) return null;
  const total = sum(counts);
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .map(([code, n]) => ({ code, label: labels[code] ?? other, count: `${fmt(n)}건`, share: `${fmt((n / total) * 100, 1)}%`, ratio: n / total }));
}

function trendOf(insights: Insights): GateTrend | null {
  if (!insights?.entryTrend) return null;
  const { from, stepSeconds, zones } = insights.entryTrend;
  const lines = Object.values(zones);
  const length = Math.max(0, ...lines.map((line) => line.length));
  const counts = Array.from({ length }, (_, i) => lines.reduce((total, line) => total + (line[i] ?? 0), 0));
  const labels = counts.map((_, i) => kstClock(new Date(Date.parse(from) + i * stepSeconds * 1_000).toISOString()));
  const peak = Math.max(0, ...counts);
  return { labels, counts, summary: `최근 30분 1분마다 입장한 사람. 모두 ${fmt(counts.reduce((a, b) => a + b, 0))}명, 가장 많은 1분은 ${labels[counts.indexOf(peak)] ?? '—'}의 ${fmt(peak)}명` };
}

const leadsText = (passes: readonly number[]): string => passes.map((n, i) => `책임자 ${i + 1}: ${fmt(n)}건`).join(' · ');

function lateKeyTile(insights: Insights): GateTile {
  const label = '입장 시작 뒤 첫 키 등록';
  const late = insights?.lateFirstKeys;
  if (!late) return { label, text: null, meta: '입장 시작 시각을 알아야 셉니다' };
  const share = late.tickets > 0 ? ` · 입장할 수 있는 티켓의 ${fmt((late.count / late.tickets) * 100, 1)}%` : '';
  return { label, text: `${fmt(late.count)}장`, meta: `입장이 시작된 뒤 QR을 처음 연 티켓${share}` };
}

function unreportedTile(insights: Insights, entryClosedAt: string | undefined): GateTile {
  const label = '마감 뒤 보고하지 않은 기기';
  if (!entryClosedAt) return { label, text: '마감 전', meta: '입장 기록을 마감하면 셉니다' };
  const count = insights?.unreportedDevices;
  return { label, text: count === undefined ? null : `${fmt(count)}대`, meta: '남은 기록이 없다고 알리지 않은 기기. CS 처리함으로 넘깁니다', isBreached: (count ?? 0) > 0 };
}

const secondsText = (v: number): string => (v < 1 ? `${fmt(v * 1_000)}ms` : `${fmt(v, 1)}초`);

function missedText(insights: Insights, deviceId: string | undefined): string {
  const count = deviceId ? insights?.missedChangesByDevice[deviceId] : undefined;
  if (count === undefined) return '—';
  return count >= MISSED_CHANGES_MAX ? `${fmt(MISSED_CHANGES_MAX)}건 이상` : `${fmt(count)}건`;
}

const signedInText = (isSignedIn: boolean | undefined): string => (isSignedIn === undefined ? '모름' : isSignedIn ? '로그인' : '로그인 안 함');

/** isEntryOpen: 입장 중인가. 스캐너를 꺼 두는 입장 전·마감 뒤에는 동기화가 늦었다고 하지 않는다 */
export function gateStatusViewOf(status: GateStatus, { nowMs, isEntryOpen }: { nowMs: number; isEntryOpen: boolean }): GateStatusView {
  const placed = (status.devices ?? []).filter((d) => d.placement);
  const devices = placed.map((d, i) => {
    const ageMs = d.lastSyncAt ? Math.max(0, nowMs - Date.parse(d.lastSyncAt)) : null;
    return { device: d, key: d.deviceId ?? `device-${i}`, ageMs, isLate: isEntryOpen && ageMs !== null && ageMs > SYNC_LATE_MS };
  });
  const ages = devices.flatMap(({ ageMs }) => (ageMs === null ? [] : [ageMs]));
  const lateCount = devices.filter((d) => d.isLate).length;
  const readyCount = placed.filter((d) => d.ready).length;
  const { checksByReason, rejectsByReason, boothCount, overrideCount, entryClosedAt, insights, judgeP95Seconds } = status;
  const leads = insights?.overridesByLead ?? [];
  return {
    tiles: [
      { label: '준비된 기기', text: `${fmt(readyCount)} / ${fmt(placed.length)}대`, meta: placed.length === 0 ? '이 회차에 배치한 기기가 없습니다' : '근무 준비를 보고한 기기 / 배치한 기기' },
      {
        label: '가장 오래된 동기화',
        text: ages.length > 0 ? ageText(Math.max(...ages)) : null,
        meta: lateCount > 0 ? `2분 넘게 동기화하지 않은 기기 ${fmt(lateCount)}대` : isEntryOpen ? '2분을 넘으면 SEV2' : '입장 중이 아니라 늦어도 경보가 아닙니다',
        isBreached: lateCount > 0,
      },
      { label: '올리지 못한 기록', text: `${fmt(placed.reduce((total, d) => total + (d.pendingUploads ?? 0), 0))}건`, meta: entryClosedAt ? '마감 뒤에도 기기에 남아 있는 스캔' : '기기에 남아 있는 스캔' },
      { label: '확인 필요', text: checksByReason ? cases(sum(checksByReason)) : null, meta: '퇴장·입장 기록이 없어 물어본 스캔. 거부에 세지 않습니다' },
      { label: '처리하지 않은 이상 표시', text: cases(status.openFlags), meta: '현장 책임자가 확인합니다' },
      { label: '부스 재발급', text: cases(boothCount), meta: '부스에서 입장 키를 다시 준 건수' },
      { label: '예외 통과', text: cases(overrideCount), meta: leads.length > 0 ? leadsText(leads) : '현장 책임자가 통과시킨 건수' },
      { label: '잘못 거부했을 수 있는 스캔', text: cases(insights?.falseRejectCandidates), meta: '거부 뒤 10분 안에 같은 티켓이 QR로 통과' },
      lateKeyTile(insights),
      { label: '스캔 판정 시간 p95', text: judgeP95Seconds === undefined ? null : secondsText(judgeP95Seconds), meta: '최근 15분 · 모든 회차를 합친 값' },
      unreportedTile(insights, entryClosedAt),
    ],
    zones: zoneRows(status.entriesByZone, status.ticketsByZone, insights),
    trend: trendOf(insights),
    rejects: reasonRows(rejectsByReason, REASON_LABEL, '기타 사유'),
    checks: reasonRows(checksByReason, REASON_LABEL, '기타 사유'),
    flags: reasonRows(insights?.openFlagsByKind, FLAG_LABEL, '기타 표시'),
    devices: devices.map(({ device: d, key, ageMs, isLate }) => ({
      key,
      name: d.name ?? '이름 없는 기기',
      zone: d.placement?.gateZone ?? '—',
      mode: d.placement?.mode === 'OUT' ? '퇴장' : '입장',
      ready: d.ready ? '준비됨' : '보고 전',
      sync: ageMs === null ? '—' : ageText(ageMs),
      pending: `${fmt(d.pendingUploads ?? 0)}건`,
      signedIn: signedInText(d.staffLoggedIn),
      missed: missedText(insights, d.deviceId),
      isLate,
    })),
  };
}
