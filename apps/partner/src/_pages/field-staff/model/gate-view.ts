// SCR-037 현황 응답(gate-status)을 현장 운영 화면의 값(OpsView)으로 옮긴다.
// 응답에 없는 칸(로그인·점검 시각·비율)은 지어내지 않고 null이나 '원천 없음'으로 남긴다.
import { ageTextOf, isoOf, isRecord, kstClockOf, kstTimeOf, NO_SOURCE, numOf, textOf } from './ops-read';
import type { OpsRound } from './ops-rounds';
import type { OpsDeviceView, OpsPlacementView, OpsReadinessView, OpsRejectRow, OpsSourceNotes, OpsTileView, OpsView, OpsZoneView } from './ops-view';

/** 마지막 동기화가 이만큼 지나면 지연이다. 경보 문장의 '2분'과 같은 값이다 */
const SYNC_LATE_MS = 2 * 60_000;

/** d5 §6.11의 다섯 사유(판정 열). 서버 rejectsByReason은 REJECT만 세므로 확인 필요 둘은 늘 원천 없음이다 */
const REJECT_CANON: readonly { code: string; label: string; verdict: '거부' | '확인 필요' }[] = [
  { code: 'QR_EXPIRED', label: '유효시간이 지난 QR', verdict: '거부' },
  { code: 'WRONG_ZONE', label: '다른 게이트 구역', verdict: '거부' },
  { code: 'KEY_UNKNOWN', label: '키 미반영', verdict: '거부' },
  { code: 'NO_EXIT_RECORD', label: '퇴장 기록 없음', verdict: '확인 필요' },
  { code: 'NO_ENTRY_RECORD', label: '입장 기록 없음', verdict: '확인 필요' },
];

/** 계약 밖 사유가 와도 원문 코드를 숨기지 않고 아는 이름만 붙인다 */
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

function deviceViewOf(item: Record<string, unknown>, index: number, nowMs: number, closed: boolean): OpsDeviceView {
  const name = textOf(item.name) ?? textOf(item.deviceId) ?? NO_SOURCE;
  const placement = isRecord(item.placement) ? item.placement : null;
  const ready = typeof item.ready === 'boolean' ? item.ready : null;
  const lastSyncAt = isoOf(item.lastSyncAt);
  const pending = numOf(item.pendingUploads);
  const packageSeq = numOf(item.packageSeq);
  const loggedIn = typeof item.staffLoggedIn === 'boolean' ? item.staffLoggedIn : null;
  const ageMs = lastSyncAt === null ? null : Math.max(0, nowMs - Date.parse(lastSyncAt));
  const syncLate = ageMs !== null && ageMs > SYNC_LATE_MS;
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
  const unknown = tally.unknown === 0 ? '' : ` · ${tally.unknown}대 준비 여부 원천 없음`;
  return { label, value: `${tally.ready}/${tally.total}대`, meta: `${unreported}${unknown}`, muted: false };
}

function entryTileOf(entries: readonly ZoneCount[] | null, tickets: readonly ZoneCount[] | null): OpsTileView {
  const total = tickets === null ? '전체 티켓 수 원천 없음' : ticketsText(sumOf(tickets.map((t) => t.count)));
  return { label: '입장', value: peopleText(entries === null ? null : sumOf(entries.map((e) => e.count))), meta: `구역별 응답 합계 · ${total}`, muted: entries === null };
}

const rejectTileOf = (rejects: ReadonlyMap<string, number> | null): OpsTileView => ({
  label: '거부',
  value: casesText(rejects === null ? null : sumOf(rejects.values())),
  meta: '사유별 응답 합계 · 확인 필요 건수 원천 없음',
  muted: rejects === null,
});

const flagTileOf = (openFlags: number | null): OpsTileView => ({
  label: '이상 표시',
  value: casesText(openFlags),
  meta: openFlags === null ? '이상 표시 수가 응답에 없습니다' : `미처리(OPEN) ${openFlags.toLocaleString('ko-KR')}건 · 전체 이상 표시 수는 응답에 없음`,
  muted: openFlags === null,
});

/* ---------- 구역·거부 사유·준비 점검 ---------- */

function zoneViewOf(zone: string, entries: readonly ZoneCount[] | null, tickets: readonly ZoneCount[] | null): OpsZoneView {
  const count = entries?.find((e) => e.zone === zone)?.count ?? null;
  const ticketCount = tickets?.find((t) => t.zone === zone)?.count;
  const noTicketsMeta = count === null ? '이 구역 입장 기록은 응답에 없음' : '티켓 수·입장 비율 원천 없음';
  return {
    zone,
    // 배치된 구역은 입장 기록이 없어도 목록에 남긴다. 건수는 응답에 없으므로 0으로 지어내지 않는다
    count: peopleText(count),
    meta: ticketCount === undefined ? noTicketsMeta : ticketsText(ticketCount),
    bar: null,
    now: null,
    text: count === null ? `${zone} 입장 기록이 응답에 없음` : `${zone} ${count.toLocaleString('ko-KR')}명 입장 · 티켓 수와 비율은 응답에 없음`,
  };
}

/** 정해 둔 다섯 사유를 먼저 두고, 응답에만 있는 사유는 0건을 빼고 덧붙인다 */
function rejectRowsOf(rejects: ReadonlyMap<string, number> | null): OpsRejectRow[] {
  const known = REJECT_CANON.map((r) => ({ key: r.code, reason: r.label, verdict: r.verdict, count: casesText(rejects?.get(r.code) ?? null) }));
  const extra = [...(rejects ?? [])]
    .filter(([code, n]) => n > 0 && !REJECT_CANON.some((r) => r.code === code))
    .map(([code, n]) => ({ key: code, reason: `${REJECT_EXTRA[code] ?? code}(${code})`, verdict: '거부', count: casesText(n) }));
  return [...known, ...extra];
}

/** 입장 시작 전이면 참(현장 점검 단계). 마감 뒤에는 거짓이다 */
function isBeforeEntry(round: OpsRound | null, closed: boolean, nowMs: number): boolean {
  if (closed || round?.entryOpensAt == null) return false;
  return nowMs < Date.parse(round.entryOpensAt);
}

const readinessOf = (tally: DeviceTally | null, pre: boolean): OpsReadinessView => ({
  readyCount: tally?.ready ?? null,
  deviceCount: tally?.total ?? null,
  pre,
  doneAt: null,
  interactive: false,
  spareNote: NO_SOURCE,
  boothNote: NO_SOURCE,
});

function deviceNoteOf(tally: DeviceTally | null, devices: readonly OpsDeviceView[]): string | undefined {
  if (tally === null) return '기기 목록이 gate-status 응답에 없습니다.';
  return devices.some((d) => d.loginMissing) ? '로그인 상태는 gate-status 응답에 없습니다.' : undefined;
}

const sourceNotesOf = (deviceNote: string | undefined, hasTickets: boolean): OpsSourceNotes => ({
  readiness: '예비 기기 로그인·목록과 부스 회선은 gate-status 응답에 없습니다.',
  devices: deviceNote,
  zones: hasTickets
    ? '티켓 수는 취소·환불한 티켓을 뺀 것입니다. 아직 입장 기록이 없는 구역은 원천 없음으로 둡니다.'
    : '구역별 티켓 장수와 입장 비율은 gate-status 응답에 없습니다. 배치 구역에 입장 기록이 없으면 원천 없음으로 둡니다.',
  rejects: '0건인 사유는 서버가 싣지 않아 원천 없음으로 둡니다. 퇴장·입장 기록 없음(확인 필요) 건수는 이 응답에 없습니다.',
});

/* ---------- 화면 ---------- */

/** gate-status 응답 → 현장 운영 화면. nowMs는 동기화 경과와 '지금'을 세는 데 쓴다 */
export function gateViewOf(raw: unknown, round: OpsRound | null, nowMs: number): OpsView {
  const source = isRecord(raw) ? raw : {};
  const entryClosedAt = isoOf(source.entryClosedAt) ?? round?.entryClosedAt ?? null;
  const closed = entryClosedAt !== null && Date.parse(entryClosedAt) <= nowMs;

  const rawDevices = Array.isArray(source.devices) ? source.devices.filter(isRecord) : null;
  const placed = (rawDevices ?? []).filter((d) => isRecord(d.placement));
  const spares = (rawDevices ?? []).filter((d) => !isRecord(d.placement));
  // 준비 상태와 미보고 수는 이 회차에 배치한 기기만 센다
  const devices = placed.map((d, index) => deviceViewOf(d, index, nowMs, closed));
  const tally = rawDevices === null ? null : tallyOf(devices);

  const entries = zoneCountsOf(source.entriesByZone);
  const tickets = zoneCountsOf(source.ticketsByZone);
  const rejectCounts = countsOf(source.rejectsByReason);
  const rejects = rejectCounts === null ? null : new Map(rejectCounts);
  const openFlags = numOf(source.openFlags);

  return {
    mode: closed ? 'closed' : 'live',
    time: {
      entryOpens: round?.entryOpensText ?? null,
      now: closed ? null : kstTimeOf(nowMs),
      startsAt: kstTimeOf(round?.startsAt),
      entryCloses: kstTimeOf(entryClosedAt),
      closed,
    },
    tiles: [deviceTileOf(tally), entryTileOf(entries, tickets), rejectTileOf(rejects), flagTileOf(openFlags)],
    readiness: readinessOf(tally, isBeforeEntry(round, closed, nowMs)),
    placements: [...placed, ...spares].flatMap(placementViewOf),
    devices,
    devicesSub: '이 회차에 배치한 기기',
    zones: zoneNamesOf(entries, devices).map((zone) => zoneViewOf(zone, entries, tickets)),
    rejects: rejectRowsOf(rejects),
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
    sourceNotes: sourceNotesOf(deviceNoteOf(tally, devices), tickets !== null),
    // 입장 기록을 마감하면 배치를 바꿀 일이 없다. 오래된 값 표시(stale)는 LiveOpsPanel이 덮어쓴다
    editPlacements: !closed,
    reentryAllowed: round?.reentryAllowed ?? null,
    zoneSummary: tickets?.map((t) => ({ zone: t.zone, tickets: ticketsText(t.count), placed: `배치 ${devices.filter((d) => d.zone === t.zone).length}대` })) ?? null,
    gateZones: zoneNamesOf(tickets, devices),
    stale: false,
  };
}
