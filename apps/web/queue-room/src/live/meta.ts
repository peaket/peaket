// 대기실 머리(공연명·회차 일시·공연장)와 매진 화면의 다른 회차는 공연 공개 요약 GET /v1/events/{eventId}(CDN 300초)에서 읽는다(ADR-0207 결정 11).
// 대기열 경로를 막지 않게 따로 받고, 받기 전·실패하면 빈 머리로 둔다.
import type { Ordering, Round } from '../fixtures';

export interface EventMeta {
  id: string;
  title: string;
  /** 집중 셸 머리 둘째 줄(회차 일시 · 공연장, KST) */
  when: string;
  ordering: Ordering;
  autoAssign: boolean;
  rounds: readonly Round[];
  currentRound: string;
  /** 매진 화면의 등급별 안내(없으면 띄우지 않는다) */
  tierStatus: string | null;
  /** 로비 카운트다운 아래 '… 오픈'(KST, 없으면 빈 글) */
  openLabel: string;
  /** 관제가 오픈을 미룬 회차인가(ADR-0706) */
  isOpenDelayed: boolean;
  /** 예정된 추가 오픈과 그 앞에 새 입장을 멈추는 때(ADR-0707) */
  extraOpen?: { holdFromMs: number; opensAtMs: number };
  /** 좌석 등급(공개 요약 priceTiers, 희망 조건의 등급 목록) */
  tiers: readonly { id: string; name: string }[];
  /** 1인 한도(희망 조건 매수 상한) */
  perPersonLimit: number;
}

const KST_MS = 9 * 3600_000;
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 2026-12-24T10:00:00Z → '12/24(목) 19:00'(KST) */
export function kstLabel(iso: string): string | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t + KST_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DAYS[d.getUTCDay()]}) ${hh}:${mm}`;
}

/** 입장을 멈춘 때면 그 추가 오픈 시각. '곧 입장'에서는 대기 상태 파일을 읽지 않아 공개 요약으로 안다 */
export const heldUntilExtraOpen = (m: Pick<EventMeta, 'extraOpen'>, nowMs: number): number | undefined =>
  m.extraOpen && nowMs >= m.extraOpen.holdFromMs && nowMs < m.extraOpen.opensAtMs ? m.extraOpen.opensAtMs : undefined;

export const emptyMeta = (id: string): EventMeta => ({ id, title: '', when: '', ordering: 'HYBRID', autoAssign: false, rounds: [], currentRound: id, tierStatus: null, openLabel: '', isOpenDelayed: false, tiers: [], perPersonLimit: 4 });

/** 공개 요약을 읽는다. 꼴이 틀리면 null(빈 머리) */
export function metaFromSummary(id: string, raw: unknown): EventMeta | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r.title !== 'string' || typeof r.startsAt !== 'string') return null;
  const at = kstLabel(r.startsAt);
  const place = typeof r.placeName === 'string' ? r.placeName : '';
  const rounds: Round[] = Array.isArray(r.rounds)
    ? r.rounds.flatMap((x) => {
        const o = x as Record<string, unknown>;
        if (typeof o.eventId !== 'string' || typeof o.startsAt !== 'string' || o.status === 'CANCELLED') return [];
        const label = kstLabel(o.startsAt);
        return label ? [{ id: o.eventId, label, status: o.status === 'SOLD_OUT' ? 'SOLD_OUT' : 'ON_SALE' } as Round] : [];
      })
    : [];
  return {
    id,
    title: r.title,
    when: [at, place].filter(Boolean).join(' · '),
    ordering: r.queueOrder === 'FIFO' || r.queueOrder === 'PREQUEUE_SHUFFLE' ? r.queueOrder : 'HYBRID',
    autoAssign: r.seatAssignment === 'AUTO',
    rounds,
    currentRound: id,
    tierStatus: null,
    openLabel: typeof r.openAt === 'string' ? (kstLabel(r.openAt) ?? '') : '',
    isOpenDelayed: typeof r.openDelayedFrom === 'string',
    ...(typeof r.extraOpenAt === 'string' && typeof r.extraOpenHoldFrom === 'string' ? { extraOpen: { holdFromMs: Date.parse(r.extraOpenHoldFrom), opensAtMs: Date.parse(r.extraOpenAt) } } : {}),
    tiers: Array.isArray(r.priceTiers)
      ? r.priceTiers.flatMap((t) => {
          const o = t as Record<string, unknown>;
          return typeof o.tierId === 'string' && typeof o.name === 'string' ? [{ id: o.tierId, name: o.name }] : [];
        })
      : [],
    perPersonLimit: typeof r.perPersonLimit === 'number' && Number.isInteger(r.perPersonLimit) && r.perPersonLimit >= 1 ? Math.min(r.perPersonLimit, 10) : 4,
  };
}

/** 공개 요약의 일정(오픈·로비 개방, ADR-0208 결정 2). openAt이 없거나 꼴이 틀리면 null */
export function scheduleFromSummary(raw: unknown): { openAtMs: number; lobbyOpensAtMs: number | null; autoAssign: boolean } | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r.openAt !== 'string') return null;
  const openAtMs = Date.parse(r.openAt);
  if (Number.isNaN(openAtMs)) return null;
  const lobby = typeof r.lobbyOpensAt === 'string' ? Date.parse(r.lobbyOpensAt) : NaN;
  return { openAtMs, lobbyOpensAtMs: Number.isNaN(lobby) ? null : lobby, autoAssign: r.seatAssignment === 'AUTO' };
}
