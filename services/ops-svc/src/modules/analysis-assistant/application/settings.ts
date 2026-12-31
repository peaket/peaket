// 분석 도우미를 켜고 끄고, 시범 대상과 확인 담당자를 정한다(ADR-0714). 여는 조건은 서버가 본다. 끄는 것은 언제나 된다.
import type { Evaluation, SqlMode } from '../domain/pilot.js';
import type { AssistantSettings, SettingsStore } from '../domain/ports.js';
import type { MonthSpend, SpendLimits } from '../domain/spend.js';
import type { Actor, AssistantAccess, Openness } from './access.js';
import { settingsChanged, settingsNotReady } from './problems.js';
import { SETTINGS_RECORD_ID } from './reviews.js';

export interface SettingsChange {
  readonly version: number;
  readonly isOpen?: boolean;
  readonly sqlMode?: SqlMode;
  readonly pilotMembers?: readonly string[];
  readonly reviewers?: readonly string[];
  readonly evaluation?: Evaluation;
}

export interface SettingsView {
  readonly settings: AssistantSettings;
  readonly openness: Openness;
  readonly spent: MonthSpend;
  readonly limits: SpendLimits;
}

const unique = (ids: readonly string[]): readonly string[] => [...new Set(ids.map((id) => id.toLowerCase()))];

export class Settings {
  constructor(private readonly d: { settings: SettingsStore; access: AssistantAccess; limits: SpendLimits; now: () => number }) {}

  async isReviewer(actor: Actor): Promise<boolean> {
    return this.d.access.isReviewer(await this.d.settings.get(), actor);
  }

  async view(): Promise<SettingsView> {
    const settings = await this.d.settings.get();
    const [openness, spent] = await Promise.all([this.d.access.openness(settings), this.d.access.monthSpend()]);
    return { settings, openness, spent, limits: this.d.limits };
  }

  async change(actor: Actor, change: SettingsChange): Promise<SettingsView> {
    const before = await this.d.settings.get();
    if (before.version !== change.version) throw settingsChanged();
    const nowMs = this.d.now();
    const next: AssistantSettings = {
      version: before.version,
      enabled: change.isOpen ?? before.enabled,
      sqlMode: change.sqlMode ?? before.sqlMode,
      stoppedReason: change.sqlMode === undefined ? before.stoppedReason : null,
      pilotMembers: change.pilotMembers ? unique(change.pilotMembers) : before.pilotMembers,
      reviewers: change.reviewers ? unique(change.reviewers) : before.reviewers,
      evaluation: change.evaluation ?? before.evaluation,
      changedAtMs: nowMs,
    };
    await this.#assertReady(next, change);
    const { evaluation, ...switches } = change;
    const saved = await this.d.settings.save(next, { recordType: 'ANALYSIS_SETTINGS_CHANGED', recordId: SETTINGS_RECORD_ID, payload: { actorId: actor.accountId, role: actor.role, change: { ...switches, ...(evaluation ? { evaluation } : {}) } }, nowMs });
    if (!saved) throw settingsChanged();
    return this.view();
  }

  /** 새로 여는 것만 조건을 본다. 켜 둔 채로 다른 칸을 고치는 것은 막지 않는다 */
  async #assertReady(next: AssistantSettings, change: SettingsChange): Promise<void> {
    const openness = await this.d.access.openness(next);
    if (change.isOpen === true && !openness.canOpen) throw settingsNotReady();
    if (change.sqlMode === 'PILOT' && !openness.canPilot) throw settingsNotReady();
    if (change.sqlMode === 'GENERAL' && !openness.canGeneral) throw settingsNotReady();
  }
}
