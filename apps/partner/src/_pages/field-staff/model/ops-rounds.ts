// SCR-037 공연 상세의 회차를 현장 화면의 회차로 옮기고, 처음 열 회차를 고른다.
import { kstFull } from '@/shared/lib/kst';
import { isoOf, isRecord, kstTimeOf, numOf, textOf } from './ops-read';

/** 공연 상세(GET /v1/partner/productions/{productionId})의 회차 한 줄에서 화면이 쓰는 값만 */
export interface OpsRound {
  eventId: string;
  /** 입장 정책 바꾸기의 If-Match로 보낼 판 */
  version: number | null;
  openAt: string | null;
  startsAt: string;
  startsAtText: string;
  endsAt: string | null;
  entryOpensAt: string | null;
  entryOpensText: string | null;
  entryClosedAt: string | null;
  reentryAllowed: boolean;
}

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
      startsAtText: kstFull(startsAt),
      endsAt: isoOf(item.endsAt),
      entryOpensAt,
      entryOpensText: kstTimeOf(entryOpensAt),
      entryClosedAt: isoOf(item.entryClosedAt),
      reentryAllowed: item.reentryAllowed === true,
    });
  }
  return rounds.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
