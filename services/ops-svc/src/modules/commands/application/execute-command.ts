// 승인된 운영 명령의 실제 실행(T8~T11, BAT-465 GAT-300). 실행 전후 감사 체크포인트를 만들고,
// 대상 결과를 성공(카탈로그 명령 ACKED·1회 실행 명령 SUCCEEDED, ADR-0340 결정 1)·FAILED로 남긴다.
// 대상이 없으면 target-not-wired로 실패해 재시도할 수 있게 한다. 감사 기록은 DISPATCHED 사건과 함께 보내기 전에 커밋된다.
// 명령 12(PG_ASSIGN)는 실행기를 부르지 않는다: 실행 직전에 온세일 윈도우·하위 결제사 판정을 다시 보고(걸리면 FAILED, 사유는 그 Problem 이름),
// 통과하면 core-svc 내부 경로로 event.pg_primary·pg_fallback 정본을 고친 뒤(F-07-4), ACKED 상태 쓰기와 같은 트랜잭션에 control.settings 사건(키 '<회차>:PG_ASSIGNMENT:', 값 PgAssignmentValue) 하나를 Outbox로 쓴다(ADR-0349 결정 5).
// core 쓰기가 실패하면 ACKED·설정 사건을 쓰지 않고 FAILED로 남겨 같은 명령 ID의 재시도가 다시 부르게 한다.
// 설정형 명령의 적용 확인 표시는 OPS-300(F-02-5)이다.
// 제어 gRPC 카탈로그 명령 1·2·3·7·11(F-02-1, ADR-0365 결정 4)은 DISPATCHED(판 번호를 같은 트랜잭션에 매김)를 커밋한 뒤 배경 작업(ControlDispatcher)에 넘기고
// DISPATCHED로 돌아온다. 끝 상태(ACKED·FAILED)는 배경 작업이 쓴다. 배경 작업이 없으면 전처럼 실행기를 부른다.
// 명령 6 결제 갈래(F-02-2, ADR-0366)도 배경 작업이 보낸다. 대체 결제사 전환은 처음 DISPATCHED를 쓰기 전에 payment-svc ResolvePgSwitch로 회차마다 갈 곳을 묻고,
// 묻지 못하면 아무것도 쓰지 않고 503 pg-check-unavailable을 던진다(결정 5). 승인 요청은 DecideCommand가 승인을 쓰기 전에 preflight로 먼저 묻는다.
import { randomUUID } from 'node:crypto';
import { ProblemError } from '@peaket/platform';
import type { AuditCheckpointService } from '../../audit/index.js';
import { SYSTEM_ACTOR_REF, type Command, type CommandExecutionActor } from '../domain/command.js';
import { CommandInputRejected, isPgFallbackParams, pgAssignParamsOf, type PgAssignParams } from '../domain/command-params.js';
import { writeSettingChange, writeSucceeded } from '../domain/command-writes.js';
import { isSettingCommand, settingDraftOf, settingLedgerKindOf, settingReceiverOf } from '../domain/setting-commands.js';
import { settingMessageKey } from '../domain/setting-commands.js';
import { controlScopesOf, isDispatchedControl } from '../domain/control-kinds.js';
import type { PgSwitchRoutes } from '../domain/pg-switch.js';
import type { CancelledEventGuard, CommandExecutor, CommandStore, PgAssignmentTarget, SettingChange } from '../domain/ports.js';
import { PgAssignmentGate } from './pg-assignment-gate.js';
import { PgSwitchPlanner } from './pg-switch-plan.js';

/** 실행의 덧붙임(BAT-360). 주지 않으면 명령 12의 원천이 없는 문(실행 직전 확인이 503 사유로 FAILED)이다 */
export interface ExecuteCommandOptions {
  /** 명령 12 온세일 윈도우·하위 결제사 판정(CreateCommand와 같은 객체) */
  readonly pgGate?: PgAssignmentGate;
  /** 명령 12가 회차 결제사 지정 정본을 core event에 쓰는 포트(F-07-4). 없으면 실행을 실패로 닫는다(target-not-wired) */
  readonly pgTarget?: PgAssignmentTarget;
  /** 제어 gRPC 명령의 배경 보내기(F-02-1, ADR-0365 결정 4). 없으면 실행기가 보낸다. 명령 6 전환은 물은 갈 곳을 함께 넘긴다 */
  readonly control?: { dispatch(command: Command, o?: { readonly pgRoutes?: PgSwitchRoutes }): void };
  /** 명령 6 대체 결제사 전환의 갈 곳 묻기(F-02-2, ADR-0366 결정 5). 없으면 원천 없는 문이라 503 pg-check-unavailable이다 */
  readonly pgSwitch?: PgSwitchPlanner;
}

/** 명령 12의 설정 사건 종류(asyncapi SettingChanged.key) */
export const PG_ASSIGNMENT_SETTING = 'PG_ASSIGNMENT';

/** 명령 12 값을 설정 사건으로(범위는 회차, 대상 없음, 값 PgAssignmentValue {primaryPg, fallbackPg?}) */
export function pgAssignmentSettingOf(command: Command, params: PgAssignParams, nowMs: number): SettingChange {
  return {
    kind: PG_ASSIGNMENT_SETTING,
    scope: params.eventId,
    value: { primaryPg: params.primaryPg, ...(params.fallbackPg !== undefined ? { fallbackPg: params.fallbackPg } : {}) },
    commandId: command.commandId,
    // 명령 기록의 가명 참조(요청자). 관리 계정 ID를 싣지 않는다(asyncapi actor, ADR-0149)
    actorRef: command.requesterRef ?? SYSTEM_ACTOR_REF,
    occurredAtMs: nowMs,
  };
}

/** 범위를 읽지 못하는 명령(예: 회차 ID 꼴이 틀림)은 원장에 보낼 수 없으므로 invalid-command로 가른다 */
const scopesReadable = (c: Command): boolean => {
  try {
    return controlScopesOf(c).length > 0;
  } catch {
    return false;
  }
};

export class ExecuteCommand {
  readonly #pgGate: PgAssignmentGate;
  readonly #pgTarget: ExecuteCommandOptions['pgTarget'];
  readonly #control: ExecuteCommandOptions['control'];
  readonly #pgSwitch: PgSwitchPlanner;

  constructor(
    private readonly store: CommandStore,
    private readonly executor?: CommandExecutor,
    private readonly checkpoints?: AuditCheckpointService,
    /** 회차 취소가 확정된 회차의 판매 재개(SALE_RESUME)를 실행하지 않는다(확정 전에 만든 명령 포함, BAT-420 GAT-110 H, ADR-0280 결정 2) */
    readonly guard?: CancelledEventGuard,
    options: ExecuteCommandOptions = {},
  ) {
    this.#pgGate = options.pgGate ?? new PgAssignmentGate();
    this.#pgTarget = options.pgTarget;
    this.#control = options.control;
    this.#pgSwitch = options.pgSwitch ?? new PgSwitchPlanner();
  }

  /**
   * 명령 6 대체 결제사 전환을 제어 gRPC로 보낼 때, 처음 DISPATCHED 전에 회차마다 갈 곳을 묻는다(ADR-0366 결정 5). 그 밖의 명령은 undefined.
   * 승인 요청(DecideCommand)이 승인을 쓰기 전에 부른다(실패하면 승인도 쓰지 않는다).
   * @throws ProblemError 503 pg-check-unavailable
   */
  async preflight(command: Pick<Command, 'type' | 'params'>): Promise<PgSwitchRoutes | undefined> {
    if (!this.#control || !isPgFallbackParams(command.type, command.params)) return undefined;
    return this.#pgSwitch.routes(command);
  }

  /**
   * 명령 12 실행: 실행 직전 확인 → ACKED와 설정 사건을 한 트랜잭션에. 확인에 걸리면 FAILED(사유 command-out-of-range·pg-fallback-same-provider·
   * onsale-window-unavailable·pg-check-unavailable), 저장소가 설정 사건을 쓰지 못하면 FAILED(settings-outbox-not-wired)다
   */
  async #pgAssign(command: Command, nowMs: number): Promise<Command> {
    let params: PgAssignParams;
    try {
      params = pgAssignParamsOf(command.params);
    } catch (e) {
      if (e instanceof CommandInputRejected) return this.store.markDispatchFailed(command.commandId, 'invalid-command', nowMs);
      throw e;
    }
    try {
      await this.#pgGate.checkPgAssign(params, nowMs);
    } catch (e) {
      if (e instanceof ProblemError) return this.store.markDispatchFailed(command.commandId, e.slug, nowMs);
      throw e;
    }
    // core event.pg_primary·pg_fallback 정본을 payment 설정 사건과 함께 고친다(F-07-4). 실패하면 ACKED·설정 사건을 쓰지 않고 FAILED로 남겨
    // 기존 재시도 경로(같은 명령 ID)가 다시 부르게 한다. core 쓰기는 같은 값이라 재시도가 멱등이다
    if (!this.#pgTarget) return this.store.markDispatchFailed(command.commandId, 'target-not-wired', nowMs);
    try {
      await this.#pgTarget.assign({
        eventId: params.eventId,
        primaryPg: params.primaryPg,
        ...(params.fallbackPg !== undefined ? { fallbackPg: params.fallbackPg } : {}),
        commandId: command.commandId,
      });
    } catch (e) {
      return this.store.markDispatchFailed(command.commandId, e instanceof Error ? e.message : 'pg-assignment-target-failed', nowMs);
    }
    const setting = pgAssignmentSettingOf(command, params, nowMs);
    const done = await this.store.mutate(command.commandId, async (w) => {
      if (!w.setting || !w.applyCheck || !w.assignControlVersion) return undefined;
      const version = await w.assignControlVersion({ scopes: [setting.scope], kind: 'SETTING:PG_ASSIGNMENT:', nowMs });
      const acked = await writeSucceeded(w, { result: { setting: PG_ASSIGNMENT_SETTING, scope: setting.scope }, ackedAtMs: nowMs, nowMs });
      const event = { ...setting, occurredAtMs: version };
      const outboxId = await w.setting(event);
      const messageKey = settingMessageKey(event);
      await w.applyCheck({
        commandId: command.commandId,
        stage: 'ACKED',
        version,
        messageKey,
        outboxId,
        service: settingReceiverOf(messageKey) ?? 'payment-svc',
        status: 'CHECKING',
        writtenAtMs: nowMs,
        pods: [],
        targetCount: 0,
        ackedCount: 0,
        alertOpen: false,
        nextCheckAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      return acked;
    });
    return done ?? this.store.markDispatchFailed(command.commandId, 'settings-outbox-not-wired', nowMs);
  }

  /** 실행기(되돌림·연장을 보내는 쪽도 같다). 없으면 보내지 못한 것으로 본다 */
  get target(): CommandExecutor | undefined {
    return this.executor;
  }

  /**
   * 설정형 명령 5·8·9 실행: 실행기 없이 ACKED와 같은 트랜잭션에 설정 사건·적용 확인 행을 쓴다.
   * 저장소가 설정 사건·원장을 쓰지 못하면 트랜잭션을 되돌리고 FAILED(settings-outbox-not-wired 또는 오류 이름)로 남긴다.
   */
  async #setting(command: Command, nowMs: number): Promise<Command> {
    try {
      const done = await this.store.mutate(command.commandId, async (w) => {
        const acked = await writeSucceeded(w, { result: { setting: settingDraftOf(w.current, 'APPLY')?.kind, scope: 'PLATFORM' }, ackedAtMs: nowMs, nowMs });
        if (!w.setting || !w.applyCheck || !w.assignControlVersion) throw new Error('settings-outbox-not-wired');
        const ok = await writeSettingChange(w, { phase: 'APPLY', nowMs });
        if (!ok) throw new Error('settings-outbox-not-wired');
        return acked;
      });
      return done ?? this.store.markDispatchFailed(command.commandId, 'settings-outbox-not-wired', nowMs);
    } catch (err) {
      return this.store.markDispatchFailed(command.commandId, err instanceof Error ? err.message : 'settings-outbox-not-wired', nowMs);
    }
  }

  /** 회차 취소가 확정된 회차의 판매 재개인가 */
  async #resumesCancelledEvent(command: Command): Promise<boolean> {
    const eventId = command.eventId ?? (typeof command.params.eventId === 'string' ? command.params.eventId : undefined);
    return command.type === 'SALE_RESUME' && this.guard !== undefined && eventId !== undefined && (await this.guard.isCancelled(eventId));
  }

  /** DISPATCHED를 커밋한 명령을 종류에 맞는 길로 보내고 그 뒤의 명령을 준다(배경 작업에 넘기면 DISPATCHED 그대로) */
  async #deliver(command: Command, dispatched: Command, actor: CommandExecutionActor, nowMs: number, pgRoutes: PgSwitchRoutes | undefined): Promise<Command> {
    const fail = (reason: string): Promise<Command> => this.store.markDispatchFailed(command.commandId, reason, nowMs);
    const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : 'execution-failed');
    // 실행기를 부르지 않고 FAILED로 남긴다(다시 시도해도 같은 확인을 지난다)
    if (await this.#resumesCancelledEvent(command)) return fail('event-cancelled');
    if (this.#control && isDispatchedControl(command.type, command.params)) {
      // 판이 매겨졌으면 배경 작업이 보낸다(응답은 DISPATCHED). 범위를 읽지 못했거나 원장이 없는 저장소면 보내지 못한 것이다
      if (dispatched.controlVersion === undefined) return fail(scopesReadable(dispatched) ? 'control-ledger-not-wired' : 'invalid-command');
      this.#control.dispatch(dispatched, pgRoutes ? { pgRoutes } : {});
      return dispatched;
    }
    if (command.type === 'PG_ASSIGN') {
      try {
        return await this.#pgAssign(dispatched, nowMs);
      } catch (err) {
        return fail(reasonOf(err));
      }
    }
    if (isSettingCommand(command.type)) return this.#setting(dispatched, nowMs);
    if (!this.executor) return fail('target-not-wired');
    // 결과를 쓰다 난 오류도 FAILED로 남긴다(그래서 쓰기를 try 안에서 기다린다)
    try {
      const result = await this.executor.execute(dispatched, actor);
      if (result.status === 'FAILED') return await fail(result.error);
      return await this.store.markSucceeded(command.commandId, result.detail, nowMs, result.status === 'ACKED' ? result.ackedAtMs : undefined);
    } catch (err) {
      return fail(reasonOf(err));
    }
  }

  /**
   * APPROVED(T8)·FAILED(T11)인 명령을 보낸다. FAILED에서 다시 하면 그 사람이 행위자(ACTOR 대응)다.
   * @param o.pgRoutes 부르는 쪽이 먼저 물은 명령 6 갈 곳(preflight). 없으면 여기서 묻는다
   * @throws ProblemError 409 command-not-executable, 503 pg-check-unavailable(명령 6 전환의 갈 곳을 묻지 못함, 아무것도 쓰지 않았다)
   */
  async run(command: Command, actor: CommandExecutionActor, nowMs: number, o: { readonly pgRoutes?: PgSwitchRoutes } = {}): Promise<Command> {
    if (command.state !== 'APPROVED' && command.state !== 'FAILED') {
      throw new ProblemError({ type: 'command-not-executable', status: 409, title: '실행할 수 있는 명령이 아닙니다' });
    }
    // 명령 6 전환: 체크포인트·DISPATCHED를 쓰기 전에 묻는다(ADR-0366 결정 5)
    const pgRoutes = o.pgRoutes ?? (await this.preflight(command));
    // 실행 체크포인트의 행위자는 그 DISPATCHED 사건의 가명 참조다(처음 실행은 SYSTEM, 다시 한 실행은 그 사람의 ACTOR 참조).
    // 체크포인트는 7년 보존이라 관리 계정 ID를 남기지 않는다(대응 표만 3년 뒤 지운다, ADR-0149 결정 3, BAT-355 리뷰 RV-02)
    const retry = command.state === 'FAILED' ? { accountId: actor.accountId, role: actor.role, ref: randomUUID() } : undefined;
    const actorRef = retry?.ref ?? SYSTEM_ACTOR_REF;
    await this.checkpoints?.create({ reason: `COMMAND_EXECUTION_BEFORE:${command.commandId}`, actorRef, kind: 'EXECUTION' });
    const dispatched = await this.store.markDispatched(command.commandId, nowMs, retry);
    const finished = await this.#deliver(command, dispatched, actor, nowMs, pgRoutes);
    await this.checkpoints?.create({ reason: `COMMAND_EXECUTION_AFTER:${command.commandId}`, actorRef, kind: 'EXECUTION' });
    return finished;
  }
}
