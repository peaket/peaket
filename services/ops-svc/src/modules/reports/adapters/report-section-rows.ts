// mtr_event_report의 절 칸(튜플 배열)을 도메인 값으로 읽는다. 튜플의 칸 차례는 data/models/metrics/mtr_event_report.sql이 정본이다.
import type { Contention, MetricBreakdown, MinuteFlow, SectionSource, StageLine, TierCurve } from '../domain/report-sections.js';
import { num, optionalNum, strings, text } from './clickhouse-values.js';

const tuples = (v: unknown): unknown[][] => (Array.isArray(v) ? v.filter((x): x is unknown[] => Array.isArray(x)) : []);
/** 값이 있는 칸만 남긴다 */
const known = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;

function stageLineOf([kind, line, , count, sourceOk, secondsSum, secondsN]: unknown[]): StageLine {
  const people = num(secondsN);
  const isCounted = num(sourceOk) === 1;
  return known({ kind: text(kind), line: text(line), count: isCounted ? optionalNum(count) : undefined, isCounted, averageSeconds: people > 0 ? num(secondsSum) / people : undefined }) as StageLine;
}

function minuteOf([minute, entries, admissions, approvals, challenges, hidden]: unknown[]): MinuteFlow {
  const isChallengeHidden = num(hidden) === 1;
  return known({ minute: num(minute), entries: num(entries), admissions: num(admissions), approvals: num(approvals), challenges: isChallengeHidden ? undefined : optionalNum(challenges), isChallengeHidden }) as MinuteFlow;
}

function curveOf([tier, tierName, , seats, soldOut, points, reservedKnown]: unknown[]): TierCurve {
  const soldOutMinute = optionalNum(soldOut);
  // 유보석을 아는지의 칸이 없는 옛 판도 모르는 것이다
  const isSoldOutUnknown = soldOutMinute === undefined ? num(reservedKnown) !== 1 : undefined;
  return known({ tier: text(tier), tierName: text(tierName), seats: num(seats), soldOutMinute, isSoldOutUnknown, points: tuples(points).map(([minute, soldSeats]) => ({ minute: num(minute), soldSeats: num(soldSeats) })) }) as TierCurve;
}

function contentionOf([tier, tierName, , minuteFrom, attempts, conflicts]: unknown[]): Contention {
  // 등급이 빈 글인 줄(등급을 정하지 못한 자동 배정)도 남긴다
  return { tier: text(tier), ...(text(tierName) ? { tierName: text(tierName) } : {}), minuteFrom: num(minuteFrom), attempts: num(attempts), conflicts: num(conflicts) };
}

function breakdownOf([metric, name, value, numerator, denominator, sampleSize]: unknown[]): MetricBreakdown {
  return known({ metric: text(metric), name: text(name), value: optionalNum(value), numerator: optionalNum(numerator), denominator: optionalNum(denominator), sampleSize: optionalNum(sampleSize) }) as MetricBreakdown;
}

export function sectionSourceOf(row: Record<string, unknown>): SectionSource {
  // 부정 예매 집계가 없는 회차는 여섯 칸이 모두 NULL이다
  const [caseCount, appealRequestedAccounts, appealAcceptedAccounts, objectionAcceptedAccounts, actionedAccounts, actionedTickets] = (Array.isArray(row.fraud) ? row.fraud : []).map(optionalNum);
  const [seats, salesWon, funnelRatio, settlementWon] = (Array.isArray(row.diffs) ? row.diffs : []).map(optionalNum);
  return {
    stageFlow: tuples(row.stage_flow).map(stageLineOf),
    minuteFlow: tuples(row.minute_flow).map(minuteOf),
    salesCurve: tuples(row.sales_curve).map(curveOf),
    seatContention: tuples(row.contention).map(contentionOf),
    breakdowns: tuples(row.breakdowns).map(breakdownOf),
    counts: tuples(row.bot).map(([line, count, sourceOk]) => ({ line: text(line), count: num(count), isCounted: num(sourceOk) === 1 })),
    ...(caseCount !== undefined
      ? { fraudActions: { caseCount, appealRequestedAccounts: appealRequestedAccounts ?? 0, appealAcceptedAccounts: appealAcceptedAccounts ?? 0, objectionAcceptedAccounts: objectionAcceptedAccounts ?? 0, actionedAccounts: actionedAccounts ?? 0, actionedTickets: actionedTickets ?? 0 } }
      : {}),
    differences: known({ seats, salesWon, funnelRatio, settlementWon }),
    qualityNotes: strings(row.quality_notes),
  };
}
