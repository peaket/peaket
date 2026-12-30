// 운영 명령 상세(GAT-110 첫 몫). 승인자가 요청자·사유·params를 그대로 본다(openapi GET /v1/ops/commands/{commandId}).
import { ProblemError } from '@peaket/platform';
import type { Command } from '../domain/command.js';
import { applyCheckViewOf } from '../domain/apply-check.js';
import { isSettingCommand } from '../domain/setting-commands.js';
import type { AuditCheckpointService, AuditRecordRef } from '../../audit/index.js';
import type { CommandEffect } from '../domain/command-effect.js';
import type { MeasureCommandEffect } from './watch-command-effects.js';
import type { ApplyCheckStore, CommandStore, ControlDeliveries } from '../domain/ports.js';

export class GetCommand {
  constructor(
    private readonly store: CommandStore,
    /** 파드마다의 ack 기록(F-02-1). 있으면 지금 판의 전파 상태(delivery)를 붙인다 */
    private readonly deliveries?: Pick<ControlDeliveries, 'summary'>,
    /** 설정형 명령의 적용 확인 행(F-02-5). 있으면 delivery가 APPLY_CHECK다 */
    private readonly applyChecks?: Pick<ApplyCheckStore, 'latestOf'>,
    /** 감사 체인 읽기. 없으면 상세에 감사 기록 칸이 없다 */
    private readonly audit?: Pick<AuditCheckpointService, 'recordsOf'>,
    /** 명령 4·5를 건 뒤의 효과. 없으면 상세에 효과 칸이 없다 */
    private readonly effect?: MeasureCommandEffect,
  ) {}

  /** 명령 4·5의 효과(건 뒤 10분 동안). 볼 때가 아니면 undefined, 지표를 읽지 못하면 'unavailable' */
  async effectOf(command: Command, nowMs: number): Promise<CommandEffect | 'unavailable' | undefined> {
    return this.effect?.of(command, nowMs).catch(() => 'unavailable' as const);
  }

  /** 이 명령이 남긴 감사 기록(요청·승인·실행 등, 차례대로). 검증 묶음으로 낼 하나를 화면이 고른다(ADR-0612) */
  async auditRecords(commandId: string): Promise<readonly AuditRecordRef[] | undefined> {
    return this.audit?.recordsOf(commandId);
  }

  async execute(commandId: string): Promise<Command> {
    const command = await this.store.find(commandId);
    if (!command) throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
    if ((isSettingCommand(command.type) || command.type === 'PG_ASSIGN') && this.applyChecks) {
      const row = await this.applyChecks.latestOf(command.commandId);
      if (row) return { ...command, delivery: applyCheckViewOf(row) };
    }
    if (!this.deliveries || command.controlVersion === undefined) return command;
    const delivery = await this.deliveries.summary(command.commandId, command.controlVersion);
    return delivery ? { ...command, delivery } : command;
  }
}
