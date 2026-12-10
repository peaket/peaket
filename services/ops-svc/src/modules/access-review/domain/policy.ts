// 접속기록 점검의 근무 일정·허용 IP 설정(OPS-275, ADR-0405 결정 1·2, internal-management-plan §4.2 `OFF_HOURS`·`OUTSIDE_IP`).
// - 근무 일정: JSON `{ roles, promoters, accounts }`. 값은 구간 글 목록이고 시각은 모두 KST다.
//   주간 `MON-FRI 09:00-18:00`(요일 목록·범위, `*`은 매일, 끝 `24:00` 허용, 끝이 시작보다 이르면 다음 날로 넘어간다)
//   절대 `2026-12-24T18:00/2026-12-25T09:00`(온콜·특근). 시작은 포함, 끝은 제외다.
//   행 하나의 일정은 계정 > 파트너(promoter) > 역할 가운데 가장 구체적인 하나만 쓴다(근무표가 있는 사람은 역할 기본값을 보지 않는다).
// - 허용 IP: gw-ops와 같은 CIDR 쉼표 목록(PEAKET_OPS_ALLOWED_IPS). 접두 없는 주소는 /32·/128이다.
// - 빈 값은 '설정 없음'(null)이고, 틀린 글은 RangeError다(조용히 규칙을 끄지 않는다). 오류 글에는 설정 값을 싣지 않는다.
import { BlockList, isIP } from 'node:net';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MINUTES = 24 * 60;
const DAY_MS = DAY_MINUTES * MINUTE_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 요일 이름(Date.getUTCDay 순서: 일요일 0) */
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
const WEEKLY = /^(\*|[A-Z]{3}(?:-[A-Z]{3})?(?:,[A-Z]{3}(?:-[A-Z]{3})?)*) ([0-2]\d):([0-5]\d)-([0-2]\d):([0-5]\d)$/;
const ABSOLUTE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})\/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$/;

export type ScheduleWindow =
  | { readonly kind: 'weekly'; readonly days: ReadonlySet<number>; readonly startMin: number; readonly endMin: number }
  | { readonly kind: 'absolute'; readonly fromMs: number; readonly toMs: number };

export interface WorkSchedule {
  readonly roles: ReadonlyMap<string, readonly ScheduleWindow[]>;
  readonly promoters: ReadonlyMap<string, readonly ScheduleWindow[]>;
  readonly accounts: ReadonlyMap<string, readonly ScheduleWindow[]>;
}

const fail = (what: string): never => {
  throw new RangeError(`근무 일정 설정이 올바르지 않다: ${what}`);
};

function dayIndex(name: string): number {
  const i = (DAYS as readonly string[]).indexOf(name);
  if (i < 0) fail('모르는 요일');
  return i;
}

function daysOf(spec: string): Set<number> {
  if (spec === '*') return new Set([0, 1, 2, 3, 4, 5, 6]);
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-') as [string, string | undefined];
    const from = dayIndex(a);
    const to = b === undefined ? from : dayIndex(b);
    // FRI-MON처럼 주를 넘는 범위도 받는다
    for (let d = from; ; d = (d + 1) % 7) {
      out.add(d);
      if (d === to) break;
    }
  }
  return out;
}

function minuteOf(h: string, m: string, allow24: boolean): number {
  const v = Number(h) * 60 + Number(m);
  if (v > DAY_MINUTES || (v === DAY_MINUTES && !allow24) || Number(h) > 24) fail('시각 범위');
  return v;
}

/** `YYYY-MM-DDTHH:MM`(KST)를 epoch 밀리초로. 달력에 없는 날은 거절한다 */
function kstLocalMs(s: string): number {
  const ms = Date.parse(`${s}:00+09:00`);
  if (!Number.isFinite(ms) || new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 16) !== s) fail('절대 구간 시각');
  return ms;
}

function windowOf(text: unknown): ScheduleWindow {
  if (typeof text !== 'string') return fail('구간은 글이어야 한다');
  const w = WEEKLY.exec(text);
  if (w) {
    const startMin = minuteOf(w[2]!, w[3]!, false);
    const endMin = minuteOf(w[4]!, w[5]!, true);
    if (startMin === endMin) fail('시작과 끝이 같다');
    return { kind: 'weekly', days: daysOf(w[1]!), startMin, endMin };
  }
  const a = ABSOLUTE.exec(text);
  if (a) {
    const fromMs = kstLocalMs(a[1]!);
    const toMs = kstLocalMs(a[2]!);
    if (toMs <= fromMs) fail('절대 구간의 끝이 시작보다 이르다');
    return { kind: 'absolute', fromMs, toMs };
  }
  return fail('구간 글 꼴');
}

function windowsMap(v: unknown, key: 'roles' | 'promoters' | 'accounts'): Map<string, readonly ScheduleWindow[]> {
  const out = new Map<string, readonly ScheduleWindow[]>();
  if (v === undefined) return out;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return fail(`${key}는 객체여야 한다`);
  for (const [name, list] of Object.entries(v as Record<string, unknown>)) {
    if (key !== 'roles' && !UUID.test(name)) fail(`${key}의 키는 UUID다`);
    if (key === 'roles' && !/^[a-z_]{1,32}$/.test(name)) fail('roles의 키는 역할 이름이다');
    if (!Array.isArray(list) || list.length === 0) fail(`${key} 값은 비지 않은 구간 목록이다`);
    out.set(key === 'roles' ? name : name.toLowerCase(), (list as unknown[]).map(windowOf));
  }
  return out;
}

/** 근무 일정 설정 글을 푼다. 비었으면 null(설정 없음), 틀리면 RangeError */
export function parseWorkSchedule(raw: string | undefined): WorkSchedule | null {
  if (raw === undefined || raw.trim() === '') return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return fail('JSON이 아니다');
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return fail('최상위는 객체다');
  for (const k of Object.keys(v as object)) if (!['roles', 'promoters', 'accounts'].includes(k)) fail('모르는 최상위 키');
  const o = v as Record<string, unknown>;
  return { roles: windowsMap(o.roles, 'roles'), promoters: windowsMap(o.promoters, 'promoters'), accounts: windowsMap(o.accounts, 'accounts') };
}

/** 행 하나에 쓸 일정(계정 > 파트너 > 역할). 없으면 undefined(판단하지 않는다) */
export function scheduleFor(
  s: WorkSchedule,
  who: { readonly adminAccountId: string; readonly promoterId: string | null; readonly actorRole: string },
): readonly ScheduleWindow[] | undefined {
  return s.accounts.get(who.adminAccountId.toLowerCase()) ?? (who.promoterId ? s.promoters.get(who.promoterId.toLowerCase()) : undefined) ?? s.roles.get(who.actorRole);
}

/** KST 요일(일요일 0)과 하루 안의 분 */
export function kstClock(ms: number): { readonly day: number; readonly minute: number; readonly hour: number } {
  const d = new Date(ms + KST_OFFSET_MS);
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return { day: d.getUTCDay(), minute, hour: d.getUTCHours() };
}

/** 그 시각이 일정의 어느 구간 안인가(시작 포함, 끝 제외) */
export function isWithinSchedule(windows: readonly ScheduleWindow[], ms: number): boolean {
  const { day } = kstClock(ms);
  // 하루 안의 분(초·밀리초까지 소수로): 17:59:59는 1079.98분이라 18:00 끝 앞이다
  const exactMinute = ((((ms + KST_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS;
  return windows.some((w) => {
    if (w.kind === 'absolute') return ms >= w.fromMs && ms < w.toMs;
    if (w.startMin < w.endMin) return w.days.has(day) && exactMinute >= w.startMin && exactMinute < w.endMin;
    // 자정을 넘는 구간: 시작 요일의 시작 시각부터, 다음 날 끝 시각 전까지
    return (w.days.has(day) && exactMinute >= w.startMin) || (w.days.has((day + 6) % 7) && exactMinute < w.endMin);
  });
}

export interface AllowedNetworks {
  /** 허용 목록 안인가. IPv4 매핑 IPv6(::ffff:a.b.c.d)는 IPv4로 견준다. IP가 아니면 false */
  allows(ip: string): boolean;
  readonly size: number;
}

/** `::ffff:a.b.c.d`를 `a.b.c.d`로 */
export function normalizeIp(ip: string): string {
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip.trim());
  return m ? m[1]! : ip.trim();
}

/** 허용 IP 목록(CIDR 쉼표 목록)을 푼다. 비었으면 null, 틀리면 RangeError */
export function parseAllowedNetworks(raw: string | undefined): AllowedNetworks | null {
  const parts = (raw ?? '').split(',').map((p) => p.trim()).filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const list = new BlockList();
  for (const part of parts) {
    const [addrRaw, prefixRaw, extra] = part.split('/');
    const addr = normalizeIp(addrRaw ?? '');
    const family = isIP(addr);
    if (family === 0 || extra !== undefined) throw new RangeError('허용 IP 설정이 올바르지 않다: CIDR 꼴');
    const max = family === 4 ? 32 : 128;
    const prefix = prefixRaw === undefined ? max : Number(prefixRaw);
    if (!/^\d{1,3}$/.test(prefixRaw ?? String(max)) || !Number.isInteger(prefix) || prefix < 0 || prefix > max) throw new RangeError('허용 IP 설정이 올바르지 않다: 접두 길이');
    list.addSubnet(addr, prefix, family === 4 ? 'ipv4' : 'ipv6');
  }
  return {
    size: parts.length,
    allows(ip: string): boolean {
      const addr = normalizeIp(ip);
      const family = isIP(addr);
      if (family === 0) return false;
      return list.check(addr, family === 4 ? 'ipv4' : 'ipv6');
    },
  };
}

function expandIpv6(ip: string): number[] {
  const [head, tail] = ip.split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = tail === undefined ? [] : new Array<string>(8 - h.length - t.length).fill('0');
  return [...h, ...fill, ...t].map((x) => parseInt(x || '0', 16));
}

/** 근거에 남길 가린 대역: IPv4 /24, IPv6 /48. IP가 아니면 'unknown' */
export function maskedNetwork(ip: string): string {
  const addr = normalizeIp(ip);
  const family = isIP(addr);
  if (family === 4) return `${addr.split('.').slice(0, 3).join('.')}.0/24`;
  if (family === 6) {
    const groups = expandIpv6(addr.includes('.') ? addr.replace(/:[^:]*$/, ':0:0') : addr);
    return `${groups.slice(0, 3).map((g) => g.toString(16)).join(':')}::/48`;
  }
  return 'unknown';
}
