// SCR-073 화면의 요청 흐름(ADR-0391). 정본: openapi /v1/ops/notification-templates* 8경로.
// 멱등 쓰기는 Idempotency-Key를 싣고(답을 듣지 못해 다시 보내면 앞의 키), 상태 새로 고침은 키가 없다. 생성 클라이언트로만 부른다(임의 fetch 없음).
// 화면은 결과 종류(kind)만 보고 단추·알림을 고른다. 같은 작업이 이미 도는 중이면 서버를 부르지 않고 busy를 돌려준다.
import { ensureConsoleApi } from '@/shared/api';
import { createSendOnce } from '@/shared/api/send-once';
import type { OpsNotificationTemplate } from '@peaket/api-client/model';
import {
  CHECKLIST_VERSION,
  createIssue,
  notificationProblem,
  retireIssue,
  reviewIssue,
  type NotificationLocale,
} from './notification-templates';

/**
 * 화면이 받는 결과. done이면 value, problem이면 서버 status·type과 우리 글, invalid면 보내기 전 검사에서 걸린 까닭,
 * busy면 같은 작업이 이미 도는 중, config면 관제 API 주소가 없다.
 */
export type ActionResult<T = unknown> =
  | { kind: 'done'; value?: T }
  | { kind: 'problem'; status: number; type?: string; message: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'busy' }
  | { kind: 'config' };

/** 던져진 오류를 problem 결과로. 서버 title·detail 원문은 화면에 쓰지 않고 status·type으로 우리 글을 고른다(frontend §4.1) */
const failure = <T = unknown,>(e: unknown): ActionResult<T> => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? p.type : undefined;
  return { kind: 'problem', status, ...(type ? { type } : {}), message: notificationProblem({ status, ...(type ? { type } : {}) }) };
};

export interface NotificationTemplateActions {
  create(draft: { kind: string; locale: NotificationLocale; version: string }): Promise<ActionResult<OpsNotificationTemplate>>;
  review(id: string, input: { decision: 'APPROVED' | 'REJECTED'; checks: string[]; note: string }): Promise<ActionResult<OpsNotificationTemplate>>;
  submit(id: string): Promise<ActionResult<OpsNotificationTemplate>>;
  refresh(id: string): Promise<ActionResult<OpsNotificationTemplate>>;
  activate(id: string, note?: string): Promise<ActionResult<OpsNotificationTemplate>>;
  retire(id: string, input: { reason: string; emergency: boolean }): Promise<ActionResult<OpsNotificationTemplate>>;
}

export function createNotificationTemplateActions(): NotificationTemplateActions {
  const inFlight = new Set<string>();
  const sendOnce = createSendOnce();
  /**
   * 같은 키의 작업을 한 번에 하나만 보낸다. 두 번 누른 요청이 서로 다른 Idempotency-Key로 나가
   * 서버가 다른 요청으로 처리하는 일을 막는다. 끝나면(실패 포함) 키를 풀어 다시 시도할 수 있게 한다.
   */
  const once = async <T>(key: string, run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> => {
    if (inFlight.has(key)) return { kind: 'busy' };
    inFlight.add(key);
    try {
      if (!ensureConsoleApi()) return { kind: 'config' };
      return await run();
    } catch (e) {
      return failure<T>(e);
    } finally {
      inFlight.delete(key);
    }
  };

  // 작업 종류와 템플릿 ID를 합친 키로 잠그고, 새로 만들기만 전역 키를 쓴다(다른 템플릿의 검토·활성은 함께 할 수 있다)
  return {
    create(draft) {
      const issue = createIssue(draft);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once('create', async () => {
        const { createOpsNotificationTemplate } = await import('@peaket/api-client/endpoints/ops');
        const r = await sendOnce(['create', draft], (key) =>
          createOpsNotificationTemplate(
            { kind: draft.kind.trim().toUpperCase(), locale: draft.locale, version: Number(draft.version) },
            { headers: { 'Idempotency-Key': key } },
          ),
        );
        return { kind: 'done', value: r.data };
      });
    },

    review(id, input) {
      const issue = reviewIssue(input);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`review:${id}`, async () => {
        const { createOpsNotificationTemplateReview } = await import('@peaket/api-client/endpoints/ops');
        const r = await sendOnce(['review', id, input], (key) =>
          createOpsNotificationTemplateReview(
            id,
            {
              decision: input.decision,
              checklistVersion: CHECKLIST_VERSION,
              checks: input.checks,
              ...(input.note.trim() === '' ? {} : { note: input.note.trim() }),
            },
            { headers: { 'Idempotency-Key': key } },
          ),
        );
        return { kind: 'done', value: r.data };
      });
    },

    submit(id) {
      return once(`submit:${id}`, async () => {
        const { createOpsNotificationTemplateSubmission } = await import('@peaket/api-client/endpoints/ops');
        const r = await sendOnce(['submit', id], (key) =>
          createOpsNotificationTemplateSubmission(id, { headers: { 'Idempotency-Key': key } }),
        );
        return { kind: 'done', value: r.data };
      });
    },

    refresh(id) {
      // 제공자 상태 다시 읽기는 읽기에 가까워 Idempotency-Key를 보내지 않는다(바꾸는 요청만 키를 단다)
      return once(`refresh:${id}`, async () => {
        const { createOpsNotificationTemplateProviderRefresh } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplateProviderRefresh(id);
        return { kind: 'done', value: r.data };
      });
    },

    activate(id, note) {
      return once(`activate:${id}`, async () => {
        const { createOpsNotificationTemplateActivation } = await import('@peaket/api-client/endpoints/ops');
        const r = await sendOnce(['activate', id, note], (key) =>
          createOpsNotificationTemplateActivation(
            id,
            note && note.trim() !== '' ? { note: note.trim() } : undefined,
            { headers: { 'Idempotency-Key': key } },
          ),
        );
        return { kind: 'done', value: r.data };
      });
    },

    retire(id, input) {
      const issue = retireIssue(input);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`retire:${id}`, async () => {
        const { createOpsNotificationTemplateRetirement } = await import('@peaket/api-client/endpoints/ops');
        const r = await sendOnce(['retire', id, input], (key) =>
          createOpsNotificationTemplateRetirement(
            id,
            { reason: input.reason.trim(), emergency: input.emergency },
            { headers: { 'Idempotency-Key': key } },
          ),
        );
        return { kind: 'done', value: r.data };
      });
    },
  };
}
