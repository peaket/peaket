// 단계 시각표의 조사 저장소 원천(docs/features/forensic-replay.md §4.1, FX-T25, ADR-0702).
// - 읽기 사용자 inv_reader로 고정 문장만 보내고 값은 param_*로만 넘긴다(ASVS v5.0.0-1.2.4).
// - 대기열·좌석 기록에는 계정이 없어 여정으로 잇고, 결제 시도에는 여정도 없어 주문으로 잇는다. 후보 계산(inv-forensics)과 같은 방법이다.
// - 계정이 둘 이상 지난 여정은 누구의 것인지 알 수 없어 뺀다.
import { FraudGraphUnavailableError } from '../domain/fraud-graph.js';
import { JOURNEY_STEPS, type BehaviorSummary, type JourneyEvent, type JourneyStep, type StepTimeSource } from '../domain/step-times.js';

export interface StepTimeRows {
  rows<T = Record<string, unknown>>(sql: string, params?: Readonly<Record<string, string>>): Promise<T[]>;
}

const placeholders = (prefix: string, count: number): string => Array.from({ length: count }, (_, n) => `{${prefix}${n}:String}`).join(', ');
const listParams = (prefix: string, values: readonly string[]): Record<string, string> => Object.fromEntries(values.map((v, n) => [`${prefix}${n}`, v]));

const IN_SNAPSHOT = 'event_id = {eventId:String} AND ingested_at <= fromUnixTimestamp64Milli({frozenMs:Int64})';
const STEP_LIST = JOURNEY_STEPS.map((s) => `'${s}'`).join(', ');

const eventsSql = (accountCount: number): string => `WITH owners AS (
    SELECT journey_id AS owned_journey, any(account_id) AS owner_id
      FROM (
        SELECT journey_id, account_id FROM inv.inv_link WHERE ${IN_SNAPSHOT} AND journey_id != '' AND account_id != ''
        UNION DISTINCT
        SELECT journey_id, account_id FROM inv.inv_step WHERE ${IN_SNAPSHOT} AND journey_id != '' AND account_id != ''
      )
     GROUP BY owned_journey
    HAVING uniqExact(account_id) = 1 AND owner_id IN (${placeholders('a', accountCount)})
  ),
  orders AS (
    SELECT order_id AS known_order, min(journey_id) AS order_journey
      FROM inv.inv_step
     WHERE ${IN_SNAPSHOT} AND order_id != '' AND journey_id != ''
     GROUP BY known_order
  )
SELECT o.owner_id AS account_id, o.owned_journey AS journey_id, s.step AS step, s.at_ms AS at_ms, s.result AS result
  FROM (
    SELECT if(t.journey_id != '', t.journey_id, orders.order_journey) AS step_journey, t.step AS step, toUnixTimestamp64Milli(t.ts) AS at_ms, t.result AS result
      FROM (SELECT journey_id, order_id, step, ts, result FROM inv.inv_step FINAL WHERE ${IN_SNAPSHOT} AND step IN (${STEP_LIST})) AS t
      LEFT JOIN orders ON t.order_id = orders.known_order
  ) AS s
 INNER JOIN owners AS o ON s.step_journey = o.owned_journey
 ORDER BY account_id, journey_id, at_ms`;

const behaviorsSql = (journeyCount: number): string => `SELECT journey_id, screen, toUnixTimestamp64Milli(ts) AS at_ms, window_ms, pointer_moves, pointer_entropy,
       input_interval_mean_ms, input_interval_std_ms, scroll_events
  FROM inv.inv_behavior FINAL
 WHERE ${IN_SNAPSHOT} AND journey_id IN (${placeholders('j', journeyCount)})
 ORDER BY journey_id, ts`;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const isStep = (v: string): v is JourneyStep => (JOURNEY_STEPS as readonly string[]).includes(v);

export class ClickHouseStepTimes implements StepTimeSource {
  constructor(private readonly reader: StepTimeRows) {}

  async events(scope: { eventId: string; accountIds: readonly string[]; frozenAtMs: number }): Promise<readonly JourneyEvent[]> {
    if (scope.accountIds.length === 0) return [];
    const rows = await this.reader.rows<Record<string, unknown>>(eventsSql(scope.accountIds.length), { eventId: scope.eventId, frozenMs: String(scope.frozenAtMs), ...listParams('a', scope.accountIds) });
    return rows.map((r) => {
      const step = text(r.step);
      if (!isStep(step)) throw new FraudGraphUnavailableError();
      return { accountId: text(r.account_id), journeyId: text(r.journey_id), step, atMs: Number(r.at_ms), result: text(r.result) || null };
    });
  }

  async behaviors(scope: { eventId: string; journeyIds: readonly string[]; frozenAtMs: number }): Promise<readonly BehaviorSummary[]> {
    if (scope.journeyIds.length === 0) return [];
    const rows = await this.reader.rows<Record<string, unknown>>(behaviorsSql(scope.journeyIds.length), { eventId: scope.eventId, frozenMs: String(scope.frozenAtMs), ...listParams('j', scope.journeyIds) });
    return rows.map((r) => ({
      journeyId: text(r.journey_id),
      screen: text(r.screen),
      atMs: Number(r.at_ms),
      windowMs: Number(r.window_ms),
      pointerMoves: Number(r.pointer_moves),
      pointerEntropy: r.pointer_entropy === null ? null : Number(r.pointer_entropy),
      inputIntervalMeanMs: Number(r.input_interval_mean_ms),
      inputIntervalStdMs: Number(r.input_interval_std_ms),
      scrollEvents: Number(r.scroll_events),
    }));
  }
}
