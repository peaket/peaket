// 알림 템플릿 순수 규칙 시험(SCR-073, ADR-0391). HTTP로 닿기 어려운 2인 규칙·해시 불일치·제공자 장애·반려 사유 옮기기를 본다.
import { fakeClock } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { NotificationTemplates } from '../src/modules/notice-templates/application/notification-templates.js';
import { MemoryNotificationTemplateIdempotency } from '../src/modules/notice-templates/adapters/memory-notification-template-idempotency.js';
import { MemoryNotificationTemplateProvider } from '../src/modules/notice-templates/adapters/memory-notification-template-provider.js';
import { MemoryNotificationTemplateStore } from '../src/modules/notice-templates/adapters/memory-notification-template-store.js';
import { CodeNotificationTemplateCatalog } from '../src/modules/notice-templates/adapters/notification-template-catalog.js';
import { NoopNoticeTemplateAudit } from '../src/modules/notice-templates/adapters/defaults.js';
import {
  contentSha256Of,
  rejectReasonFromComments,
  REVIEW_CHECK_IDS,
  type NotificationTemplateDefinition,
} from '../src/modules/notice-templates/domain/notification-template.js';
import {
  NotificationTemplateProviderUnavailableError,
  type NotificationTemplateCatalog,
  type NotificationTemplateProvider,
  type NotificationTemplateProviderRefresh,
  type NotificationTemplateProviderSubmission,
} from '../src/modules/notice-templates/domain/notification-template-ports.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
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
  get(): NotificationTemplateDefinition {
    return this.current;
  }
}

class StaticProvider implements NotificationTemplateProvider {
  constructor(
    private readonly submitResult: NotificationTemplateProviderSubmission = { provider: 'SOLAPI', providerTemplateId: 'SIM-1', providerStatus: 'PENDING' },
    private readonly refreshResult: NotificationTemplateProviderRefresh = { providerStatus: 'APPROVED', rejectReasonCode: null, comments: null },
  ) {}
  async submit(): Promise<NotificationTemplateProviderSubmission> {
    return this.submitResult;
  }
  async refresh(): Promise<NotificationTemplateProviderRefresh> {
    return this.refreshResult;
  }
}

class UnavailableProvider extends StaticProvider {
  override async submit(): Promise<NotificationTemplateProviderSubmission> {
    throw new NotificationTemplateProviderUnavailableError();
  }
}

function appOf(o: { catalog?: NotificationTemplateCatalog; provider?: NotificationTemplateProvider; store?: MemoryNotificationTemplateStore } = {}) {
  const store = o.store ?? new MemoryNotificationTemplateStore();
  const catalog = o.catalog ?? new MutableCatalog();
  const provider = o.provider ?? new StaticProvider();
  return {
    store,
    catalog,
    provider,
    app: new NotificationTemplates({
      store,
      catalog,
      provider,
      idempotency: new MemoryNotificationTemplateIdempotency(),
      audit: new NoopNoticeTemplateAudit(),
      clock: fakeClock({ now: NOW }),
    }),
  };
}

async function ready(o: { catalog?: NotificationTemplateCatalog; provider?: NotificationTemplateProvider; store?: MemoryNotificationTemplateStore } = {}) {
  const kit = appOf(o);
  const owner = actor();
  const created = await kit.app.create({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, owner, idem());
  const reviewer = actor('cs_lead');
  await kit.app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, reviewer, idem());
  return { ...kit, owner, reviewer, id: created.templateId };
}

describe('알림 템플릿 규칙', () => {
  test('N-T35 ⑤ 등록자와 같은 사람은 검토할 수 없다(2인 규칙)', async () => {
    const kit = appOf();
    const owner = actor('cs_lead');
    const created = await kit.app.create({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, owner, idem());
    await expect(kit.app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, owner, idem())).rejects.toMatchObject({
      status: 403,
      slug: 'notification-template-review-self-forbidden',
    });
  });

  test('N-T35 ⑥ 검토 뒤 코드 해시가 달라지면 검토·제출·활성이 409 hash-mismatch다', async () => {
    const catalog = new MutableCatalog();
    const kit = appOf({ catalog });
    const owner = actor();
    const created = await kit.app.create({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, owner, idem());
    catalog.current = def({ body: '[피켓] 문안이 바뀌었습니다.' });
    await expect(kit.app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, actor('cs_lead'), idem())).rejects.toMatchObject({
      status: 409,
      slug: 'notification-template-hash-mismatch',
    });
    expect(contentSha256Of(def())).not.toBe(contentSha256Of(catalog.current));

    catalog.current = def();
    await kit.app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: CHECK_ALL }, actor('cs_lead'), idem());
    catalog.current = def({ fallbackBody: '문자 대체가 바뀌었습니다.' });
    await expect(kit.app.submit(created.templateId, owner, idem())).rejects.toMatchObject({ status: 409, slug: 'notification-template-hash-mismatch' });
  });

  test('N-T36 ⑤ 제공자에 닿지 못하면 503 notify-sender-unavailable이고 장부는 READY 그대로다', async () => {
    const kit = await ready({ provider: new UnavailableProvider() });
    await expect(kit.app.submit(kit.id, kit.owner, idem())).rejects.toMatchObject({ status: 503, slug: 'notify-sender-unavailable' });
    const stored = await kit.store.findById(kit.id);
    expect(stored?.status).toBe('READY');
    expect(stored?.provider).toBeNull();
  });

  test('N-T36 ⑥ 제공자가 반려하면 REJECTED와 옮긴 사유 코드·사건을 남기고 ACTIVE 판은 건드리지 않는다', async () => {
    const provider = new StaticProvider({ provider: 'SOLAPI', providerTemplateId: 'SIM-1', providerStatus: 'PENDING' }, { providerStatus: 'REJECTED', rejectReasonCode: null, comments: '광고성 문구가 있습니다' });
    const kit = await ready({ provider });
    await kit.app.submit(kit.id, kit.owner, idem());
    const rejected = await kit.app.refresh(kit.id, kit.owner);
    expect(rejected).toMatchObject({ status: 'REJECTED', providerStatus: 'REJECTED', rejectReasonCode: 'AD_UNDECLARED' });
    const detail = await kit.app.detail(kit.id);
    expect(detail.events.map((e) => e.event)).toEqual(['REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'SUBMITTED', 'PROVIDER_REJECTED']);
    expect(detail.events.at(-1)?.reasonCode).toBe('AD_UNDECLARED');
  });

  test('N-T35 ⑦ 제출자와 같은 commander는 활성할 수 없고 다른 commander는 활성할 수 있다', async () => {
    const provider = new StaticProvider({ provider: 'SOLAPI', providerTemplateId: 'SIM-1', providerStatus: 'APPROVED' });
    const kit = await ready({ provider });
    const submitter = actor('commander');
    await kit.app.submit(kit.id, submitter, idem());
    await expect(kit.app.activate(kit.id, undefined, submitter, idem())).rejects.toMatchObject({ status: 403, slug: 'notification-template-activation-forbidden' });
    const other = actor('commander');
    const activated = await kit.app.activate(kit.id, '첫 활성', other, idem());
    expect(activated).toMatchObject({ status: 'ACTIVE', active: true, activatedAt: expect.any(String) });
  });

  test('N-T36 ⑦ 제공자 자유 글을 우리 반려 사유 코드로 옮긴다', () => {
    expect(rejectReasonFromComments('광고성 문구')).toBe('AD_UNDECLARED');
    expect(rejectReasonFromComments('변수 형식 오류')).toBe('VARIABLE_INVALID');
    expect(rejectReasonFromComments('link is not allowed')).toBe('LINK_INVALID');
    expect(rejectReasonFromComments('길이 초과')).toBe('LENGTH');
    expect(rejectReasonFromComments('duplicate template')).toBe('DUPLICATE');
    expect(rejectReasonFromComments('잠시 뒤 다시')).toBe('PROVIDER_TEMPORARY');
    expect(rejectReasonFromComments('금지 문구')).toBe('CONTENT_PROHIBITED');
    expect(rejectReasonFromComments('기타')).toBe('OTHER');
    expect(rejectReasonFromComments(null)).toBe('OTHER');
  });
});

describe('SCR-073 코드 판의 버튼 주소', () => {
  test('N-T35 버튼은 PEAKET_PUBLIC_ORIGIN의 마이 티켓·주문 화면을 가리키고 출처가 아니면 시작하지 않는다', () => {
    const catalog = CodeNotificationTemplateCatalog.fromEnv({ PEAKET_PUBLIC_ORIGIN: 'https://www.peaket.site/' });
    const linksOf = (kind: string) => catalog.get(kind, 'ko', 1)!.buttons.map((b) => [b.linkMo, b.linkPc]);
    expect(linksOf('BOOKING_CONFIRMED')).toEqual([['https://www.peaket.site/my/tickets', 'https://www.peaket.site/my/tickets']]);
    expect(linksOf('EVENT_CANCELLATION_CONFIRMED')).toEqual([['https://www.peaket.site/my/orders', 'https://www.peaket.site/my/orders']]);
    for (const bad of ['http://www.peaket.site', 'https://www.peaket.site/path', 'www.peaket.site']) {
      expect(() => CodeNotificationTemplateCatalog.fromEnv({ PEAKET_PUBLIC_ORIGIN: bad }), bad).toThrow(/PEAKET_PUBLIC_ORIGIN/);
    }
    // staging·prod는 없거나 자리 표시 도메인이면 템플릿을 만들지 않는다
    for (const env of [{}, { PEAKET_PUBLIC_ORIGIN: 'https://www.peaket.example' }]) expect(() => CodeNotificationTemplateCatalog.fromEnv({ PEAKET_ENV: 'prod', ...env })).toThrow(/PEAKET_PUBLIC_ORIGIN/);
  });
});
