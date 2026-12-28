// SCR-064 쓰기 경로: 초대·재초대(POST·Idempotency-Key)·역할 변경(PUT·If-Match)·삭제(POST)·세션 강제 종료(DELETE).
// 정본: docs/api/openapi.yaml createOpsAdminAccount(Idempotency-Key·ReauthToken)·putOpsAdminAccountRole(If-Match·ReauthToken,
// commander 역할 변경은 202 승인 업무)·createOpsAdminAccountInvitation(Idempotency-Key·ReauthToken)·
// createOpsAdminAccountRemoval(ReauthToken만. 이미 지운 계정이면 그대로 200)·deleteOpsAdminAccountSessions(재인증 없음), docs/security/authz-matrix.md §6.1.
// 재인증은 act PERMISSION_CHANGE(패스키까지)이고 토큰은 그 요청의 X-Reauth-Token 머리로만 간다.
// 화면 검사는 편의이고, 서버가 역할·대상 조건·If-Match를 다시 본다.
import { isOutcomeUnknown, writeIntent, type WriteIntent } from '@peaket/api-client/query';
import { ensureConsoleApi } from '@/shared/api';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import {
  accountProblem,
  changeRoleIssue,
  designationBlock,
  etagOf,
  inviteBodyOf,
  inviteIssue,
  mapAccount,
  reasonIssue,
  reinviteOpenIssue,
  removalOpenIssue,
  sessionEndIssue,
  type AccountRow,
  type AccountRole,
  type DesignationKind,
  type InviteDraft,
  type ReinviteReason,
} from './accounts';

export type ActionResult<T = unknown> =
  | { kind: 'done'; value: T }
  | { kind: 'approval'; approvalId: string; value?: unknown }
  | { kind: 'problem'; status: number; type?: string; message: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'cancelled' }
  | { kind: 'busy' };

/** 끝내지 못한 쓰기의 까닭. 끝난 결과(done·approval)는 부르는 쪽이 제 글을 쓴다 */
export function resultMessage(out: ActionResult): string {
  switch (out.kind) {
    case 'problem':
    case 'invalid':
      return out.message;
    case 'blocked':
      return out.reason;
    case 'busy':
      return '같은 작업을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요';
    case 'cancelled':
      return '다시 인증하지 않아 취소했습니다';
    default:
      return '';
  }
}

const problemOf = (e: unknown): { status: number; type?: string } => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  return {
    status: typeof p.status === 'number' ? p.status : 0,
    ...(typeof p.type === 'string' ? { type: p.type } : {}),
  };
};

/** 서버가 처리했는지 모른다. status 0은 답이 없다는 뜻이다(problemOf). 재인증 검증기 장애는 처리하기 전에 멈춘 것이다 */
const isUnheard = (p: { status: number; type?: string }): boolean => p.type !== 'reauth-unavailable' && (p.status === 0 || isOutcomeUnknown(p));

const failure = <T,>(e: unknown): ActionResult<T> => {
  const p = problemOf(e);
  return { kind: 'problem', ...p, message: isUnheard(p) ? OUTCOME_UNKNOWN_TEXT : accountProblem(p) };
};

/** 답으로 온 계정을 화면 값으로. 서버가 처리했는데 모양이 다르면 그 사실을 알린다 */
function accountResult(out: ActionResult<unknown>, unreadable: string): ActionResult<AccountRow> {
  if (out.kind !== 'done') return out;
  const account = mapAccount(out.value);
  return account ? { kind: 'done', value: account } : { kind: 'problem', status: 0, message: unreadable };
}

const isReauthRequired = (e: unknown): boolean => {
  const p = problemOf(e);
  return p.status === 403 && p.type === 'reauth-required';
};

export interface AccountActions {
  /** 초대 링크 보내기(24시간 1회). 응답은 INVITED 계정이다 */
  invite(draft: InviteDraft): Promise<ActionResult<AccountRow>>;
  /** 역할 변경. commander가 되거나 commander에서 바뀌면 202 승인 업무로 넘어간다 */
  changeRole(target: AccountRow, role: AccountRole, reason: string, etag?: string | null): Promise<ActionResult<AccountRow> | { kind: 'approval'; approvalId: string; value?: unknown }>;
  /** 재초대(재인증, 사유 필수). 새 링크를 보내고 옛 링크를 못 쓰게 한다. RESEND가 아니면 인증 수단과 세션도 지운다 */
  reinvite(target: AccountRow, reasonCode: ReinviteReason, reason: string): Promise<ActionResult<AccountRow>>;
  /** 계정 삭제(재인증, 사유 필수). 되돌릴 수 없다 */
  remove(target: AccountRow, reason: string): Promise<ActionResult<AccountRow>>;
  /** 지정 주기(재인증, 근거 필수) */
  grantDesignation(target: AccountRow, kind: DesignationKind, basis: string): Promise<ActionResult<void>>;
  /** 지정 거두기(재인증). 이미 거둔 지정이어도 성공이다 */
  revokeDesignation(target: AccountRow, kind: DesignationKind): Promise<ActionResult<void>>;
  /** 모든 세션 강제 종료(재인증 없음) */
  terminateAll(target: AccountRow): Promise<ActionResult<void>>;
  /** 세션 하나 강제 종료(재인증 없음) */
  terminateSession(target: AccountRow, sessionId: string): Promise<ActionResult<void>>;
}

export function createAccountActions({
  role,
  accountId,
  askReauth,
}: {
  role: string | null | undefined;
  /** 지금 로그인한 관리 계정 ID. 자기 계정 변경을 화면에서 먼저 막는다 */
  accountId: string;
  /** 재인증 대화상자를 띄워 act PERMISSION_CHANGE 토큰을 받는다. 닫으면 null */
  askReauth: (act: 'PERMISSION_CHANGE') => Promise<string | null>;
}): AccountActions {
  const inFlight = new Set<string>();
  /** 답을 듣지 못한 초대·재초대. 같은 내용으로 다시 보내면 이 키를 써 초대가 두 번 가지 않는다 */
  const unheard = new Map<string, WriteIntent<unknown>>();
  const once = async <T>(key: string, run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> => {
    if (inFlight.has(key)) return { kind: 'busy' };
    inFlight.add(key);
    try {
      if (!ensureConsoleApi()) return { kind: 'problem', status: 0, message: '지금은 이 작업을 할 수 없습니다. 관리자에게 알려 주세요' };
      return await run();
    } catch (e) {
      return failure(e);
    } finally {
      inFlight.delete(key);
    }
  };

  const ask = async (): Promise<{ token: string } | { stop: ActionResult }> => {
    try {
      const token = await askReauth('PERMISSION_CHANGE');
      return token ? { token } : { stop: { kind: 'cancelled' } };
    } catch {
      return { stop: { kind: 'problem', status: 0, message: '다시 인증하지 못했습니다. 잠시 뒤 다시 시도해 주세요' } };
    }
  };

  /**
   * 재인증 토큰을 먼저 받고 한 번 보낸다. 403 reauth-required(만료·이미 씀)면 새 토큰으로 한 번만 다시 보낸다.
   * 초대는 같은 멱등 키를 다시 쓰고, 역할 변경은 계약에 멱등 키가 없어 본문·If-Match만 같다.
   */
  const withReauth = async <T>(send: (token: string) => Promise<T>): Promise<ActionResult<T>> => {
    const first = await ask();
    if ('stop' in first) return first.stop as ActionResult<T>;
    try {
      return { kind: 'done', value: await send(first.token) };
    } catch (e) {
      if (!isReauthRequired(e)) return failure(e);
      const second = await ask();
      if ('stop' in second) return second.stop as ActionResult<T>;
      try {
        return { kind: 'done', value: await send(second.token) };
      } catch (e2) {
        return failure(e2);
      }
    }
  };

  /** 재인증과 멱등 키가 있는 쓰기. 답은 바뀐 계정이다 */
  const sendAccount = (key: string, body: unknown, send: (headers: { 'X-Reauth-Token': string; 'Idempotency-Key': string }) => Promise<{ data: unknown }>, unreadable: string): Promise<ActionResult<AccountRow>> =>
    once(key, async () => {
      const intent = writeIntent<unknown>(body, unheard.get(key));
      unheard.set(key, intent);
      const out = await withReauth(async (token) => (await send({ 'X-Reauth-Token': token, 'Idempotency-Key': intent.idempotencyKey })).data);
      if (out.kind !== 'cancelled' && !(out.kind === 'problem' && isUnheard(out))) unheard.delete(key);
      return accountResult(out, unreadable);
    });

  return {
    invite(draft) {
      const issue = inviteIssue(draft, role);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      const body = inviteBodyOf(draft);
      if (!body) return Promise.resolve({ kind: 'invalid', message: '초대 값을 다시 확인해 주세요' });
      return sendAccount(
        'invite',
        body,
        async (headers) => (await import('@peaket/api-client/endpoints/ops')).createOpsAdminAccount(body, { headers }),
        '초대는 보냈지만 응답에서 계정을 읽지 못했습니다. 목록을 새로 고쳐 주세요',
      );
    },

    reinvite(target, reasonCode, reason) {
      const issue = reinviteOpenIssue(role, accountId, target) ?? reasonIssue(reason);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      const body = { reasonCode, reason: reason.trim() };
      return sendAccount(
        `reinvite:${target.adminAccountId}`,
        body,
        async (headers) => (await import('@peaket/api-client/endpoints/ops')).createOpsAdminAccountInvitation(target.adminAccountId, body, { headers }),
        '재초대는 보냈지만 응답에서 계정을 읽지 못했습니다. 목록을 새로 고쳐 주세요',
      );
    },

    remove(target, reason) {
      const issue = removalOpenIssue(role, accountId, target) ?? reasonIssue(reason);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`remove:${target.adminAccountId}`, async () => {
        const out = await withReauth(async (token) => {
          const { createOpsAdminAccountRemoval } = await import('@peaket/api-client/endpoints/ops');
          return (await createOpsAdminAccountRemoval(target.adminAccountId, { reason: reason.trim() }, { headers: { 'X-Reauth-Token': token } })).data;
        });
        return accountResult(out, '계정은 지웠지만 응답에서 계정을 읽지 못했습니다. 목록을 새로 고쳐 주세요');
      });
    },

    changeRole(target, nextRole, reason, etag) {
      const issue = changeRoleIssue({
        actorRole: role,
        actorAccountId: accountId,
        target,
        role: nextRole,
        reason,
      });
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      const match = etag ?? etagOf(target.version);
      if (!match) return Promise.resolve({ kind: 'problem', status: 428, type: 'precondition-required', message: accountProblem({ status: 428 }) });
      return once(`role:${target.adminAccountId}`, async () => {
        // 역할 변경 계약(openapi PUT .../role)은 If-Match·X-Reauth-Token만 받는다. Idempotency-Key 파라미터가 없어
        // 생성 클라이언트가 계약에 없는 머리를 보내지 않는다(guidelines §4·§12). 재인증 재시도는 첫 요청이 쓰이기 전이라 안전하다.
        const out = await withReauth(async (token) => {
          const { putOpsAdminAccountRole } = await import('@peaket/api-client/endpoints/ops');
          return putOpsAdminAccountRole(
            target.adminAccountId,
            { role: nextRole, reason: reason.trim() },
            { headers: { 'If-Match': match, 'X-Reauth-Token': token } },
          );
        });
        if (out.kind !== 'done') return out;
        const response = out.value;
        if (response.status === 202) {
          const approvalId = typeof (response.data as { approvalId?: unknown }).approvalId === 'string' ? (response.data as { approvalId: string }).approvalId : '';
          return { kind: 'approval', approvalId, value: response.data };
        }
        const account = mapAccount(response.data);
        if (!account) return { kind: 'problem', status: 0, message: '역할은 바뀌었지만 응답에서 계정을 읽지 못했습니다. 목록을 새로 고쳐 주세요' };
        return { kind: 'done', value: account };
      });
    },

    grantDesignation(target, kind, basis) {
      const text = basis.trim();
      const issue = role !== 'commander' ? '지정은 commander가 합니다' : (designationBlock(target, accountId, kind) ?? (text.length < 1 || [...text].length > 200 ? '지정 근거를 1~200자로 적어 주세요' : null));
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`designation:${target.adminAccountId}`, () =>
        withReauth(async (token) => {
          const { createOpsAdminAccountDesignation } = await import('@peaket/api-client/endpoints/ops');
          await createOpsAdminAccountDesignation(target.adminAccountId, { kind, basis: text }, { headers: { 'X-Reauth-Token': token } });
        }),
      );
    },

    revokeDesignation(target, kind) {
      if (role !== 'commander') return Promise.resolve({ kind: 'invalid', message: '지정은 commander가 거둡니다' });
      return once(`designation:${target.adminAccountId}`, () =>
        withReauth(async (token) => {
          const { deleteOpsAdminAccountDesignation } = await import('@peaket/api-client/endpoints/ops');
          await deleteOpsAdminAccountDesignation(target.adminAccountId, kind, { headers: { 'X-Reauth-Token': token } });
        }),
      );
    },

    terminateAll(target) {
      const issue = sessionEndIssue(role, target);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`end-all:${target.adminAccountId}`, async () => {
        try {
          const { deleteOpsAdminAccountSessions } = await import('@peaket/api-client/endpoints/ops');
          await deleteOpsAdminAccountSessions(target.adminAccountId);
          return { kind: 'done', value: undefined };
        } catch (e) {
          return failure(e);
        }
      });
    },

    terminateSession(target, sessionId) {
      const issue = sessionEndIssue(role, target);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`end:${target.adminAccountId}:${sessionId}`, async () => {
        try {
          const { deleteOpsAdminAccountSession } = await import('@peaket/api-client/endpoints/ops');
          await deleteOpsAdminAccountSession(target.adminAccountId, sessionId);
          return { kind: 'done', value: undefined };
        } catch (e) {
          return failure(e);
        }
      });
    },
  };
}
