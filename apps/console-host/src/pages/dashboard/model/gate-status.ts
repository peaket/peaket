// 입장 탭의 현장 입장 현황(GET /v1/ops/events/{eventId}/gate-status, openapi GateStatus)을 화면 값으로 바꾼다.
// 건수 묶음(구역·사유)에 이름이 없는 것은 서버가 0건을 싣지 않은 것이다. 계약의 칸이 통째로 없으면 null로 두어 화면이 '세지 못함'을 보인다.
import type { GateStatus } from '@peaket/api-client/model';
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
}
export interface GateReasonRow {
  code: string;
  label: string;
  count: string;
  share: string;
}
export interface GateDeviceRow {
  key: string;
  name: string;
  zone: string;
  mode: string;
  ready: string;
  sync: string;
  pending: string;
  isLate: boolean;
}
export interface GateStatusView {
  tiles: GateTile[];
  zones: GateZoneRow[] | null;
  rejects: GateReasonRow[] | null;
  checks: GateReasonRow[] | null;
  devices: GateDeviceRow[];
}

const sum = (counts: Readonly<Record<string, number>>): number => Object.values(counts).reduce((total, n) => total + n, 0);
const cases = (n: number | undefined): string | null => (n === undefined ? null : `${fmt(n)}건`);

function zoneRows(entered: Record<string, number> | undefined, tickets: Record<string, number> | undefined): GateZoneRow[] | null {
  if (!entered) return null;
  const zones = [...new Set([...Object.keys(tickets ?? {}), ...Object.keys(entered)])].sort((a, b) => a.localeCompare(b, 'ko'));
  return zones.map((zone) => {
    const count = entered[zone] ?? 0;
    const total = tickets?.[zone] ?? 0;
    return { zone, entered: total > 0 ? `${fmt(count)}명 / ${fmt(total)}장` : `${fmt(count)}명`, percent: total > 0 ? Math.min(100, Math.round((count / total) * 100)) : null };
  });
}

function reasonRows(counts: Record<string, number> | undefined): GateReasonRow[] | null {
  if (!counts) return null;
  const total = sum(counts);
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .map(([code, n]) => ({ code, label: REASON_LABEL[code] ?? '기타 사유', count: `${fmt(n)}건`, share: `${fmt((n / total) * 100, 1)}%` }));
}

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
  const { checksByReason, rejectsByReason, boothCount, overrideCount, entryClosedAt } = status;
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
      { label: '예외 통과', text: cases(overrideCount), meta: '현장 책임자가 통과시킨 건수' },
    ],
    zones: zoneRows(status.entriesByZone, status.ticketsByZone),
    rejects: reasonRows(rejectsByReason),
    checks: reasonRows(checksByReason),
    devices: devices.map(({ device: d, key, ageMs, isLate }) => ({
      key,
      name: d.name ?? '이름 없는 기기',
      zone: d.placement?.gateZone ?? '—',
      mode: d.placement?.mode === 'OUT' ? '퇴장' : '입장',
      ready: d.ready ? '준비됨' : '보고 전',
      sync: ageMs === null ? '—' : ageText(ageMs),
      pending: `${fmt(d.pendingUploads ?? 0)}건`,
      isLate,
    })),
  };
}
