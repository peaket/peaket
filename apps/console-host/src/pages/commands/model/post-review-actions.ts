// 명령 3·11 사후 검토 보고서의 실제 요청 흐름(F-03-7).
// - GET …/post-review는 viewer 이상, POST …/post-review·…/post-review-confirmation은 commander만이다(openapi).
// - 계약에 Idempotency-Key·X-Reauth-Token이 없으므로 붙이지 않는다. 사유·본문은 몸통으로만 보낸다(ASVS 14.2.1).
// - 화면 막힘은 편의이고 권한은 서버가 막는다. 막힌 동작은 요청을 하나도 보내지 않는다.
import { ensureConsoleApi } from '@/shared/api';
import type { ConsoleLayoutKind, ConsoleRole } from './command-form';
import { postReviewProblemMessage } from './problems';
import type { PostReviewConfirmationBody, PostReviewSubmitBody, RawPostReview } from './post-review';

export type PostReviewActionResult =
  | { kind: 'ok'; view: RawPostReview }
  | { kind: 'done'; view: RawPostReview }
  | { kind: 'problem'; status: number; type: string; message: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'invalid' };

type Problemish = { status?: unknown; type?: unknown; detail?: unknown };

function toProblem(e: unknown): Extract<PostReviewActionResult, { kind: 'problem' }> {
  const p = (typeof e === 'object' && e !== null ? e : {}) as Problemish;
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? p.type : status === 0 ? 'network' : `http-${status}`;
  return {
    kind: 'problem',
    status,
    type,
    message: postReviewProblemMessage({ status, type, ...(typeof p.detail === 'string' ? { detail: p.detail } : {}) }),
  };
}

const canRead = (role: ConsoleRole): boolean => role === 'viewer' || role === 'operator' || role === 'commander';

export function createPostReviewActions(o: { role: ConsoleRole; layout: ConsoleLayoutKind }) {
  const blockedWrite = (): Extract<PostReviewActionResult, { kind: 'blocked' }> | null => {
    if (o.layout === 'phone') return { kind: 'blocked', reason: '보고서 작성과 검토는 태블릿이나 데스크톱에서 합니다' };
    if (o.role !== 'commander') return { kind: 'blocked', reason: '사후 검토 보고서 작성과 검토는 commander만 합니다' };
    return null;
  };

  async function call(f: () => Promise<{ data: unknown }>): Promise<PostReviewActionResult> {
    if (!ensureConsoleApi()) return { kind: 'problem', status: 0, type: 'config', message: postReviewProblemMessage({ status: 0, type: 'config' }) };
    try {
      const r = await f();
      return { kind: 'ok', view: r.data as RawPostReview };
    } catch (e) {
      return toProblem(e);
    }
  }

  return {
    /** 보고서·★ 칸 조회. viewer도 읽을 수 있다 */
    async load(commandId: string): Promise<PostReviewActionResult> {
      if (!canRead(o.role)) return { kind: 'blocked', reason: '사후 검토 보고서를 볼 권한이 없습니다' };
      if (commandId === '') return { kind: 'invalid' };
      const { getOpsCommandPostReview } = await import('@peaket/api-client/endpoints/ops');
      return call(() => getOpsCommandPostReview(commandId));
    },

    /** 제출(실행한 commander). 서버가 실행자·계기·기한을 다시 본다 */
    async submit(commandId: string, body: PostReviewSubmitBody): Promise<PostReviewActionResult> {
      const blocked = blockedWrite();
      if (blocked) return blocked;
      if (commandId === '') return { kind: 'invalid' };
      const { createOpsCommandPostReview } = await import('@peaket/api-client/endpoints/ops');
      const r = await call(() => createOpsCommandPostReview(commandId, body as never));
      return r.kind === 'ok' ? { kind: 'done', view: r.view } : r;
    },

    /** 검토(실행자가 아닌 commander). 서버가 자기 검토·중복을 다시 본다 */
    async confirm(commandId: string, body: PostReviewConfirmationBody): Promise<PostReviewActionResult> {
      const blocked = blockedWrite();
      if (blocked) return blocked;
      if (commandId === '') return { kind: 'invalid' };
      const { createOpsCommandPostReviewConfirmation } = await import('@peaket/api-client/endpoints/ops');
      const r = await call(() => createOpsCommandPostReviewConfirmation(commandId, body as never));
      return r.kind === 'ok' ? { kind: 'done', view: r.view } : r;
    },
  };
}

export type PostReviewActions = ReturnType<typeof createPostReviewActions>;
