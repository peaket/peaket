// SCR-037 현황 응답(gate-status)을 현장 운영 화면의 값(OpsView)으로 옮긴다.
// 응답에 없는 칸은 지어내지 않고 null이나 '정보 없음'으로 남긴다. 건수 묶음(구역·사유)에 이름이 없는 것은 서버가 0건을 싣지 않은 것이므로 0이다.
import { ageTextOf, isoOf, isRecord, kstClockOf, kstTimeOf, NO_SOURCE, numOf, textOf } from './ops-read';
import type { OpsRound } from './ops-rounds';
import { recommendedScannersText } from './scanner-capacity';
import type { OpsDeviceView, OpsPlacementView, OpsReadinessView, OpsRejectRow, OpsSourceNotes, OpsTileView, OpsView, OpsZoneSummaryView, OpsZoneView } from './ops-view';

/** 마지막 동기화가 이만큼 지나면 지연이다. 경보 문장의 '2분'과 같은 값이다 */
const SYNC_LATE_MS = 2 * 60_000;

/** 공연이 끝나고 이만큼 뒤부터 입장 기록을 마감한다(offline-gate §7.3 '역할 유효 끝') */
const CLOSE_AFTER_END_MS = 2 * 3_600_000;

/** d5 §6.11의 다섯 사유(판정 열). 거부는 rejectsByReason, 확인 필요는 checksByReason이 센다 */
const REJECT_CANON: readonly { code: string; label: string; verdict: '거부' | '확인 필요' }[] = [
  { code: 'QR_EXPIRED', label: '유효시간이 지난 QR', verdict: '거부' },
  { code: 'WRONG_ZONE', label: '다른 게이트 구역', verdict: '거부' },
  { code: 'KEY_UNKNOWN', label: '키 미반영', verdict: '거부' },
  { code: 'NO_EXIT_RECORD', label: '퇴장 기록 없음', verdict: '확인 필요' },
  { code: 'NO_ENTRY_RECORD', label: '입장 기록 없음', verdict: '확인 필요' },
];

/** 다섯 사유 밖의 이름. 여기에도 없는 사유는 원문 코드를 숨기지 않는다 */
const REJECT_EXTRA: Record<string, string> = {
  INVALID_QR: '유효하지 않은 QR',
  UNSUPPORTED_VERSION: '지원하지 않는 QR 판',
  UNKNOWN_TICKET: '모르는 티켓',
  TICKET_CANCELLED: '취소·무효 티켓',
  KEY_REVOKED: '양도·취소·재발급된 옛 QR',
  BAD_SIGNATURE: '위조 의심',
  ALREADY_IN: '이미 입장함',
};

interface ZoneCount {
  zone: string;
  count: number;
}

const byName = (a: string, b: string): number => a.localeCompare(b, 'ko');
const sumOf = (counts: Iterable<number>): number => [...counts].reduce((sum, n) => sum + n, 0);
const casesText = (n: number | null): string => (n === null ? NO_SOURCE : `${n.toLocaleString('ko-KR')}건`);
const peopleText = (n: number | null): string => (n === null ? NO_SOURCE : `${n.toLocaleString('ko-KR')}명`);
/** 624명 / 1,200장 → '52.0%'. 티켓이 없으면 null */
const percentOf = (count: number, tickets: number | undefined): number | null => (tickets === undefined || tickets === 0 ? null : (count / tickets) * 100);
const ticketsText = (count: number): string => `티켓 ${count.toLocaleString('ko-KR')}장`;
/** '3분 전' → '3분'(경보 문장은 '3분 넘음'으로 쓴다) */
const elapsedWord = (text: string | null): string => (text ?? '').replace(/\s*전$/, '');

/** 이름마다의 건수. 칸이 없으면 null이고, 수가 아닌 것은 버린다 */
function countsOf(raw: unknown): [string, number][] | null {
  if (!isRecord(raw)) return null;
  return Object.entries(raw).flatMap(([name, value]): [string, number][] => {
    const n = numOf(value);
    return n === null ? [] : [[name, n]];
  });
}

function reasonMapOf(raw: unknown): ReadonlyMap<string, number> | null {
  const counts = countsOf(raw);
  return counts === null ? null : new Map(counts);
}

const zoneCountsOf = (raw: unknown): ZoneCount[] | null => countsOf(raw)?.map(([zone, count]) => ({ zone, count })).sort((a, b) => byName(a.zone, b.zone)) ?? null;

/** 구역 이름들: 응답의 구역과 지금 기기를 둔 구역 */
const zoneNamesOf = (counts: readonly ZoneCount[] | null, devices: readonly OpsDeviceView[]): string[] =>
  [...new Set([...(counts ?? []).map((c) => c.zone), ...devices.flatMap((d) => (d.zone === null ? [] : [d.zone]))])].sort(byName);

/* ---------- 기기 ---------- */

function modeTextOf(mode: unknown): string | null {
  if (mode === 'OUT') return '퇴장';
  return mode === 'IN' ? '입장' : null;
}

function loginTextOf(loggedIn: boolean | null): string {
  if (loggedIn === null) return NO_SOURCE;
  return loggedIn ? '로그인함' : '로그인 안 함';
}

function deviceBadgeOf(d: { syncLate: boolean; ready: boolean | null; pending: number | null; closed: boolean }): Pick<OpsDeviceView, 'badge' | 'label'> {
  if (d.syncLate) return { badge: 'badge badge-danger', label: '동기화 지연' };
  if (d.ready === false) return { badge: 'badge', label: '미보고' };
  if (d.ready === null) return { badge: 'badge badge-outline', label: NO_SOURCE };
  if (d.pending !== null && d.pending > 0) return { badge: 'badge badge-warning', label: '업로드 대기' };
  return { badge: 'badge badge-success', label: d.closed ? '업로드 마침' : '준비' };
}

/** 스캐너가 동기화하고 있어야 하는 때(입장 시작부터 공연 종료까지, offline-gate §6.3). 그 밖에는 꺼 두는 것이 정상이라 늦었다고 하지 않는다 */
function isSyncExpected(round: OpsRound | null, closed: boolean, nowMs: number): boolean {
  if (closed || round?.entryOpensAt == null || round.endsAt === null) return false;
  return Date.parse(round.entryOpensAt) <= nowMs && nowMs <= Date.parse(round.endsAt);
}

function deviceViewOf(item: Record<string, unknown>, index: number, { nowMs, closed, syncExpected }: { nowMs: number; closed: boolean; syncExpected: boolean }): OpsDeviceView {
  const name = textOf(item.name) ?? textOf(item.deviceId) ?? NO_SOURCE;
  const placement = isRecord(item.placement) ? item.placement : null;
  const ready = typeof item.ready === 'boolean' ? item.ready : null;
  const lastSyncAt = isoOf(item.lastSyncAt);
  const pending = numOf(item.pendingUploads);
  const packageSeq = numOf(item.packageSeq);
  const loggedIn = typeof item.staffLoggedIn === 'boolean' ? item.staffLoggedIn : null;
  const ageMs = lastSyncAt === null ? null : Math.max(0, nowMs - Date.parse(lastSyncAt));
  const syncLate = syncExpected && ageMs !== null && ageMs > SYNC_LATE_MS;
  return {
    key: textOf(item.deviceId) ?? `${name}-${index}`,
    device: name,
    zone: placement ? textOf(placement.gateZone) : null,
    mode: modeTextOf(placement?.mode),
    ready,
    login: loginTextOf(loggedIn),
    loginMissing: loggedIn === null,
    serial: packageSeq === null ? NO_SOURCE : `#${packageSeq}`,
    lastSync: kstClockOf(lastSyncAt) ?? NO_SOURCE,
    syncAge: ageMs === null ? null : ageTextOf(Math.floor(ageMs / 1000)),
    syncLate,
    pendingUploads: casesText(pending),
    pendingBold: pending !== null && pending > 0,
    ...deviceBadgeOf({ syncLate, ready, pending, closed }),
    warn: syncLate,
  };
}

const syncAlertOf = (d: OpsDeviceView): string => `${d.device} 동기화 ${elapsedWord(d.syncAge)} 넘음(2분 넘으면 경보) · 마지막 동기화 ${d.lastSync} · 업로드 대기 ${d.pendingUploads}`;

/** 기기 하나의 배치. 배치에 판이 없으면(옛 응답) 바꿀 수 없어 version을 비운다 */
function placementViewOf(item: unknown): OpsPlacementView[] {
  if (!isRecord(item)) return [];
  const deviceId = textOf(item.deviceId);
  if (deviceId === null) return [];
  const placement = isRecord(item.placement) ? item.placement : null;
  const version = placement === null ? 0 : numOf(placement.version);
  return [
    {
      key: deviceId,
      device: textOf(item.name) ?? deviceId,
      zone: placement ? textOf(placement.gateZone) : null,
      mode: modeTextOf(placement?.mode),
      ...(version === null ? {} : { version }),
    },
  ];
}

/** 응답에서 기기 하나의 배치를 찾는다. 없으면 undefined */
export function placementOf(raw: unknown, deviceId: string): OpsPlacementView | undefined {
  const list = isRecord(raw) && Array.isArray(raw.devices) ? raw.devices : [];
  return list.flatMap(placementViewOf).find((p) => p.key === deviceId);
}

/** 준비 보고별 기기 수. 기기 목록이 응답에 없으면 null이다 */
interface DeviceTally {
  /** 이 회차에 배치한 기기 */
  total: number;
  ready: number;
  unreported: number;
  unknown: number;
}

const tallyOf = (devices: readonly OpsDeviceView[]): DeviceTally => ({
  total: devices.length,
  ready: devices.filter((d) => d.ready === true).length,
  unreported: devices.filter((d) => d.ready === false).length,
  unknown: devices.filter((d) => d.ready === null).length,
});

/* ---------- 요약 타일 ---------- */

function deviceTileOf(tally: DeviceTally | null): OpsTileView {
  const label = '기기 준비';
  if (tally === null) return { label, value: NO_SOURCE, meta: '기기 목록이 응답에 없습니다', muted: true };
  if (tally.total === 0) return { label, value: '0대', meta: '배치된 기기 없음', muted: false };
  const unreported = tally.unreported === 0 ? '미보고 없음' : `${tally.unreported}대 미보고`;
  const unknown = tally.unknown === 0 ? '' : ` · ${tally.unknown}대 준비 여부 모름`;
  return { label, value: `${tally.ready}/${tally.total}대`, meta: `${unreported}${unknown}`, muted: false };
}

function entryTileOf(entries: readonly ZoneCount[] | null, tickets: readonly ZoneCount[] | null): OpsTileView {
  const entered = entries === null ? null : sumOf(entries.map((e) => e.count));
  const total = tickets === null ? undefined : sumOf(tickets.map((t) => t.count));
  const percent = entered === null ? null : percentOf(entered, total);
  const share = percent === null ? '' : ` · ${percent.toFixed(1)}%`;
  return { label: '입장', value: peopleText(entered), meta: total === undefined ? '티켓 수 정보 없음' : `${ticketsText(total)}${share}`, muted: entered === null };
}

const rejectTileOf = ({ rejects, checks }: ReasonCounts): OpsTileView => ({
  label: '거부',
  value: casesText(rejects === null ? null : sumOf(rejects.values())),
  meta: `확인 필요 ${casesText(checks === null ? null : sumOf(checks.values()))}`,
  muted: rejects === null,
});

const flagTileOf = (openFlags: number | null): OpsTileView => ({
  label: '이상 표시',
  value: casesText(openFlags),
  meta: '아직 처리하지 않은 것',
  muted: openFlags === null,
});

/* ---------- 구역·거부 사유·준비 점검 ---------- */

/** 사유별 건수. 칸이 응답에 없으면 null이고, 칸은 있는데 사유가 없으면 0건이다 */
interface ReasonCounts {
  rejects: ReadonlyMap<string, number> | null;
  checks: ReadonlyMap<string, number> | null;
}

function zoneViewOf(zone: string, entries: readonly ZoneCount[] | null, tickets: readonly ZoneCount[] | null): OpsZoneView {
  const count = entries === null ? null : (entries.find((e) => e.zone === zone)?.count ?? 0);
  const ticketCount = tickets === null ? undefined : (tickets.find((t) => t.zone === zone)?.count ?? 0);
  const percent = count === null ? null : percentOf(count, ticketCount);
  const ticketText = ticketCount === undefined ? '티켓 수 정보 없음' : ticketsText(ticketCount);
  const share = percent === null ? '' : ` · ${percent.toFixed(1)}%`;
  return {
    zone,
    count: peopleText(count),
    meta: `${ticketText}${share}`,
    // 취소·환불로 티켓이 줄면 입장한 수가 티켓 수보다 많을 수 있다. 막대는 끝에서 멈춘다
    bar: percent === null ? null : Math.min(100, percent),
    now: percent === null ? null : Math.min(100, Math.round(percent)),
    text: `${zone} ${peopleText(count)} 입장 · ${ticketText}${share}`,
  };
}

/** 정해 둔 다섯 사유를 먼저 두고, 응답에만 있는 사유는 0건을 빼고 덧붙인다 */
function rejectRowsOf({ rejects, checks }: ReasonCounts): OpsRejectRow[] {
  const known = REJECT_CANON.map((r) => {
    const counts = r.verdict === '거부' ? rejects : checks;
    return { key: r.code, reason: r.label, verdict: r.verdict, count: casesText(counts === null ? null : (counts.get(r.code) ?? 0)) };
  });
  const extra = [...(rejects ?? [])]
    .filter(([code, n]) => n > 0 && !REJECT_CANON.some((r) => r.code === code))
    .map(([code, n]) => ({ key: code, reason: REJECT_EXTRA[code] ?? `그 밖의 사유(${code})`, verdict: '거부', count: casesText(n) }));
  return [...known, ...extra];
}

/** 입장 시작 전이면 참(현장 점검 단계). 마감 뒤에는 거짓이다 */
function isBeforeEntry(round: OpsRound | null, closed: boolean, nowMs: number): boolean {
  if (closed || round?.entryOpensAt == null) return false;
  return nowMs < Date.parse(round.entryOpensAt);
}

/** 아직 마감하지 않은 회차가 가장 이르게 마감하는 때. 모든 기기가 업로드를 마쳤다고 보고해야 그때 마감한다 */
function earliestCloseText(round: OpsRound | null): string | null {
  return round?.endsAt == null ? null : `${kstTimeOf(Date.parse(round.endsAt) + CLOSE_AFTER_END_MS)} 이후`;
}

const readinessOf = (tally: DeviceTally | null, spareCount: number | null, pre: boolean): OpsReadinessView => ({
  readyCount: tally?.ready ?? null,
  deviceCount: tally?.total ?? null,
  spareCount,
  pre,
  doneAt: null,
  interactive: false,
});

const SOURCE_NOTES: OpsSourceNotes = {
  zones: '한 번 입장한 티켓은 나갔다 다시 들어와도 한 명으로 셉니다. 티켓 수는 취소·환불한 티켓을 뺀 것입니다.',
  rejects: '거부는 들여보내지 않은 스캔이고, 확인 필요는 현장 책임자가 살펴볼 스캔입니다.',
};

/* ---------- 화면 ---------- */

/** 표가 없는 구역에는 권장 대수를 적지 않는다 */
function zoneSummaryOf({ zone, count }: { zone: string; count: number }, devices: readonly Pick<OpsDeviceView, 'zone'>[]): OpsZoneSummaryView {
  const recommend = recommendedScannersText(count);
  return { zone, tickets: ticketsText(count), ...(recommend === undefined ? {} : { recommend }), placed: `배치 ${devices.filter((d) => d.zone === zone).length}대` };
}

/** gate-status 응답 → 현장 운영 화면. nowMs는 동기화 경과와 '지금'을 세는 데 쓴다 */
export function gateViewOf(raw: unknown, round: OpsRound | null, nowMs: number): OpsView {
  const source = isRecord(raw) ? raw : {};
  const entryClosedAt = isoOf(source.entryClosedAt) ?? round?.entryClosedAt ?? null;
  const closed = entryClosedAt !== null && Date.parse(entryClosedAt) <= nowMs;

  const rawDevices = Array.isArray(source.devices) ? source.devices.filter(isRecord) : null;
  const placed = (rawDevices ?? []).filter((d) => isRecord(d.placement));
  const spares = (rawDevices ?? []).filter((d) => !isRecord(d.placement));
  // 준비 상태와 미보고 수는 이 회차에 배치한 기기만 센다
  const syncExpected = isSyncExpected(round, closed, nowMs);
  const devices = placed.map((d, index) => deviceViewOf(d, index, { nowMs, closed, syncExpected }));
  const tally = rawDevices === null ? null : tallyOf(devices);

  const entries = zoneCountsOf(source.entriesByZone);
  const tickets = zoneCountsOf(source.ticketsByZone);
  const reasons: ReasonCounts = { rejects: reasonMapOf(source.rejectsByReason), checks: reasonMapOf(source.checksByReason) };
  const openFlags = numOf(source.openFlags);

  return {
    mode: closed ? 'closed' : 'live',
    time: {
      entryOpens: round?.entryOpensText ?? null,
      now: closed ? null : kstTimeOf(nowMs),
      startsAt: kstTimeOf(round?.startsAt),
      entryCloses: kstTimeOf(entryClosedAt) ?? earliestCloseText(round),
      closed,
    },
    tiles: [deviceTileOf(tally), entryTileOf(entries, tickets), rejectTileOf(reasons), flagTileOf(openFlags)],
    readiness: readinessOf(tally, rawDevices === null ? null : spares.length, isBeforeEntry(round, closed, nowMs)),
    placements: [...placed, ...spares].flatMap(placementViewOf),
    devices,
    hasLoginColumn: devices.some((d) => !d.loginMissing),
    devicesSub: '이 회차에 배치한 기기',
    zones: zoneNamesOf(entries, devices).map((zone) => zoneViewOf(zone, entries, tickets)),
    rejects: rejectRowsOf(reasons),
    // 이상 표시 목록은 별도 API(ops-flags.ts)가 채운다. 현황 응답에는 미처리 수(openFlags)만 있다
    flags: [],
    flagsSub: '',
    close: {
      openFlags: casesText(openFlags),
      overrides: casesText(numOf(source.overrideCount)),
      booths: casesText(numOf(source.boothCount)),
      unreported: tally === null ? NO_SOURCE : `${tally.unreported}대`,
    },
    syncAlerts: devices.filter((d) => d.syncLate).map(syncAlertOf),
    sourceNotes: tally === null ? { ...SOURCE_NOTES, devices: '기기 목록을 받지 못했습니다.' } : SOURCE_NOTES,
    // 입장 기록을 마감하면 배치를 바꿀 일이 없다. 오래된 값 표시(stale)는 LiveOpsPanel이 덮어쓴다
    editPlacements: !closed,
    reentryAllowed: round?.reentryAllowed ?? null,
    zoneSummary: tickets?.map((t) => zoneSummaryOf(t, devices)) ?? null,
    gateZones: zoneNamesOf(tickets, devices),
    stale: false,
  };
}
