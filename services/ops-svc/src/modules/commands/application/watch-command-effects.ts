// 명령 4·5를 건 뒤의 효과 재기와 '차단이 사람을 막고 있을 수 있음' 경보(control-tower §3, C-T33, ADR-0678 결정 2).
// 화면의 효과 줄과 경보가 같은 값과 같은 기준을 쓴다. 경보는 명령을 스스로 풀지 않는다. 푸는 것은 운영자가 정한다.
import { randomUUID } from 'node:crypto';
import type { OpsAlertStore } from '../../alerts/index.js';
import type { Command } from '../domain/command.js';
import { applyCheckViewOf } from '../domain/apply-check.js';
import { BLOCK_EFFECT_ALERT, EFFECT_WINDOW_MS, effectRangesOf, isBlockingPeople, type CommandEffect } from '../domain/command-effect.js';
import type { ApplyCheckStore, CommandMetrics, CommandStore } from '../domain/ports.js';

const WATCHED_TYPES = ['BLOCK_ASN_IP', 'BOT_LEVEL'] as const;

export class MeasureCommandEffect {
  constructor(private readonly metrics: CommandMetrics) {}

  /** 견줄 구간이 없으면 undefined. 지표 창고를 읽지 못하면 던진다 */
  async of(command: Command, nowMs: number): Promise<CommandEffect | undefined> {
    const ranges = effectRangesOf(command, nowMs);
    if (!ranges) return undefined;
    const [before, after] = await Promise.all([this.metrics.effect(ranges.before), this.metrics.effect(ranges.after)]);
    return { appliedAtMs: ranges.appliedAtMs, measuredAtMs: nowMs, before, after, isBlockingPeople: isBlockingPeople(before, after) };
  }
}

export interface WatchCommandEffectsDeps {
  readonly store: Pick<CommandStore, 'list' | 'find'>;
  readonly effect: MeasureCommandEffect;
  readonly alerts: OpsAlertStore;
  readonly applyChecks?: Pick<ApplyCheckStore, 'latestOf'>;
}

export class WatchCommandEffects {
  constructor(private readonly deps: WatchCommandEffectsDeps) {}

  /** 방금 건 명령마다 효과를 재어 경보를 열거나 풀고, 끝난 명령의 경보를 푼다 */
  async runOnce(nowMs: number): Promise<void> {
    for (const command of await this.#recentlyApplied(nowMs)) {
      const effect = await this.deps.effect.of(command, nowMs);
      if (effect?.isBlockingPeople) await this.#open(command.commandId, effect, nowMs);
      else if (effect) await this.#resolve(command.commandId, 'recovered', nowMs);
    }
    for (const commandId of await this.deps.alerts.openKeys(BLOCK_EFFECT_ALERT)) {
      const command = await this.deps.store.find(commandId);
      if (command?.state !== 'ACKED') await this.#resolve(commandId, 'command-ended', nowMs);
    }
  }

  async #recentlyApplied(nowMs: number): Promise<Command[]> {
    const pages = await Promise.all(WATCHED_TYPES.map((type) => this.deps.store.list({ type, states: ['ACKED'], updatedAfterMs: nowMs - EFFECT_WINDOW_MS, limit: 100 })));
    const details = await Promise.all(pages.flatMap((p) => p.items).map((c) => this.#detailOf(c.commandId)));
    return details.filter((c) => c !== undefined);
  }

  /** 걸린 시각과 적용 확인 상태는 목록에 없어 명령마다 읽는다 */
  async #detailOf(commandId: string): Promise<Command | undefined> {
    const command = await this.deps.store.find(commandId);
    const row = command?.type === 'BOT_LEVEL' ? await this.deps.applyChecks?.latestOf(commandId) : undefined;
    return command && row ? { ...command, delivery: applyCheckViewOf(row) } : command;
  }

  async #open(commandId: string, { before, after }: CommandEffect, nowMs: number): Promise<void> {
    await this.deps.alerts.open({
      alertId: randomUUID(),
      eventKey: commandId,
      kind: BLOCK_EFFECT_ALERT,
      severity: 'SEV2',
      source: 'ops-svc',
      reason: '차단이 사람을 막고 있을 수 있습니다. 운영 명령에서 효과를 확인하고 풀지 정해 주세요',
      detail: { commandId, before, after },
      nowMs,
    });
  }

  async #resolve(commandId: string, reason: string, nowMs: number): Promise<void> {
    await this.deps.alerts.resolve({ eventKey: commandId, kind: BLOCK_EFFECT_ALERT, reason, nowMs });
  }
}
