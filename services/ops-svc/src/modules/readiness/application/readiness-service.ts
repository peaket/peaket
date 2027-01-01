// 회차 단계·T-30분 점검 조회와 Go/No-Go 판정(F-03-3 OPS-380, ADR-0371 결정 1~5).
// 판정은 요청 본문의 판정·항목을 받지 않고 서버가 항목을 다시 계산한 값으로 정한다(ASVS 8.2.3). 판정 창 밖·판매 설정 없음·실패 권고 사유 없음은 거절한다.
import { randomUUID } from 'node:crypto';
import {
  demandForecastItem,
  EXTRA_OPEN_FORECAST_ITEM,
  isJudgementOf,
  itemsForScale,
  judgementWindowOf,
  openingOf,
  previewOf,
  ReadinessSourceUnavailable,
  stageOf,
  type GoNoGoJudgement,
  type JudgementStore,
  type LatestForecasts,
  type Opening,
  type ReadinessItem,
  type ReadinessPreview,
  type ReadinessProbe,
  type SaleSchedule,
  type SaleScheduleSource,
  type Stage,
} from '../domain/readiness.js';

export interface ReadinessView {
  readonly eventId: string;
  readonly stage: Stage;
  readonly schedule?: SaleSchedule;
  /** 점검하고 판정하는 오픈(첫 오픈이나 추가 오픈) */
  readonly opening?: Opening;
  readonly items: readonly ReadinessItem[];
  readonly preview: ReadinessPreview;
  readonly window?: { fromMs: number; untilMs: number };
  readonly lastJudgement?: GoNoGoJudgement;
}

/** 판정 거절(처리기가 Problem으로 바꾼다) */
export class JudgementRejected extends Error {
  constructor(readonly type: 'not-found' | 'judgement-window-closed' | 'recommended-reason-required', message: string) {
    super(message);
    this.name = 'JudgementRejected';
  }
}

/** 권고 실패 사유 하나의 길이 상한(openapi OpsGoNoGoJudgementRequest) */
export const RECOMMENDED_REASON_MAX = 500;

export interface ReadinessServiceDeps {
  readonly schedules: SaleScheduleSource;
  readonly probe: ReadinessProbe;
  readonly judgements: JudgementStore;
  /** 수요 예측 줄. 없는 조립(시험·메모리)은 점검 원천의 답을 그대로 쓴다 */
  readonly forecasts?: LatestForecasts;
  readonly now: () => number;
  /** 판정자 계정 ID → 로그 가명 */
  readonly accountRef: (accountId: string) => string;
}

function checklistOf(checked: readonly ReadinessItem[], schedule: SaleSchedule | undefined): { items: ReadinessItem[]; preview: ReadinessPreview } {
  const items = itemsForScale(checked, schedule?.scale);
  return { items, preview: previewOf(items) };
}

export class ReadinessService {
  constructor(private readonly deps: ReadinessServiceDeps) {}

  /** 위젯 흐름의 점검 항목. 판매 설정을 못 읽으면 규모를 모르는 회차로 본다(항목을 빼 주지 않는다) */
  async checklist(eventId: string, nowMs: number): Promise<{ items: ReadinessItem[]; preview: ReadinessPreview }> {
    const [items, schedule] = await Promise.all([this.deps.probe.check(nowMs), this.deps.schedules.get(eventId).catch(() => undefined)]);
    return checklistOf(await this.#withForecast(items, { eventId, schedule, nowMs }), schedule);
  }

  /** 예측을 읽지 못해도 나머지 점검은 보인다 */
  async #withForecast(items: readonly ReadinessItem[], { eventId, schedule, nowMs }: { eventId: string; schedule: SaleSchedule | undefined; nowMs: number }): Promise<readonly ReadinessItem[]> {
    if (!this.deps.forecasts) return items;
    const isExtraOpen = schedule !== undefined && openingOf(schedule, nowMs).isExtra;
    const item = isExtraOpen ? EXTRA_OPEN_FORECAST_ITEM : await this.deps.forecasts.latest(eventId).then(
      (forecast) => demandForecastItem(forecast, schedule?.scale),
      (): ReadinessItem => ({ key: 'demand-forecast', group: 'recommended', status: 'unknown', reason: 'source-unavailable' }),
    );
    return items.map((i) => (i.key === item.key ? item : i));
  }

  /** 조회: 판매 설정을 못 읽으면 ReadinessSourceUnavailable을 던진다 */
  async view(eventId: string): Promise<ReadinessView> {
    const nowMs = this.deps.now();
    const [schedule, items, lastJudgement] = await Promise.all([this.deps.schedules.get(eventId), this.deps.probe.check(nowMs), this.deps.judgements.last(eventId)]);
    const opening = schedule ? openingOf(schedule, nowMs) : undefined;
    return {
      eventId,
      stage: schedule ? stageOf(schedule, nowMs) : 'none',
      ...(schedule ? { schedule } : {}),
      ...(opening ? { opening, window: judgementWindowOf(opening) } : {}),
      ...checklistOf(await this.#withForecast(items, { eventId, schedule, nowMs }), schedule),
      ...(lastJudgement && (!opening || isJudgementOf(opening, lastJudgement.judgedAtMs)) ? { lastJudgement } : {}),
    };
  }

  /**
   * 판정을 기록한다. 판정 창 안에서만(재판정도 같다), 실패한 권고 항목마다 사유가 있어야 한다.
   * @param recommendedReasons 실패한 권고 항목 키 → 사유(그 밖의 키는 버린다)
   */
  async judge(eventId: string, input: { accountId: string; recommendedReasons: Readonly<Record<string, string>> }): Promise<GoNoGoJudgement> {
    const nowMs = this.deps.now();
    const schedule = await this.deps.schedules.get(eventId);
    if (!schedule) throw new JudgementRejected('not-found', '판매 설정이 없는 회차입니다');
    const w = judgementWindowOf(openingOf(schedule, nowMs));
    if (nowMs < w.fromMs || nowMs > w.untilMs) throw new JudgementRejected('judgement-window-closed', '판정은 오픈이나 추가 오픈의 30분 전부터 20분 전까지 받습니다');
    const { items, preview } = checklistOf(await this.#withForecast(await this.deps.probe.check(nowMs), { eventId, schedule, nowMs }), schedule);
    const reasons: Record<string, string> = {};
    for (const key of preview.failedRecommended) {
      const r = input.recommendedReasons[key]?.trim();
      if (!r) throw new JudgementRejected('recommended-reason-required', `실패한 권고 항목 ${key}의 사유가 없습니다`);
      reasons[key] = r.slice(0, RECOMMENDED_REASON_MAX);
    }
    return this.deps.judgements.record({
      judgementId: randomUUID(),
      eventId,
      verdict: preview.verdict,
      failedRequired: preview.failedRequired,
      failedRecommended: preview.failedRecommended,
      recommendedReasons: reasons,
      items,
      judgedAtMs: nowMs,
      judgedByRef: this.deps.accountRef(input.accountId),
    });
  }
}

export { ReadinessSourceUnavailable };
