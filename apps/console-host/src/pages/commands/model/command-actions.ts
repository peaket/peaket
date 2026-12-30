// SCR-030 명령 dry-run·보내기·승인·반려·다시 시도·되돌리기의 요청 흐름(F-03-4, OPS-390, C-T4·C-T5·C-T7 ②·C-T46 ③④).
// - 재인증(act OPS_COMMAND, control-tower §3 '위험 명령 재인증의 첫 구현')은 화면이 넘긴 reauth(act)가 대화상자로 받는다. 토큰은 그 요청 하나의
//   X-Reauth-Token에만 싣고 버린다(jti 한 번). 403 reauth-required면 새 토큰으로 한 번만 다시 보낸다(docs/frontend.md §4.1).
// - 접수는 제출(Submission) 하나에 멱등 키 하나. 네트워크 오류의 자동 다시 보내기는 api-client가 같은 키·같은 본문으로 한다.
// - 화면 막힘은 편의다(권한은 서버). 막힌 동작은 재인증·요청을 하나도 보내지 않는다.
// - 주소에는 명령 ID만, 사유·매개변수는 본문, 토큰은 머리(ASVS v5.0.0-14.2.1). 저장소·쿠키에 아무것도 쓰지 않는다(3.3.4).
import type { CommandEffect } from '@peaket/api-client/model';
import { ensureConsoleApi } from '@/shared/api';
import { dryRunView, type DryRunView, type RawDryRun } from '@/entities/command';
import { reauthErrorMessage } from '@/features/admin-reauth/api';
import { canApproveType, canRequestType, commandAvailability, commandBodyOf, isOperatorOrAbove, PHONE_BLOCKED, type CommandBody, type CommandDraft, type ConsoleLayoutKind, type ConsoleRole, type Submission } from './command-form';
import { commandProblemMessage } from './problems';
import type { CardDelivery } from './card-state';
import type { RawCommand } from './commands';

export type ReauthPrompt = (act: 'OPS_COMMAND') => Promise<string | null>;

/** 상세(openapi CommandState)에서 이 파일이 읽는 칸 */
export type CommandDetail = RawCommand & {
  dryRun?: RawDryRun | null;
  delivery?: CardDelivery | null;
  /** 명령 4·5를 건 뒤 10분 동안의 효과. 지표를 읽지 못했으면 null */
  effect?: CommandEffect | null;
  /** 명령 3·11 사후 검토 보고서 기한 */
  postReviewDueAt?: string | null;
  /** ack 시간 초과로 실패한 명령의 비상 런북 CLI 한 줄(C-T7 ③). 프리셋이 없는 명령이면 서버가 싣지 않는다 */
  runbookCommand?: string;
};

export type ActionResult =
  | { kind: 'done'; status: number; command: CommandDetail }
  | { kind: 'problem'; status: number; type: string; message: string }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'invalid' }
  | { kind: 'busy' };

export type DryRunResult = { kind: 'ok'; view: DryRunView } | Extract<ActionResult, { kind: 'problem' | 'blocked' | 'invalid' }>;

const VIEWER_BLOCKED = '열람자는 명령을 보기만 합니다';
const COMMANDER_ONLY = '이 명령은 총괄 책임자만 다시 보내거나 되돌릴 수 있습니다';

/** 되돌리기 요청에 재인증이 드는 명령(ops-svc REVERT_NEEDS_REAUTH). 명령 5는 commander만이지만 재인증은 들지 않는다 */
const REVERT_REAUTH = new Set(['KILL_SWITCH', 'DEGRADED_MODE', 'AUTOMATION_STOP']);
/** 상세에 dry-run 기록이 없을 때 재인증이 드는 것으로 보는 명령 */
const RISKY = new Set(['KILL_SWITCH', 'DEGRADED_MODE', 'AUTOMATION_STOP', 'BOT_LEVEL']);

interface Viewer {
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
}

/** 되돌리지 않는 명령인가: 명령 6 해제 갈래(PAYMENT_ENTRY_RELEASE)는 되돌리기가 409 command-not-revertible이다(openapi Command.params 설명, ADR-0366 결정 8) */
const isNotRevertible = (o: { type: string | undefined; params?: Record<string, unknown> | null | undefined }): boolean =>
  o.type === 'DEGRADED_MODE' && o.params?.mode === 'PAYMENT_ENTRY_RELEASE';

/** 보낸 명령을 다시 보내거나 되돌릴 수 있는가. 서버는 그 유형을 낼 수 있는 역할만 받는다 */
function resendBlockOf({ role, layout }: Viewer, type: string | undefined): string | null {
  if (layout === 'phone') return PHONE_BLOCKED;
  if (!isOperatorOrAbove(role)) return VIEWER_BLOCKED;
  return canRequestType(role, type ?? '') ? null : COMMANDER_ONLY;
}

/** 되돌리기 화면 막힘(상세의 되돌리기 단추도 이 함수로 정한다) */
export function revertAvailability(o: Viewer & { type: string | undefined; params?: Record<string, unknown> | null }): { canRequest: boolean; reason?: string; reauth: boolean } {
  const reauth = REVERT_REAUTH.has(o.type ?? '');
  const reason = isNotRevertible(o) ? '멈춘 결제를 연 명령은 되돌리지 않습니다' : resendBlockOf(o, o.type);
  return reason === null ? { canRequest: true, reauth } : { canRequest: false, reason, reauth };
}

export function retryAvailability(o: Viewer & { type: string | undefined }): { canRequest: boolean; reason?: string } {
  const reason = resendBlockOf(o, o.type);
  return reason === null ? { canRequest: true } : { canRequest: false, reason };
}

/**
 * 승인하지 못하는 까닭. 승인할 수 있으면 null이다. 되고 안 되고는 서버의 canApprove가 정하고, 여기서는 까닭만 가린다.
 * 서버는 역할, 요청자 본인, 이미 결정한 사람 셋만 막으므로 앞의 둘이 아니면 요청자 본인이다
 */
export function approvalBlockOf(detail: CommandDetail, { role, myAccountId }: { role: ConsoleRole; myAccountId: string | null }): string | null {
  if (detail.canApprove === true) return null;
  if (!isOperatorOrAbove(role)) return '열람자는 승인할 수 없습니다';
  const isRevert = detail.state === 'REVERT_PENDING';
  // 되돌리기 요청은 유형과 상관없이 operator 이상이 승인한다
  if (!isRevert && !canApproveType(role, detail.type ?? '')) return '이 명령의 승인은 총괄 책임자만 할 수 있습니다';
  if (!isRevert && myAccountId !== null && detail.approvals?.includes(myAccountId)) return '이미 이 명령을 승인하거나 반려했습니다';
  return isRevert ? '되돌리기를 요청한 본인은 승인할 수 없습니다' : '요청자 본인은 승인할 수 없습니다';
}

/** 다시 시도에 재인증이 드는가: 접수 때 남긴 dry-run의 reauthRequired(없으면 명령 종류로) */
export function retryNeedsReauth(detail: CommandDetail): boolean {
  const recorded = detail.dryRun?.reauthRequired;
  return typeof recorded === 'boolean' ? recorded : RISKY.has(detail.type ?? '');
}

type Problemish = { status?: unknown; type?: unknown; detail?: unknown };

function toProblem(e: unknown): Extract<ActionResult, { kind: 'problem' }> {
  const p = (typeof e === 'object' && e !== null ? e : {}) as Problemish;
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? p.type : status === 0 ? 'network' : `http-${status}`;
  return { kind: 'problem', status, type, message: commandProblemMessage({ status, type, ...(typeof p.detail === 'string' ? { detail: p.detail } : {}) }) };
}

const isReauthRequired = (e: unknown) => (e as Problemish | null)?.status === 403 && (e as Problemish).type === 'reauth-required';

async function ops() {
  if (!ensureConsoleApi()) throw Object.assign(new Error('관제 API 주소가 없다'), { status: 0, type: 'config' });
  return import('@peaket/api-client/endpoints/ops');
}

export function createCommandActions(o: Viewer & { reauth: ReauthPrompt }) {
  const inFlight = new WeakSet<Submission>();

  /** 재인증 토큰을 받는다. 닫으면 null, 재인증 자체가 실패하면 문제 결과 */
  async function token(): Promise<{ token: string } | { cancelled: true } | { problem: Extract<ActionResult, { kind: 'problem' }> }> {
    try {
      const t = await o.reauth('OPS_COMMAND');
      return t ? { token: t } : { cancelled: true };
    } catch (e) {
      const p = toProblem(e);
      return { problem: { ...p, type: 'reauth-failed', message: reauthErrorMessage(e) } };
    }
  }

  /**
   * 요청 하나를 보낸다. reauth면 먼저 토큰을 받아 그 요청의 머리에 싣고, 서버가 403 reauth-required면 새 토큰으로 한 번만 다시 보낸다.
   * send(headers)는 그 시도의 머리로 생성 호출을 부른다(같은 멱등 키는 부르는 쪽이 넣는다).
   */
  async function guarded(reauth: boolean, send: (headers: Record<string, string>) => Promise<{ data: unknown; status: number }>, base: Record<string, string> = {}): Promise<ActionResult> {
    let needToken = reauth;
    for (let attempt = 0; ; attempt += 1) {
      const headers: Record<string, string> = { ...base };
      if (needToken) {
        const t = await token();
        if ('cancelled' in t) return { kind: 'cancelled' };
        if ('problem' in t) return t.problem;
        headers['X-Reauth-Token'] = t.token;
      }
      try {
        const r = await send(headers);
        return { kind: 'done', status: r.status, command: r.data as CommandDetail };
      } catch (e) {
        if (attempt === 0 && isReauthRequired(e)) {
          needToken = true;
          continue;
        }
        return toProblem(e);
      }
    }
  }

  return {
    /** 실행 전 모의(POST /v1/ops/command-dry-runs). 재인증·멱등 키 없이 접수와 같은 본문으로 부른다 */
    async dryRun(draft: CommandDraft): Promise<DryRunResult> {
      const a = commandAvailability({ role: o.role, layout: o.layout, kind: draft.kind });
      if (!a.canRequest) return { kind: 'blocked', reason: a.reason ?? VIEWER_BLOCKED };
      const body = commandBodyOf(draft);
      if (!body) return { kind: 'invalid' };
      try {
        const { createOpsCommandDryRun } = await ops();
        const r = await createOpsCommandDryRun(body as never);
        return { kind: 'ok', view: dryRunView(r.data as RawDryRun) };
      } catch (e) {
        return toProblem(e);
      }
    },

    /** 접수(POST /v1/ops/commands). 같은 Submission이 가는 중이면 곧바로 busy */
    async submit(draft: CommandDraft, submission: Submission, opts: { reauth: boolean }): Promise<ActionResult> {
      const a = commandAvailability({ role: o.role, layout: o.layout, kind: draft.kind });
      if (!a.canRequest) return { kind: 'blocked', reason: a.reason ?? VIEWER_BLOCKED };
      const body: CommandBody | null = commandBodyOf(draft);
      if (!body) return { kind: 'invalid' };
      if (inFlight.has(submission)) return { kind: 'busy' };
      inFlight.add(submission);
      try {
        return await guarded(
          opts.reauth,
          async (headers) => {
            const { createOpsCommand } = await ops();
            return createOpsCommand(body as never, { headers }) as Promise<{ data: unknown; status: number }>;
          },
          { 'Idempotency-Key': submission.idempotencyKey },
        );
      } finally {
        inFlight.delete(submission);
      }
    },

    /** 승인(POST …/approvals). PENDING_APPROVAL·REVERT_PENDING 모두 재인증 뒤 토큰을 싣는다. 휴대폰도 승인한다(control-tower §12) */
    async approve(detail: CommandDetail): Promise<ActionResult> {
      const block = detail.canApprove === false || !isOperatorOrAbove(o.role) ? approvalBlockOf(detail, { role: o.role, myAccountId: null }) : null;
      if (block !== null) return { kind: 'blocked', reason: block };
      const id = detail.commandId;
      if (!id) return { kind: 'invalid' };
      return guarded(true, async (headers) => {
        const { createOpsCommandApproval } = await ops();
        return createOpsCommandApproval(id, { headers }) as Promise<{ data: unknown; status: number }>;
      });
    },

    /** 반려(POST …/rejections). 사유는 본문에만, 재인증 없음 */
    async reject(detail: CommandDetail, reason: string): Promise<ActionResult> {
      if (!isOperatorOrAbove(o.role)) return { kind: 'blocked', reason: VIEWER_BLOCKED };
      const id = detail.commandId;
      const r = reason.trim();
      if (!id || r === '') return { kind: 'invalid' };
      return guarded(false, async (headers) => {
        const { createOpsCommandRejection } = await ops();
        return createOpsCommandRejection(id, { reason: r }, { headers }) as Promise<{ data: unknown; status: number }>;
      });
    },

    /** 다시 시도(POST …/retries). 위험 명령(접수 dry-run reauthRequired)은 재인증 뒤 토큰을 싣는다(C-T7 ②) */
    async retry(detail: CommandDetail): Promise<ActionResult> {
      const a = retryAvailability({ ...o, type: detail.type });
      if (!a.canRequest) return { kind: 'blocked', reason: a.reason ?? VIEWER_BLOCKED };
      const id = detail.commandId;
      if (!id) return { kind: 'invalid' };
      return guarded(retryNeedsReauth(detail), async (headers) => {
        const { createOpsCommandRetry } = await ops();
        return createOpsCommandRetry(id, { headers }) as Promise<{ data: unknown; status: number }>;
      });
    },

    /** 되돌리기(POST …/reversions). 명령 3·6은 commander·재인증(명령 3은 202 REVERT_PENDING), 명령 1은 재인증 없음 */
    async revert(detail: CommandDetail, reason: string): Promise<ActionResult> {
      const a = revertAvailability({ role: o.role, layout: o.layout, type: detail.type, params: detail.params ?? null });
      if (!a.canRequest) return { kind: 'blocked', reason: a.reason ?? VIEWER_BLOCKED };
      const id = detail.commandId;
      const r = reason.trim();
      if (!id || r === '') return { kind: 'invalid' };
      return guarded(a.reauth, async (headers) => {
        const { createOpsCommandReversion } = await ops();
        return createOpsCommandReversion(id, { reason: r }, { headers }) as Promise<{ data: unknown; status: number }>;
      });
    },

    /** 입장 일시정지 10분 연장(POST …/extensions, 명령 2만). 재인증·멱등 키가 없다 */
    async extend(commandId: string, reason: string): Promise<ActionResult> {
      const a = commandAvailability({ role: o.role, layout: o.layout, kind: 'ADMISSION_PAUSE' });
      if (!a.canRequest) return { kind: 'blocked', reason: a.reason ?? VIEWER_BLOCKED };
      const r = reason.trim();
      if (r === '') return { kind: 'invalid' };
      return guarded(false, async (headers) => {
        const { createOpsCommandExtension } = await ops();
        return createOpsCommandExtension(commandId, { reason: r }, { headers }) as Promise<{ data: unknown; status: number }>;
      });
    },
  };
}

export type CommandActions = ReturnType<typeof createCommandActions>;
