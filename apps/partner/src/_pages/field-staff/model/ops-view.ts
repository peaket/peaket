// SCR-037 현장 운영 탭의 실제 응답 해석. gate-status·flags를 화면 모양(OpsView)으로 옮긴다.
// 목업은 ops-preview.ts에만 있고 이 파일은 실제 경로(client 묶음)가 가져간다. 계약(openapi GateStatus·GateFlag)에
// 없는 값은 지어내지 않고 null로 두어 화면이 '원천 없음'을 보이게 한다.
// 시각은 모두 KST(Asia/Seoul) 고정이고 실행 환경 시간대에 기대지 않는다.
import { kstStamp } from '@/shared/lib/kst';
import type { OpsMode } from './fixtures';

/* ---------- 화면 값 ---------- */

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

/** 공연 상세(GET /v1/partner/productions/{productionId})의 회차 한 줄에서 화면이 쓰는 값만 */
export interface OpsRound {
  eventId: string;
  /** 입장 정책 바꾸기의 If-Match로 보낼 판 */
  version: number | null;
  openAt: string | null;
  startsAt: string;
  startsAtText: string;
  entryOpensAt: string | null;
  entryOpensText: string | null;
  entryClosedAt: string | null;
  reentryAllowed: boolean;
}

/* ---------- 시각·글자 ---------- */

const KST_TIME = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const KST_CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isoOf = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/** '17:12 KST'. 값이 없거나 모양이 틀리면 null */
export function kstTimeOf(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(at) ? `${KST_TIME.format(new Date(at))} KST` : null;
}

/** '17:00:44 KST'(이상 표시 시각) */
export function kstClockOf(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(at) ? `${KST_CLOCK.format(new Date(at))} KST` : null;
}

/** 'n초 전'·'n분 전'·'n시간 n분 전' */
export function ageTextOf(seconds: number): string {
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  return `${hours}시간 ${minutes % 60}분 전`;
}

const countText = (n: number | null): string => (n === null ? '원천 없음' : `${n.toLocaleString('ko-KR')}건`);
/** '3분 전' → '3분'(경보 문장은 '3분 넘음'으로 쓴다) */
const elapsedWord = (text: string | null): string => (text ?? '').replace(/\s*전$/, '');

/* ---------- 사유 이름 ---------- */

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

const FLAG_KIND: Record<string, string> = {
  DUPLICATE: '중복 입장',
  NO_EXIT: '퇴장 기록 없음',
  AFTER_CANCEL: '취소 뒤 입장',
  OUT_OF_SESSION: '세션 밖 기록',
  AFTER_CLOSE: '마감 뒤 도착',
  TIME_UNCERTAIN: '시각 불확실',
  OVERRIDE_REVIEW: '예외 통과 사후 검토',
  STALE_VERSION: '낡은 판',
};

const FLAG_STATUS: Record<string, { result: string; badge: string }> = {
  OPEN: { result: '미처리', badge: 'badge badge-warning' },
  OK: { result: '정상 확인', badge: 'badge badge-success' },
  SUSPECT: { result: '부정 의심', badge: 'badge badge-danger' },
  UNDETERMINED: { result: '판단 불가', badge: 'badge' },
};

function flagKindOf(kind: string | null, awareness: string | null): string {
  if (kind === null) return '원천 없음';
  if (kind === 'DUPLICATE' && awareness === 'CONCURRENT') return '중복 입장(동시)';
  if (kind === 'DUPLICATE' && awareness === 'KNOWN') return '중복 입장(알고도 통과)';
  return FLAG_KIND[kind] ?? kind;
}

/* ---------- 실제 API ---------- */

/** 처음 열 때 고를 회차: 입장이 열린 가장 늦은 회차(마감 전) → 다음에 열 회차 → 마지막 회차 */
export function defaultOpsRoundOf(rounds: readonly OpsRound[], nowMs: number): OpsRound | null {
  if (rounds.length === 0) return null;
  const opened = rounds.filter((r) => r.entryOpensAt !== null && nowMs >= Date.parse(r.entryOpensAt));
  const lastOpened = opened[opened.length - 1] ?? null;
  if (lastOpened !== null) {
    const closes = lastOpened.entryClosedAt === null ? null : Date.parse(lastOpened.entryClosedAt);
    if (closes === null || nowMs < closes) return lastOpened;
  }
  const next = rounds.find((r) => {
    const opens = r.entryOpensAt === null ? Date.parse(r.startsAt) : Date.parse(r.entryOpensAt);
    return opens > nowMs;
  });
  return next ?? lastOpened ?? rounds[rounds.length - 1] ?? null;
}

/** 공연 상세의 회차 배열 → 화면 회차. eventId·startsAt이 없는 줄은 버린다 */
export function opsRoundsOf(raw: unknown): OpsRound[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.events) ? raw.events : [];
  const rounds: OpsRound[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const eventId = textOf(item.eventId);
    const startsAt = isoOf(item.startsAt);
    if (eventId === null || startsAt === null) continue;
    const entryOpensAt = isoOf(item.entryOpensAt);
    rounds.push({
      eventId,
      version: numOf(item.version),
      openAt: isoOf(item.openAt),
      startsAt,
      startsAtText: kstStamp(startsAt),
      entryOpensAt,
      entryOpensText: kstTimeOf(entryOpensAt),
      entryClosedAt: isoOf(item.entryClosedAt),
      reentryAllowed: item.reentryAllowed === true,
    });
  }
  return rounds.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/**
 * gate-status 응답 → 현장 운영 화면. nowMs는 동기화 경과와 '지금'을 세는 데 쓴다.
 * 응답에 없는 칸(전체 티켓 수·비율·로그인·점검 시각)은 null/'원천 없음'으로 남긴다.
 */
export function gateViewOf(raw: unknown, round: OpsRound | null, nowMs: number): OpsView {
  const source = isRecord(raw) ? raw : {};
  const entryClosedAt = isoOf(source.entryClosedAt) ?? round?.entryClosedAt ?? null;
  const closedAtMs = entryClosedAt === null ? null : Date.parse(entryClosedAt);
  const closed = closedAtMs !== null && Number.isFinite(closedAtMs) && closedAtMs <= nowMs;
  const rawDevices = Array.isArray(source.devices) ? source.devices : null;
  const placedDevices = (rawDevices ?? []).filter((item) => isRecord(item) && isRecord(item.placement));
  const spares = (rawDevices ?? []).filter((item) => isRecord(item) && !isRecord(item.placement));
  // 준비 상태와 미보고 수는 이 회차에 배치한 기기만 센다
  const devices = placedDevices.flatMap((item, index) => {
    if (!isRecord(item)) return [];
    const name = textOf(item.name) ?? textOf(item.deviceId) ?? '원천 없음';
    const placement = isRecord(item.placement) ? item.placement : null;
    const gateZone = placement ? textOf(placement.gateZone) : null;
    const rawMode = placement ? textOf(placement.mode) : null;
    const mode = rawMode === 'OUT' ? '퇴장' : rawMode === 'IN' ? '입장' : null;
    const ready = typeof item.ready === 'boolean' ? item.ready : null;
    const lastSyncAt = isoOf(item.lastSyncAt);
    const pending = numOf(item.pendingUploads);
    const packageSeq = numOf(item.packageSeq);
    const loggedIn = typeof item.staffLoggedIn === 'boolean' ? item.staffLoggedIn : null;
    const ageMs = lastSyncAt === null ? null : Math.max(0, nowMs - Date.parse(lastSyncAt));
    // 마지막 동기화가 2분을 넘으면 지연으로 본다(경보 문장도 같은 기준을 쓴다)
    const syncLate = ageMs !== null && ageMs > 2 * 60_000;
    const badge =
      syncLate
        ? { cls: 'badge badge-danger', label: '동기화 지연' }
        : ready === false
          ? { cls: 'badge', label: '미보고' }
          : ready === null
            ? { cls: 'badge badge-outline', label: '원천 없음' }
            : pending !== null && pending > 0
              ? { cls: 'badge badge-warning', label: '업로드 대기' }
              : { cls: 'badge badge-success', label: closed ? '업로드 마침' : '준비' };
    return [
      {
        key: textOf(item.deviceId) ?? `${name}-${index}`,
        device: name,
        zone: gateZone,
        mode,
        ready,
        login: loggedIn === true ? '로그인함' : loggedIn === false ? '로그인 안 함' : '원천 없음',
        loginMissing: loggedIn === null,
        serial: packageSeq === null ? '원천 없음' : `#${packageSeq}`,
        lastSync: kstClockOf(lastSyncAt) ?? '원천 없음',
        syncAge: ageMs === null ? null : ageTextOf(Math.floor(ageMs / 1000)),
        syncLate,
        pendingUploads: pending === null ? '원천 없음' : `${pending.toLocaleString('ko-KR')}건`,
        pendingBold: pending !== null && pending > 0,
        badge: badge.cls,
        label: badge.label,
        warn: syncLate,
      },
    ];
  });

  const entries = isRecord(source.entriesByZone)
    ? Object.entries(source.entriesByZone).flatMap(([zone, value]) => {
        const n = numOf(value);
        return n === null ? [] : [{ zone, count: n }];
      })
    : null;
  entries?.sort((a, b) => a.zone.localeCompare(b.zone, 'ko'));

  const rejectCounts = isRecord(source.rejectsByReason)
    ? new Map(
        Object.entries(source.rejectsByReason).flatMap(([code, value]) => {
          const n = numOf(value);
          return n === null ? [] : [[code, n] as const];
        }),
      )
    : null;
  const rejects: OpsRejectRow[] = REJECT_CANON.map((r) => ({
    key: r.code,
    reason: r.label,
    verdict: r.verdict,
    count: rejectCounts?.has(r.code) ? countText(rejectCounts.get(r.code) ?? null) : '원천 없음',
  }));
  if (rejectCounts !== null) {
    for (const [code, n] of rejectCounts) {
      if (REJECT_CANON.some((r) => r.code === code) || n <= 0) continue;
      rejects.push({ key: code, reason: `${REJECT_EXTRA[code] ?? code}(${code})`, verdict: '거부', count: countText(n) });
    }
  }

  const openFlags = numOf(source.openFlags);
  const boothCount = numOf(source.boothCount);
  const overrideCount = numOf(source.overrideCount);
  const deviceCount = rawDevices === null ? null : devices.length;
  const readyCount = rawDevices === null ? null : devices.filter((d) => d.ready === true).length;
  const unreported = rawDevices === null ? null : devices.filter((d) => d.ready === false).length;
  const readyUnknown = rawDevices === null ? null : devices.filter((d) => d.ready === null).length;
  const entryTotal = entries === null ? null : entries.reduce((sum, e) => sum + e.count, 0);
  const rejectTotal = rejectCounts === null ? null : [...rejectCounts.values()].reduce((sum, n) => sum + n, 0);
  const loggedInMissing = devices.some((d) => d.loginMissing);
  // 배치된 구역은 입장 기록이 없어도 목록에 남긴다. 건수는 응답에 없으므로 0으로 지어내지 않는다
  const entryByZone = new Map((entries ?? []).map((e) => [e.zone, e.count] as const));
  const tickets = isRecord(source.ticketsByZone)
    ? Object.entries(source.ticketsByZone).flatMap(([zone, value]) => {
        const n = numOf(value);
        return n === null ? [] : [{ zone, count: n }];
      })
    : null;
  tickets?.sort((a, b) => a.zone.localeCompare(b.zone, 'ko'));
  const ticketsText = (count: number): string => `티켓 ${count.toLocaleString('ko-KR')}장`;
  const ticketCountOf = (zone: string): number | undefined => tickets?.find((t) => t.zone === zone)?.count;
  const placedCountOf = (zone: string): number => devices.filter((d) => d.zone === zone).length;
  const gateZones = [...new Set([...(tickets ?? []).map((t) => t.zone), ...devices.flatMap((d) => (d.zone === null ? [] : [d.zone]))])].sort((a, b) => a.localeCompare(b, 'ko'));
  const zoneNames = [...new Set([...(entries ?? []).map((e) => e.zone), ...devices.flatMap((d) => (d.zone === null ? [] : [d.zone]))])].sort((a, b) =>
    a.localeCompare(b, 'ko'),
  );

  return {
    mode: closed ? 'closed' : 'live',
    time: {
      entryOpens: round?.entryOpensText ?? null,
      now: closed ? null : (kstTimeOf(nowMs) ?? null),
      startsAt: round === null ? null : (kstTimeOf(round.startsAt) ?? null),
      entryCloses: kstTimeOf(entryClosedAt),
      closed,
    },
    tiles: [
      {
        label: '기기 준비',
        value: deviceCount === null || readyCount === null ? '원천 없음' : deviceCount === 0 ? '0대' : `${readyCount}/${deviceCount}대`,
        meta:
          deviceCount === null
            ? '기기 목록이 응답에 없습니다'
            : deviceCount === 0
              ? '배치된 기기 없음'
              : `${unreported === null || unreported === 0 ? '미보고 없음' : `${unreported}대 미보고`}${readyUnknown ? ` · ${readyUnknown}대 준비 여부 원천 없음` : ''}`,
        muted: deviceCount === null,
      },
      {
        label: '입장',
        value: entryTotal === null ? '원천 없음' : `${entryTotal.toLocaleString('ko-KR')}명`,
        meta: `구역별 응답 합계 · ${tickets === null ? '전체 티켓 수 원천 없음' : ticketsText(tickets.reduce((sum, t) => sum + t.count, 0))}`,
        muted: entryTotal === null,
      },
      {
        label: '거부',
        value: rejectTotal === null ? '원천 없음' : countText(rejectTotal),
        meta: '사유별 응답 합계 · 확인 필요 건수 원천 없음',
        muted: rejectTotal === null,
      },
      {
        label: '이상 표시',
        value: openFlags === null ? '원천 없음' : countText(openFlags),
        meta: openFlags === null ? '이상 표시 수가 응답에 없습니다' : `미처리(OPEN) ${openFlags.toLocaleString('ko-KR')}건 · 전체 이상 표시 수는 응답에 없음`,
        muted: openFlags === null,
      },
    ],
    readiness: {
      readyCount,
      deviceCount,
      // 입장 시작 전이면 참(현장 점검 단계). 마감 뒤에는 거짓이다
      pre: !closed && round?.entryOpensAt != null && Number.isFinite(Date.parse(round.entryOpensAt)) && nowMs < Date.parse(round.entryOpensAt),
      doneAt: null,
      interactive: false,
      spareNote: '원천 없음',
      boothNote: '원천 없음',
    },
    placements: [...placedDevices, ...spares].flatMap((item) => placementViewOf(item)),
    devices,
    devicesSub: '이 회차에 배치한 기기',
    zones: zoneNames.map((zone) => {
      const n = entryByZone.get(zone) ?? null;
      const ticketCount = ticketCountOf(zone);
      return {
        zone,
        count: n === null ? '원천 없음' : `${n.toLocaleString('ko-KR')}명`,
        meta: ticketCount !== undefined ? ticketsText(ticketCount) : n === null ? '이 구역 입장 기록은 응답에 없음' : '티켓 수·입장 비율 원천 없음',
        bar: null,
        now: null,
        text: n === null ? `${zone} 입장 기록이 응답에 없음` : `${zone} ${n.toLocaleString('ko-KR')}명 입장 · 티켓 수와 비율은 응답에 없음`,
      };
    }),
    rejects,
    // 이상 표시 목록은 별도 API(flagPageOf)가 채운다. 현황 응답에는 미처리 수(openFlags)만 있다
    flags: [],
    flagsSub: '',
    close: {
      openFlags: countText(openFlags),
      overrides: countText(overrideCount),
      booths: countText(boothCount),
      unreported: unreported === null ? '원천 없음' : `${unreported}대`,
    },
    syncAlerts: devices
      .filter((d) => d.syncLate)
      .map((d) => `${d.device} 동기화 ${elapsedWord(d.syncAge)} 넘음(2분 넘으면 경보) · 마지막 동기화 ${d.lastSync} · 업로드 대기 ${d.pendingUploads}`),
    sourceNotes: {
      readiness: '예비 기기 로그인·목록과 부스 회선은 gate-status 응답에 없습니다.',
      devices:
        rawDevices === null
          ? '기기 목록이 gate-status 응답에 없습니다.'
          : loggedInMissing
            ? '로그인 상태는 gate-status 응답에 없습니다.'
            : undefined,
      zones: tickets === null ? '구역별 티켓 장수와 입장 비율은 gate-status 응답에 없습니다. 배치 구역에 입장 기록이 없으면 원천 없음으로 둡니다.' : '티켓 수는 취소·환불한 티켓을 뺀 것입니다. 아직 입장 기록이 없는 구역은 원천 없음으로 둡니다.',
      rejects: '0건인 사유는 서버가 싣지 않아 원천 없음으로 둡니다. 퇴장·입장 기록 없음(확인 필요) 건수는 이 응답에 없습니다.',
    },
    // 입장 기록을 마감하면 배치를 바꿀 일이 없다. 오래된 값 표시(stale)는 LiveOpsPanel이 덮어쓴다
    editPlacements: !closed,
    reentryAllowed: round?.reentryAllowed ?? null,
    zoneSummary: tickets === null ? null : tickets.map((t) => ({ zone: t.zone, tickets: ticketsText(t.count), placed: `배치 ${placedCountOf(t.zone)}대` })),
    gateZones,
    stale: false,
  };
}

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
      mode: placement?.mode === 'OUT' ? '퇴장' : placement?.mode === 'IN' ? '입장' : null,
      ...(version === null ? {} : { version }),
    },
  ];
}

/** 응답에서 기기 하나의 배치를 찾는다. 없으면 undefined */
export function placementOf(raw: unknown, deviceId: string): OpsPlacementView | undefined {
  const list = isRecord(raw) && Array.isArray(raw.devices) ? raw.devices : [];
  return list.flatMap(placementViewOf).find((p) => p.key === deviceId);
}

/** flags 응답 → 화면 줄과 다음 커서. 모양이 계약과 다르면 null(화면은 오류로 보인다) */
export function flagPageOf(raw: unknown): { rows: OpsFlagRow[]; nextCursor: string | null } | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  const rows: OpsFlagRow[] = [];
  for (const item of raw.items) {
    if (!isRecord(item)) return null;
    const flagId = textOf(item.flagId);
    const createdAt = isoOf(item.createdAt);
    // 계약에서 선택 칸이지만 서버는 늘 싣는다. 빠진 줄을 조용히 버리면 '이상 표시 없음'으로 잘못 보인다
    if (flagId === null || createdAt === null) return null;
    const status = textOf(item.status);
    const view = status === null ? null : FLAG_STATUS[status];
    const seat = textOf(item.seatLabel) ?? '좌석 표시 없음';
    rows.push({
      key: flagId,
      seat,
      kind: flagKindOf(textOf(item.kind), textOf(item.awareness)),
      at: kstClockOf(createdAt) ?? '원천 없음',
      result: view?.result ?? '원천 없음',
      badge: view?.badge ?? 'badge badge-outline',
    });
  }
  return { rows, nextCursor: textOf(raw.nextCursor) };
}

/** 커서 '더 보기'로 이어 붙일 때 같은 flagId를 두 번 그리지 않는다 */
export function mergeFlagRows(prev: readonly OpsFlagRow[], next: readonly OpsFlagRow[]): OpsFlagRow[] {
  const seen = new Set(prev.map((r) => r.key));
  const merged = [...prev];
  for (const row of next) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    merged.push(row);
  }
  return merged;
}
