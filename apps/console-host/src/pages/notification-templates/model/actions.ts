// SCR-073 화면의 요청 흐름(ADR-0391). 정본: openapi /v1/ops/notification-templates* 8경로.
// 멱등 쓰기는 Idempotency-Key를 새로 만들고, 상태 새로 고침은 키가 없다. 생성 클라이언트로만 부른다(임의 fetch 없음).
import { ensureConsoleApi } from '@/shared/api';
import type { OpsNotificationTemplate } from '@peaket/api-client/model';
import {
  CHECKLIST_VERSION,
  createIssue,
  notificationProblem,
  retireIssue,
  reviewIssue,
  type NotificationLocale,
} from './notification-templates';

export type ActionResult<T = unknown> =
  | { kind: 'done'; value?: T }
  | { kind: 'problem'; status: number; type?: string; message: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'busy' }
  | { kind: 'config' };

const failure = <T = unknown,>(e: unknown): ActionResult<T> => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? p.type : undefined;
  return { kind: 'problem', status, ...(type ? { type } : {}), message: notificationProblem({ status, ...(type ? { type } : {}) }) };
};

const uuid = () => crypto.randomUUID();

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

  return {
    create(draft) {
      const issue = createIssue(draft);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once('create', async () => {
        const { createOpsNotificationTemplate } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplate(
          { kind: draft.kind.trim().toUpperCase(), locale: draft.locale, version: Number(draft.version) },
          { headers: { 'Idempotency-Key': uuid() } },
        );
        return { kind: 'done', value: r.data };
      });
    },

    review(id, input) {
      const issue = reviewIssue(input);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`review:${id}`, async () => {
        const { createOpsNotificationTemplateReview } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplateReview(
          id,
          {
            decision: input.decision,
            checklistVersion: CHECKLIST_VERSION,
            checks: input.checks,
            ...(input.note.trim() === '' ? {} : { note: input.note.trim() }),
          },
          { headers: { 'Idempotency-Key': uuid() } },
        );
        return { kind: 'done', value: r.data };
      });
    },

    submit(id) {
      return once(`submit:${id}`, async () => {
        const { createOpsNotificationTemplateSubmission } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplateSubmission(id, { headers: { 'Idempotency-Key': uuid() } });
        return { kind: 'done', value: r.data };
      });
    },

    refresh(id) {
      return once(`refresh:${id}`, async () => {
        const { createOpsNotificationTemplateProviderRefresh } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplateProviderRefresh(id);
        return { kind: 'done', value: r.data };
      });
    },

    activate(id, note) {
      return once(`activate:${id}`, async () => {
        const { createOpsNotificationTemplateActivation } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplateActivation(
          id,
          note && note.trim() !== '' ? { note: note.trim() } : undefined,
          { headers: { 'Idempotency-Key': uuid() } },
        );
        return { kind: 'done', value: r.data };
      });
    },

    retire(id, input) {
      const issue = retireIssue(input);
      if (issue) return Promise.resolve({ kind: 'invalid', message: issue });
      return once(`retire:${id}`, async () => {
        const { createOpsNotificationTemplateRetirement } = await import('@peaket/api-client/endpoints/ops');
        const r = await createOpsNotificationTemplateRetirement(
          id,
          { reason: input.reason.trim(), emergency: input.emergency },
          { headers: { 'Idempotency-Key': uuid() } },
        );
        return { kind: 'done', value: r.data };
      });
    },
  };
}
