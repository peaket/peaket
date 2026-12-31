// 누가 무엇을 할 수 있는지(ADR-0669 '시범 운영 기준', ADR-0714). 켜짐, 여는 조건, 사용료 상한, 시범 대상, 확인 담당자를 한곳에서 정한다.
import { aiVersionOf, canOpenAssistant, canUseMode, mustStop, type ReviewTally, type Versions } from '../domain/pilot.js';
import type { AiClient, AnalyticsReader, AssistantSettings, QuestionStore, ReviewStore, SettingsStore } from '../domain/ports.js';
import { DAILY_LIMIT } from '../domain/question.js';
import { canSpend, canSpendOnSql, type MonthSpend, type SpendLimits } from '../domain/spend.js';
import { PROMPT_VERSION } from './prompts.js';

export interface Actor {
  readonly accountId: string;
  readonly role: string;
}

export type AssistantState = 'READY' | 'NOT_OPENED' | 'LIMIT_REACHED' | 'UNAVAILABLE';

export interface Allowance {
  readonly state: AssistantState;
  readonly canUseSql: boolean;
  /** 지금 낸 SQL 답에 '확인 필요'를 붙일지 */
  readonly isPilot: boolean;
  readonly remainingToday: number;
}

export interface AccessDeps {
  readonly settings: SettingsStore;
  readonly questions: Pick<QuestionStore, 'countSince' | 'spentSince'>;
  readonly reviews: Pick<ReviewStore, 'tally'>;
  readonly reader: Pick<AnalyticsReader, 'isGuarded'>;
  /** 접속 키가 없으면 비어 있다 */
  readonly router?: AiClient;
  readonly sqlWriter?: AiClient;
  readonly limits: SpendLimits;
  /** 흉내 AI로 도는 로컬에서는 정답 질문 결과 없이 연다 */
  readonly isRehearsal: boolean;
  readonly now: () => number;
}

const KST_OFFSET_MS = 9 * 3_600_000;
export const kstDayStart = (nowMs: number): number => Math.floor((nowMs + KST_OFFSET_MS) / 86_400_000) * 86_400_000 - KST_OFFSET_MS;
export function kstMonthStart(nowMs: number): number {
  const kst = new Date(nowMs + KST_OFFSET_MS);
  return Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 1) - KST_OFFSET_MS;
}

/** 이 저장소의 답을 지금 어디까지 믿고 여는지 */
export interface Openness {
  readonly versions: Versions;
  readonly tally: ReviewTally;
  readonly canOpen: boolean;
  readonly canPilot: boolean;
  readonly canGeneral: boolean;
}

export class AssistantAccess {
  constructor(private readonly d: AccessDeps) {}

  get versions(): Versions {
    return { promptVersion: PROMPT_VERSION, routerModel: this.d.router?.model ?? '', sqlModel: this.d.sqlWriter?.model ?? '' };
  }

  async openness(settings: AssistantSettings): Promise<Openness> {
    const { versions } = this;
    const tally = await this.d.reviews.tally(aiVersionOf(versions));
    const { evaluation } = settings;
    if (this.d.isRehearsal) return { versions, tally, canOpen: true, canPilot: true, canGeneral: canUseMode('GENERAL', evaluation, tally, versions) };
    return { versions, tally, canOpen: canOpenAssistant(evaluation, versions), canPilot: canUseMode('PILOT', evaluation, tally, versions), canGeneral: canUseMode('GENERAL', evaluation, tally, versions) };
  }

  monthSpend(): Promise<MonthSpend> {
    return this.d.questions.spentSince(kstMonthStart(this.d.now()));
  }

  isReviewer(settings: AssistantSettings, actor: Actor): boolean {
    return settings.reviewers.includes(actor.accountId);
  }

  async allowance(actor: Actor): Promise<Allowance> {
    const nowMs = this.d.now();
    const closed = (state: AssistantState, remainingToday = 0): Allowance => ({ state, canUseSql: false, isPilot: false, remainingToday });
    const settings = await this.d.settings.get();
    if (!this.d.router || !settings.enabled) return closed('NOT_OPENED');
    const [openness, used, spent, isGuarded] = await Promise.all([this.openness(settings), this.d.questions.countSince(actor.accountId, kstDayStart(nowMs)), this.monthSpend(), this.d.reader.isGuarded()]);
    if (!openness.canOpen) return closed('NOT_OPENED');
    if (!isGuarded) return closed('UNAVAILABLE');
    const remainingToday = Math.max(0, DAILY_LIMIT - used);
    if (remainingToday === 0 || !canSpend(spent, this.d.limits)) return closed('LIMIT_REACHED', remainingToday);
    return { state: 'READY', remainingToday, isPilot: settings.sqlMode !== 'GENERAL', canUseSql: this.#canUseSql(settings, openness, actor) && canSpendOnSql(spent, this.d.limits) };
  }

  #canUseSql(settings: AssistantSettings, { canPilot, canGeneral, tally }: Openness, actor: Actor): boolean {
    if (!this.d.sqlWriter || settings.sqlMode === 'OFF' || mustStop(tally)) return false;
    // 정식의 조건이 흔들려도(지시문을 고침) 닫는 쪽으로 간다
    if (settings.sqlMode === 'GENERAL') return canGeneral;
    return canPilot && (actor.role === 'commander' || settings.pilotMembers.includes(actor.accountId));
  }
}
