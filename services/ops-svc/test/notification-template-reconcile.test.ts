// F-06-11 SCR-073 N-T36 ⑱~㉑: 15분 정합과 notify_template_* 지표(ADR-0391 결정 7·9, notify §4.12.4·§4.12.7).
// 정합은 ACTIVE·SUBMITTED 판의 제공자 상태를 읽어 승인·반려·정지·삭제를 장부에 반영하고, 장부와 다르면 불일치를 센다.
// ACTIVE가 제공자에서 정지·삭제되면 SUSPENDED와 SEV2 경보를 남긴다. 지표 라벨에는 계정·주문·전화번호를 쓰지 않는다.
import { PlatformMetrics, fakeClock, type Registry } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import { NOTIFICATION_TEMPLATE_RECONCILE_INTERVAL_MS, NotificationTemplateReconcileJob } from '../src/jobs/notification-template-reconcile.js';
import { MemoryNotificationTemplateIdempotency } from '../src/modules/notice-templates/adapters/memory-notification-template-idempotency.js';
import { MemoryNotificationTemplateStore } from '../src/modules/notice-templates/adapters/memory-notification-template-store.js';
import { NoopNoticeTemplateAudit } from '../src/modules/notice-templates/adapters/defaults.js';
import { PromNotificationTemplateSignals } from '../src/modules/notice-templates/adapters/prom-notification-template-signals.js';
import { NotificationTemplates } from '../src/modules/notice-templates/application/notification-templates.js';
import {
  contentSha256Of,
  REVIEW_CHECK_IDS,
  type NotificationTemplateDefinition,
} from '../src/modules/notice-templates/domain/notification-template.js';
import {
  NotificationTemplateProviderUnavailableError,
  type NotificationTemplateAlerts,
  type NotificationTemplateCatalog,
  type NotificationTemplateProvider,
  type NotificationTemplateProviderRefresh,
  type NotificationTemplateProviderSubmission,
} from '../src/modules/notice-templates/domain/notification-template-ports.js';

const NOW = Date.parse('2026-12-03T03:00:00.000Z');
const CHECK_ALL = [...REVIEW_CHECK_IDS];
const idem = () => ({ key: randomUUID(), requestHash: randomBytes(32).toString('hex') });
const actor = (role = 'operator') => ({ accountId: randomUUID(), sessionId: randomUUID(), role });

function def(over: Partial<NotificationTemplateDefinition> = {}): NotificationTemplateDefinition {
  return {
    kind: 'BOOKING_CONFIRMED',
    locale: 'ko',
    version: 1,
    body: '[피켓] #{공연명} 예매가 확정되었습니다.',
    fallbackBody: '피켓: #{공연명} 예매 확정.',
    variables: ['공연명'],
    buttons: [],
    channelId: 'KA01PF-TEST',
    categoryCode: '003001',
    messageType: 'BA',
    emphasizeType: 'NONE',
    gitSha: 'test-sha',
    ...over,
  };
}

class MutableCatalog implements NotificationTemplateCatalog {
  current = def();
  get(_kind: string, locale: NotificationTemplateDefinition['locale'], version: number): NotificationTemplateDefinition {
    return { ...this.current, locale, version };
  }
}

class MutableProvider implements NotificationTemplateProvider {
  submitStatus: NotificationTemplateSubmissionStatus = 'APPROVED';
  readonly refreshResults = new Map<string, NotificationTemplateProviderRefresh | Error>();

  async submit(): Promise<NotificationTemplateProviderSubmission> {
    return { provider: 'SOLAPI', providerTemplateId: `SIM-${randomUUID()}`, providerStatus: this.submitStatus };
  }

  async refresh(record: { id: string; providerStatus: string | null }): Promise<NotificationTemplateProviderRefresh> {
    const found = this.refreshResults.get(record.id);
    if (found instanceof Error) throw found;
    if (found) return found;
    // 제출 직후(PENDING)는 그대로, 활성(APPROVED)은 그대로 답한다
    return { providerStatus: record.providerStatus === 'APPROVED' ? 'APPROVED' : 'PENDING', rejectReasonCode: null, comments: null };
  }
}

type NotificationTemplateSubmissionStatus = NotificationTemplateProviderSubmission['providerStatus'];

class RecordingAlerts implements NotificationTemplateAlerts {
  readonly raised: Parameters<NotificationTemplateAlerts['raise']>[0][] = [];
  async raise(input: Parameters<NotificationTemplateAlerts['raise']>[0]): Promise<void> {
    this.raised.push(input);
  }
}

function kitOf(now = NOW) {
  const clock = fakeClock({ now });
  const store = new MemoryNotificationTemplateStore();
  const catalog = new MutableCatalog();
  const provider = new MutableProvider();
  const alerts = new RecordingAlerts();
  const registry = new PlatformMetrics('ops-svc').registry;
  const signals = new PromNotificationTemplateSignals();
  signals.register(registry);
  const app = new NotificationTemplates({
    store,
    catalog,
    provider,
    idempotency: new MemoryNotificationTemplateIdempotency(),
    audit: new NoopNoticeTemplateAudit(),
    clock,
    alerts,
    signals,
  });
  return { clock, store, catalog, provider, alerts, registry, signals, app };
}

async function submittedTemplate(kit: ReturnType<typeof kitOf>, version: number, status: NotificationTemplateSubmissionStatus = 'PENDING', locale: NotificationTemplateDefinition['locale'] = 'ko') {
  kit.provider.submitStatus = status;
  const operator = actor('operator');
  const created = await kit.app.create({ kind: 'BOOKING_CONFIRMED', locale, version }, operator, idem());
  await kit.app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, actor('cs_lead'), idem());
  const submitted = await kit.app.submit(created.templateId, operator, idem());
  return { id: created.templateId, status: submitted.status };
}

async function activeTemplate(kit: ReturnType<typeof kitOf>, version: number, locale: NotificationTemplateDefinition['locale'] = 'ko') {
  kit.provider.submitStatus = 'APPROVED';
  const operator = actor('operator');
  const created = await kit.app.create({ kind: 'BOOKING_CONFIRMED', locale, version }, operator, idem());
  await kit.app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, actor('cs_lead'), idem());
  await kit.app.submit(created.templateId, operator, idem());
  const activated = await kit.app.activate(created.templateId, '시험 활성', actor('commander'), idem());
  expect(activated.status).toBe('ACTIVE');
  return created.templateId;
}

/** 지표 값 읽기. 없는 표본은 0이다(카운터·게이지 모두) */
async function metric(registry: Registry, name: string, labels: Record<string, string> = {}): Promise<number> {
  const metrics = await registry.getMetricsAsJSON();
  const found = metrics.find((m) => m.name === name);
  const row = found?.values.find((v) => Object.entries(labels).every(([key, value]) => (v.labels as Record<string, string>)[key] === value));
  return row?.value ?? 0;
}

describe('F-06-11 N-T36 알림 템플릿 15분 정합·지표', () => {
  test('N-T36 ⑱ 정합은 SUBMITTED의 제공자 승인·반려를 장부에 반영하고 불일치·반려 지표를 센다', async () => {
    const kit = kitOf();
    const activeId = await activeTemplate(kit, 1);
    const approveId = (await submittedTemplate(kit, 2)).id;
    const rejectId = (await submittedTemplate(kit, 3)).id;
    kit.provider.refreshResults.set(activeId, { providerStatus: 'APPROVED', rejectReasonCode: null, comments: null });
    kit.provider.refreshResults.set(approveId, { providerStatus: 'APPROVED', rejectReasonCode: null, comments: null });
    kit.provider.refreshResults.set(rejectId, { providerStatus: 'REJECTED', rejectReasonCode: null, comments: '광고성 문구가 있습니다' });

    const result = await kit.app.reconcile();
    expect(result).toEqual({ checked: 3, changed: 2, mismatched: 2, suspended: 0, rejected: 1, failed: 0 });
    expect((await kit.store.findById(approveId))?.status).toBe('APPROVED');
    const rejected = await kit.store.findById(rejectId);
    expect(rejected).toMatchObject({ status: 'REJECTED', providerStatus: 'REJECTED', rejectReasonCode: 'AD_UNDECLARED' });
    expect((await kit.app.detail(rejectId)).events.map((e) => e.event)).toEqual([
      'REGISTERED',
      'REVIEW_REQUESTED',
      'REVIEW_APPROVED',
      'SUBMITTED',
      'PROVIDER_REJECTED',
    ]);
    expect(await metric(kit.registry, 'notify_template_reconcile_mismatch_total')).toBe(2);
    expect(await metric(kit.registry, 'notify_template_rejected_total', { reason: 'AD_UNDECLARED' })).toBe(1);
  });

  test('N-T36 ⑲ ACTIVE가 제공자에서 삭제·정지되면 SUSPENDED와 SEV2 경보를 남기고, 닿지 못한 판은 그대로 둔다', async () => {
    const kit = kitOf();
    const deletedId = await activeTemplate(kit, 1, 'ko');
    const unreachableId = await activeTemplate(kit, 1, 'en');
    kit.provider.refreshResults.set(deletedId, { providerStatus: 'DELETED', rejectReasonCode: null, comments: null });
    kit.provider.refreshResults.set(unreachableId, new NotificationTemplateProviderUnavailableError());

    const result = await kit.app.reconcile();
    expect(result).toEqual({ checked: 2, changed: 1, mismatched: 1, suspended: 1, rejected: 0, failed: 1 });
    expect((await kit.store.findById(deletedId))?.status).toBe('SUSPENDED');
    expect((await kit.store.findById(unreachableId))?.status).toBe('ACTIVE');
    expect(kit.alerts.raised).toEqual([
      {
        eventKey: `notify-template:${deletedId}`,
        kind: 'NOTIFICATION_TEMPLATE_SUSPENDED',
        severity: 'SEV2',
        source: 'ops-svc',
        reason: '알림톡 템플릿 판이 제공자에서 정지·삭제되었습니다',
        detail: { templateId: deletedId, kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1, providerStatus: 'DELETED' },
        atMs: NOW,
      },
    ]);
    expect(await metric(kit.registry, 'notify_template_reconcile_mismatch_total')).toBe(1);
  });

  test('N-T36 ⑳ 정합 한 바퀴가 상태·심사 나이·제출·해시 불일치 지표를 낸다', async () => {
    const start = NOW - 30 * 3_600_000;
    const kit = kitOf(start);
    const submitted = await submittedTemplate(kit, 2);
    kit.clock.advance(28 * 3_600_000);
    const operator = actor('operator');
    const draft = await kit.app.create({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, operator, idem());
    kit.clock.advance(2 * 3_600_000);

    await kit.app.reconcile();
    expect(await metric(kit.registry, 'notify_template_status_total', { kind: 'BOOKING_CONFIRMED', locale: 'ko', status: 'DRAFT' })).toBe(1);
    expect(await metric(kit.registry, 'notify_template_status_total', { kind: 'BOOKING_CONFIRMED', locale: 'ko', status: 'SUBMITTED' })).toBe(1);
    expect(await metric(kit.registry, 'notify_template_review_age_hours', { stage: 'internal' })).toBe(2);
    expect(await metric(kit.registry, 'notify_template_review_age_hours', { stage: 'provider' })).toBe(30);
    expect(await metric(kit.registry, 'notify_template_submit_total', { result: 'submitted' })).toBe(1);
    expect(submitted.status).toBe('SUBMITTED');

    // 검토 뒤 코드 문안이 바뀌면 해시 불일치로 막고 그 수를 센다
    kit.catalog.current = def({ body: '[피켓] 문안이 바뀌었습니다.' });
    await expect(
      kit.app.review(draft.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, actor('cs_lead'), idem()),
    ).rejects.toMatchObject({ status: 409, slug: 'notification-template-hash-mismatch' });
    expect(await metric(kit.registry, 'notify_template_hash_mismatch_total')).toBe(1);
    expect(contentSha256Of(def())).not.toBe(contentSha256Of(kit.catalog.current));
  });

  test('N-T36 ㉑ 정합 작업은 15분 간격이고 두 번 start해도 한 번만 돌며 stop 뒤에는 돌지 않는다', async () => {
    expect(NOTIFICATION_TEMPLATE_RECONCILE_INTERVAL_MS).toBe(15 * 60 * 1_000);
    vi.useFakeTimers();
    try {
      let calls = 0;
      const job = new NotificationTemplateReconcileJob(
        {
          async reconcile() {
            calls += 1;
            return { checked: 0, changed: 0, mismatched: 0, suspended: 0, rejected: 0, failed: 0 };
          },
        },
        { warn: () => undefined },
        1_000,
      );
      job.start();
      job.start();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(calls).toBe(3);
      job.stop();
      job.stop();
      await vi.advanceTimersByTimeAsync(3_000);
      expect(calls).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
