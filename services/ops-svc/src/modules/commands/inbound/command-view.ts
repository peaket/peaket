// 운영 명령의 응답 모양(openapi Command·CommandState·CommandDryRun). 목록·상세·SSE(live)가 같은 함수를 쓴다.
// requestedBy·approvals·canApprove는 대응 표(command_actor)로 푼 관리 계정으로 만든다. 대응이 지워졌으면 역할만 보인다(ADR-0149 결정 4).
import type { Principal } from '@peaket/platform';
import { z } from 'zod';
import type { AuditRecordRef } from '../../audit/index.js';
import type { CommandEffect } from '../domain/command-effect.js';
import { COMMAND_STATES, COMMAND_TYPES, REVERT_APPROVER_ROLES, approverRolesOf, type Command } from '../domain/command.js';
import { PAUSE_RELEASE_PROBLEM_KEYS } from '../domain/pause-release.js';
import { runbookCommandLine } from '../domain/runbook-command-line.js';

export const CommandIdParams = z.object({ commandId: z.uuid() }).strict();
export const CommandBody = z
  .object({
    type: z.enum(COMMAND_TYPES),
    reason: z.string().min(1).max(2000),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export const RejectBody = z.object({ reason: z.string().min(1).max(2000) }).strict();
/** 되돌리기·연장의 본문(사유 필수) */
export const ReasonBody = z.object({ reason: z.string().min(1).max(2000) }).strict();
export const OpsActorView = z.object({ adminAccountId: z.string().optional(), displayName: z.string().nullable(), role: z.string() });

const DryRunCountView = z.object({ key: z.string(), value: z.number(), source: z.string(), measuredAt: z.string() });
const DryRunPredictionView = z.object({ key: z.string(), value: z.number(), formula: z.string(), inputs: z.record(z.string(), z.number()), assumptions: z.array(z.string()) });
const DryRunUnavailableView = z.object({ key: z.string(), source: z.string(), reason: z.string() });
const EffectMeasurementView = z.object({ blockedRatio: z.number().nullable(), passRate: z.number().nullable(), objections: z.number().nullable() });
const ProtectedRangeHitView = z.object({ kind: z.enum(['ASN', 'CIDR']), value: z.string(), category: z.string(), label: z.string() });
export const CommandDryRunView = z.object({
  version: z.number(),
  approvalMode: z.enum(['NONE', 'ONE', 'TWO']),
  reauthRequired: z.boolean(),
  counted: z.array(DryRunCountView),
  predicted: z.array(DryRunPredictionView),
  unavailable: z.array(DryRunUnavailableView),
  limits: z.record(z.string(), z.number()),
  protectedRangeHits: z.array(ProtectedRangeHitView).optional(),
  protectedRangesVersion: z.string().optional(),
});

export const CommandView = z.object({
  commandId: z.string(),
  type: z.enum(COMMAND_TYPES),
  state: z.enum(COMMAND_STATES),
  reason: z.string(),
  params: z.record(z.string(), z.unknown()),
  requestedBy: OpsActorView,
  eventId: z.string().nullable().optional(),
  approvalExpiresAt: z.string().nullable().optional(),
  expiresAt: z.string().optional(),
  ackedAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  approvals: z.array(z.string()),
  attempts: z.number(),
  lastError: z.string().nullable().optional(),
  executedAt: z.string().nullable().optional(),
  result: z.record(z.string(), z.unknown()).nullable().optional(),
  dryRun: CommandDryRunView.optional(),
  canApprove: z.boolean(),
  /** 명령 3·11 사후 검토 보고서 작성 기한(ADR-0349 결정 7, openapi CommandState.postReviewDueAt) */
  postReviewDueAt: z.string().nullable().optional(),
  /** 명령 2를 끝날 시각에 열지 못한 까닭(openapi CommandReleaseHold, ADR-0721) */
  releaseHold: z.object({ since: z.string(), problems: z.array(z.object({ key: z.enum(PAUSE_RELEASE_PROBLEM_KEYS), status: z.enum(['BAD', 'UNKNOWN']) })) }).optional(),
  /** 전파 상태(openapi CommandState.delivery, 상세에만, F-02-1 ADR-0365 결정 4) */
  delivery: z
    .object({ kind: z.enum(['ACK', 'APPLY_CHECK']), ackedCount: z.number(), targetCount: z.number(), unackedTargets: z.array(z.string()), applyStatus: z.string().nullable().optional() })
    .nullable()
    .optional(),
  /** ack 시간 초과 FAILED 명령의 런북 CLI 한 줄(C-T7 ③, 상세에만) */
  runbookCommand: z.string().optional(),
  /** 명령 4·5를 건 뒤 10분 동안의 효과(openapi CommandEffect, 상세에만). 지표를 읽지 못하면 null */
  effect: z.object({ appliedAt: z.string(), measuredAt: z.string(), before: EffectMeasurementView, after: EffectMeasurementView, isBlockingPeople: z.boolean() }).nullable().optional(),
  /** 이 명령이 남긴 감사 기록과 저마다 덮는 공개 체크포인트(openapi CommandAuditRecord, 상세 조회에만, ADR-0612) */
  auditRecords: z
    .array(
      z.object({
        seq: z.number(),
        recordType: z.string(),
        createdAt: z.string(),
        checkpoint: z.object({ checkpointId: z.string(), no: z.number(), fromSeq: z.number(), toSeq: z.number(), signed: z.boolean() }).nullable(),
      }),
    )
    .optional(),
});
export const CommandBaseView = CommandView.omit({ params: true, dryRun: true, delivery: true, runbookCommand: true, effect: true, auditRecords: true });
export const CommandPageView = z.object({ items: z.array(CommandBaseView), nextCursor: z.string().nullable() });

/** 부른 계정이 지금 승인·거부할 수 있는가(요청자·이미 결정한 사람 제외, 서버 판정) */
export function canApproveOf(c: Command, me?: Principal): boolean {
  if (!me || me.role === undefined) return false;
  if (c.state === 'PENDING_APPROVAL') return c.requestedBy !== me.accountId && !c.approvals.includes(me.accountId) && approverRolesOf(c.type).includes(me.role);
  if (c.state === 'REVERT_PENDING') return c.revertRequestedBy !== undefined && c.revertRequestedBy !== me.accountId && REVERT_APPROVER_ROLES.includes(me.role);
  return false;
}

// 표시 이름은 identity admin_account 조회가 붙기 전까지 null이다(후속). 목록에는 params·dryRun을 싣지 않는다(openapi).
export const baseViewOf = (c: Command, me?: Principal): z.output<typeof CommandBaseView> => ({
  commandId: c.commandId,
  type: c.type,
  state: c.state,
  reason: c.reason,
  requestedBy: { ...(c.requestedBy !== '' ? { adminAccountId: c.requestedBy } : {}), displayName: null, role: c.requestedRole },
  ...(c.eventId !== undefined ? { eventId: c.eventId } : {}),
  ...(c.approvalExpiresAtMs !== undefined ? { approvalExpiresAt: new Date(c.approvalExpiresAtMs).toISOString() } : {}),
  ...(c.expiresAtMs !== undefined ? { expiresAt: new Date(c.expiresAtMs).toISOString() } : {}),
  ...(c.ackedAtMs !== undefined ? { ackedAt: new Date(c.ackedAtMs).toISOString() } : {}),
  createdAt: new Date(c.createdAtMs).toISOString(),
  updatedAt: new Date(c.updatedAtMs).toISOString(),
  approvals: [...c.approvals],
  attempts: c.attempts,
  ...(c.lastError !== undefined ? { lastError: c.lastError } : {}),
  ...(c.executedAtMs !== undefined ? { executedAt: new Date(c.executedAtMs).toISOString() } : {}),
  ...(c.result !== undefined ? { result: c.result } : {}),
  canApprove: canApproveOf(c, me),
  ...(c.postReviewDueAtMs !== undefined ? { postReviewDueAt: new Date(c.postReviewDueAtMs).toISOString() } : {}),
  ...(c.state === 'ACKED' && c.releaseHold !== undefined ? { releaseHold: { since: new Date(c.releaseHold.sinceMs).toISOString(), problems: c.releaseHold.problems.map((p) => ({ ...p })) } } : {}),
});
export const auditRecordsViewOf = (records: readonly AuditRecordRef[] | undefined): Pick<z.output<typeof CommandView>, 'auditRecords'> =>
  records === undefined ? {} : { auditRecords: records.map(({ createdAtMs, ...r }) => ({ ...r, createdAt: new Date(createdAtMs).toISOString() })) };
export const effectViewOf = (effect: CommandEffect | 'unavailable' | undefined): Pick<z.output<typeof CommandView>, 'effect'> => {
  if (effect === undefined) return {};
  if (effect === 'unavailable') return { effect: null };
  const { appliedAtMs, measuredAtMs, ...values } = effect;
  return { effect: { appliedAt: new Date(appliedAtMs).toISOString(), measuredAt: new Date(measuredAtMs).toISOString(), ...values } };
};
export const viewOf = (c: Command, me?: Principal): z.output<typeof CommandView> => {
  const runbookCommand = runbookCommandLine(c);
  return {
    ...baseViewOf(c, me),
    params: c.params,
    ...(c.dryRun !== undefined ? { dryRun: c.dryRun as z.output<typeof CommandDryRunView> } : {}),
    ...(c.delivery !== undefined ? { delivery: { kind: c.delivery.kind, ackedCount: c.delivery.ackedCount, targetCount: c.delivery.targetCount, unackedTargets: [...c.delivery.unackedTargets], ...(c.delivery.applyStatus !== undefined ? { applyStatus: c.delivery.applyStatus } : {}) } } : {}),
    ...(runbookCommand !== undefined ? { runbookCommand } : {}),
  };
};
