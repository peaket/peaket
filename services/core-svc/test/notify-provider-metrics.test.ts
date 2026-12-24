// F-06-9 GAT-252 T1: SES·Solapi 제공자 지표 일곱과 Solapi 거절 분류(N-T32 ⑧·⑨).
// 정본: docs/features/notify.md §4.10.3·§11('내는 곳이 아직 없는 지표'·N-T32 경보 규칙), ADR-0389 결정 4·5,
//   docs/review/plans/F-06-9-t1.md §2.2·§2.3·§3·§6.
// - 지표 이름은 정본 그대로다. 정본에 없는 별칭(notify_ses_quota_ratio·notify_solapi_balance_krw 등)은 만들지 않는다.
// - 새 게이지·카운터는 라벨이 없다. 계정·주문·전화번호·메시지 ID는 어느 라벨에도 넣지 않는다.
// - 확인값(PEAKET_NOTIFY_*)이 없거나 24시간보다 오래되면 시계열을 만들지 않는다(0을 만들지 않는다).
// - Solapi 403은 허용 IP 거절, 설정한 4자리 코드 표에 있는 실패 코드만 템플릿 반려다. 모르는 코드는 어느 쪽도 세지 않는다.
import { createHash, createHmac } from 'node:crypto';
import { PlatformMetrics, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  MemoryFanNotifyStore,
  NotifyUsagePoller,
  PromNotifySignals,
  ProviderEvents,
  SolapiSmsTransport,
  SmsTransportError,
  notifyProviderGaugeValues,
  providerAccountConfigFromEnv,
  solapiTemplateRejectCodesFromEnv,
  type NotifyProviderAccount,
  type NotifyUsageLedger,
  type NotifyUsageSnapshot,
  type NotifyUsageWindow,
} from '../src/modules/notify/index.js';

const NOW = Date.parse('2026-12-06T00:10:00+09:00');
const HOUR = 60 * 60 * 1000;
const SIGNING_KEY = createHash('sha1').update('f069-t1-webhook-secret', 'utf8').digest('hex');

/** 정본 §11의 '내는 곳이 아직 없는 지표' 일곱. 이 이름 밖의 별칭을 만들지 않는다 */
const PROVIDER_METRIC_NAMES = [
  'notify_ses_quota_used_ratio',
  'notify_ses_bounce_ratio',
  'notify_ses_complaint_ratio',
  'notify_solapi_daily_quota_ratio',
  'notify_solapi_balance_messages',
  'notify_solapi_template_rejected_total',
  'notify_solapi_ip_denied_total',
] as const;

/** 정본에 없는 가칭. 코드가 만들면 실패한다 */
const FORBIDDEN_ALIASES = ['notify_ses_quota_ratio', 'notify_solapi_balance_krw', 'notify_solapi_balance_ratio', 'notify_provider_ip_reject_total'];

function snapshot(over: Partial<NotifyUsageSnapshot> = {}): NotifyUsageSnapshot {
  return {
    monthByChannel: {},
    emailUtcDay: 0,
    email24h: 0,
    textKstDay: 0,
    sesBounce24h: 0,
    sesComplaint24h: 0,
    ...over,
  };
}

class FakeLedger implements NotifyUsageLedger {
  readonly calls: NotifyUsageWindow[] = [];
  result: NotifyUsageSnapshot | Error = snapshot();

  async read(window: NotifyUsageWindow): Promise<NotifyUsageSnapshot> {
    this.calls.push(window);
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

const ACCOUNT_ENV = {
  PEAKET_NOTIFY_SES_DAILY_QUOTA: '1000',
  PEAKET_NOTIFY_SOLAPI_DAILY_LIMIT: '500',
  PEAKET_NOTIFY_SOLAPI_BALANCE_MESSAGES: '300',
  PEAKET_NOTIFY_SOLAPI_BALANCE_AT: '2026-12-06T00:00:00+09:00',
} as const;

function harness(o: { account?: NotifyProviderAccount; ledger?: FakeLedger; now?: number; log?: (line: Record<string, unknown>) => void } = {}) {
  const clock = fakeClock({ now: o.now ?? NOW });
  const registry = new PlatformMetrics('core-svc').registry;
  const signals = new PromNotifySignals({ clock: clock.now });
  signals.register(registry);
  const ledger = o.ledger ?? new FakeLedger();
  const logs: Record<string, unknown>[] = [];
  const account = o.account ?? providerAccountConfigFromEnv(ACCOUNT_ENV, NOW);
  const poller = new NotifyUsagePoller({
    ledger,
    account,
    signals,
    clock: clock.now,
    log: o.log ?? ((line) => logs.push(line)),
  });
  return { clock, registry, signals, ledger, account, poller, logs };
}

async function metricValue(registry: PlatformMetrics['registry'], name: string): Promise<number | undefined> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === name);
  return metric?.values[0]?.value as number | undefined;
}

async function metricLabels(registry: PlatformMetrics['registry'], name: string): Promise<Record<string, string>[]> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === name);
  return (metric?.values ?? []).map((v) => v.labels as Record<string, string>);
}

/** Solapi SINGLE-REPORT 서명(SHA1(비밀) hex를 HMAC-SHA256 키로, `<t>.<원문>`) */
function signature(raw: string, nowMs = NOW): string {
  const t = String(Math.floor(nowMs / 1000));
  return `t=${t},v1=${createHmac('sha256', SIGNING_KEY).update(`${t}.`).update(Buffer.from(raw, 'utf8')).digest('hex')}`;
}

const report = (code: string, messageId: string): string =>
  JSON.stringify([{ messageId, statusCode: code, type: 'ATA', dateProcessed: '2026-12-06 00:00:00' }]);

describe('F-06-9 N-T32 제공자 지표', () => {
  test('N-T32 ⑧ SES·Solapi 제공자 지표는 정본 이름·라벨로 원장과 확인값에서 나오고 값이 없으면 시계열을 만들지 않는다', async () => {
    // ── 확인값 파싱: 없는 값은 기본값을 지어내지 않는다 ──
    expect(providerAccountConfigFromEnv({}, NOW)).toEqual({});
    expect(providerAccountConfigFromEnv(ACCOUNT_ENV, NOW)).toEqual({
      sesDailyQuota: 1000,
      solapiDailyLimit: 500,
      solapiBalanceMessages: 300,
      solapiBalanceAt: new Date('2026-12-06T00:00:00+09:00'),
    });
    for (const bad of [
      { PEAKET_NOTIFY_SES_DAILY_QUOTA: '0' },
      { PEAKET_NOTIFY_SES_DAILY_QUOTA: '1.5' },
      { PEAKET_NOTIFY_SES_DAILY_QUOTA: 'many' },
      { PEAKET_NOTIFY_SOLAPI_DAILY_LIMIT: '0' },
      { PEAKET_NOTIFY_SOLAPI_BALANCE_MESSAGES: '-1' },
      { PEAKET_NOTIFY_SOLAPI_BALANCE_MESSAGES: '300' },
      { PEAKET_NOTIFY_SOLAPI_BALANCE_AT: '2026-12-06T00:00:00+09:00' },
      { PEAKET_NOTIFY_SOLAPI_BALANCE_MESSAGES: '300', PEAKET_NOTIFY_SOLAPI_BALANCE_AT: 'not-a-date' },
    ]) {
      expect(() => providerAccountConfigFromEnv(bad, NOW), JSON.stringify(bad)).toThrow();
    }
    // 지금보다 5분 넘게 미래인 확인 시각은 시작 거부, 4분은 받는다
    expect(() =>
      providerAccountConfigFromEnv({ ...ACCOUNT_ENV, PEAKET_NOTIFY_SOLAPI_BALANCE_AT: new Date(NOW + 6 * 60_000).toISOString() }, NOW),
    ).toThrow();
    expect(
      providerAccountConfigFromEnv({ ...ACCOUNT_ENV, PEAKET_NOTIFY_SOLAPI_BALANCE_AT: new Date(NOW + 4 * 60_000).toISOString() }, NOW).solapiBalanceAt,
    ).toEqual(new Date(NOW + 4 * 60_000));

    // ── 값: UTC 하루 SES 쿼터, 24시간 반송·스팸, KST 하루 Solapi 한도, 확인값에서 그 뒤 보낸 수를 뺀 잔액 ──
    const full = snapshot({
      monthByChannel: { EMAIL: 1, ALIMTALK: 1, SMS: 1, LMS: 1 },
      emailUtcDay: 250,
      email24h: 2000,
      textKstDay: 100,
      textSinceBalance: 50,
      sesBounce24h: 20,
      sesComplaint24h: 2,
    });
    const account = providerAccountConfigFromEnv(ACCOUNT_ENV, NOW);
    const values = notifyProviderGaugeValues(full, account);
    expect(values.sesQuotaUsedRatio).toBeCloseTo(0.25, 12);
    expect(values.sesBounceRatio).toBeCloseTo(0.01, 12);
    expect(values.sesComplaintRatio).toBeCloseTo(0.001, 12);
    expect(values.solapiDailyQuotaRatio).toBeCloseTo(0.2, 12);
    expect(values.solapiBalanceMessages).toBe(250);

    // 24시간 이메일이 0이면 반송·스팸 비율은 0이다(NaN이 아니다)
    expect(notifyProviderGaugeValues(snapshot(), {})).toMatchObject({ sesBounceRatio: 0, sesComplaintRatio: 0 });
    // 잔액은 0 아래로 내리지 않는다
    expect(notifyProviderGaugeValues(snapshot({ textSinceBalance: 400 }), { ...account, solapiBalanceMessages: 300 }).solapiBalanceMessages).toBe(0);

    // 확인값이 없으면 그 게이지는 undefined다(0이 아니다)
    const noAccount = notifyProviderGaugeValues(full, {});
    expect(noAccount.sesQuotaUsedRatio).toBeUndefined();
    expect(noAccount.solapiDailyQuotaRatio).toBeUndefined();
    expect(noAccount.solapiBalanceMessages).toBeUndefined();

    // ── 지표 이름·라벨: 값이 있는 스냅샷과 두 카운터를 내고 정본 이름만 확인한다 ──
    const h = harness({ account });
    h.ledger.result = full;
    await h.poller.pollOnce();
    h.signals.solapiReject('template');
    h.signals.solapiReject('ip');
    const metrics = await h.registry.getMetricsAsJSON();
    const names = metrics.map((m) => m.name);
    for (const name of PROVIDER_METRIC_NAMES) expect(names, name).toContain(name);
    for (const alias of FORBIDDEN_ALIASES) expect(names, alias).not.toContain(alias);
    for (const name of PROVIDER_METRIC_NAMES) {
      for (const labels of await metricLabels(h.registry, name)) expect(labels, `${name} 라벨`).toEqual({});
    }
    expect(await metricValue(h.registry, 'notify_ses_quota_used_ratio')).toBeCloseTo(0.25, 12);
    expect(await metricValue(h.registry, 'notify_ses_bounce_ratio')).toBeCloseTo(0.01, 12);
    expect(await metricValue(h.registry, 'notify_ses_complaint_ratio')).toBeCloseTo(0.001, 12);
    expect(await metricValue(h.registry, 'notify_solapi_daily_quota_ratio')).toBeCloseTo(0.2, 12);
    expect(await metricValue(h.registry, 'notify_solapi_balance_messages')).toBe(250);
    expect(await metricValue(h.registry, 'notify_solapi_template_rejected_total')).toBe(1);
    expect(await metricValue(h.registry, 'notify_solapi_ip_denied_total')).toBe(1);

    // 확인값이 없는 계정: 쿼터·한도·잔액 시계열은 없고, 24시간 비율은 0으로 있다
    const none = harness({ account: {} });
    none.ledger.result = snapshot();
    await none.poller.pollOnce();
    expect(await metricValue(none.registry, 'notify_ses_quota_used_ratio')).toBeUndefined();
    expect(await metricValue(none.registry, 'notify_solapi_daily_quota_ratio')).toBeUndefined();
    expect(await metricValue(none.registry, 'notify_solapi_balance_messages')).toBeUndefined();
    expect(await metricValue(none.registry, 'notify_ses_bounce_ratio')).toBe(0);
    expect(await metricValue(none.registry, 'notify_ses_complaint_ratio')).toBe(0);

    // 잔액 확인 시각이 24시간보다 오래되면 잔액 시계열만 만들지 않는다(한도·쿼터는 그대로)
    const stale = harness({ account: { ...account, solapiBalanceAt: new Date(NOW - 24 * HOUR - 1) } });
    stale.ledger.result = full;
    await stale.poller.pollOnce();
    expect(await metricValue(stale.registry, 'notify_solapi_balance_messages')).toBeUndefined();
    expect(await metricValue(stale.registry, 'notify_ses_quota_used_ratio')).toBeCloseTo(0.25, 12);

    // 정확히 24시간은 아직 신선하다(경계의 위·아래를 가른다)
    const fresh = harness({ account: { ...account, solapiBalanceAt: new Date(NOW - 24 * HOUR) } });
    fresh.ledger.result = full;
    await fresh.poller.pollOnce();
    expect(await metricValue(fresh.registry, 'notify_solapi_balance_messages')).toBe(250);
  });

  test('N-T32 ⑧-b 원장 읽기가 실패하면 마지막 값을 두고 0을 쓰지 않으며 첫 실패면 시계열이 없다', async () => {
    const h = harness();
    h.ledger.result = new Error('notification_delivery 읽기 실패');
    await h.poller.pollOnce();
    for (const name of ['notify_ses_quota_used_ratio', 'notify_ses_bounce_ratio', 'notify_ses_complaint_ratio', 'notify_solapi_daily_quota_ratio', 'notify_solapi_balance_messages']) {
      expect(await metricValue(h.registry, name), `첫 실패 ${name}`).toBeUndefined();
    }
    expect(h.logs.some((l) => l.kind === 'notify-usage-ledger-failed'), '원장 실패는 로그로만 남긴다').toBe(true);

    h.ledger.result = snapshot({ emailUtcDay: 250, email24h: 2000, textKstDay: 100, sesBounce24h: 20, sesComplaint24h: 2 });
    await h.poller.pollOnce();
    expect(await metricValue(h.registry, 'notify_ses_quota_used_ratio')).toBeCloseTo(0.25, 12);
    expect(await metricValue(h.registry, 'notify_ses_bounce_ratio')).toBeCloseTo(0.01, 12);

    h.ledger.result = new Error('notification_delivery 읽기 실패');
    await h.poller.pollOnce();
    expect(await metricValue(h.registry, 'notify_ses_quota_used_ratio'), '실패는 0이 아니라 마지막 값').toBeCloseTo(0.25, 12);
    expect(await metricValue(h.registry, 'notify_ses_bounce_ratio'), '실패는 0이 아니라 마지막 값').toBeCloseTo(0.01, 12);
  });

  test('N-T32 ⑨ Solapi 템플릿 반려·허용 IP 거절은 분류기가 아는 코드만 한 번 세고 모르는 코드는 세지 않는다', async () => {
    // ── 설정 표: 쉼표로 구분한 4자리 코드만 받는다. 기본은 빈 표다(시험이 실제 코드를 지어내지 않는다) ──
    expect(solapiTemplateRejectCodesFromEnv({})).toEqual(new Set());
    expect(solapiTemplateRejectCodesFromEnv({ PEAKET_SOLAPI_TEMPLATE_REJECT_CODES: '1030, 1031' })).toEqual(new Set(['1030', '1031']));
    for (const bad of ['1030,12', 'abc', '1030,,1031']) {
      expect(() => solapiTemplateRejectCodesFromEnv({ PEAKET_SOLAPI_TEMPLATE_REJECT_CODES: bad }), bad).toThrow();
    }

    // ── 전송기: 보내기 HTTP 403은 허용 IP 거절, 200의 실패 행 코드가 표에 있으면 템플릿 반려다 ──
    const base = { apiKey: 'local-key', apiSecret: 'local-secret', senderNumber: '0215440000' } as const;
    const message = { to: '+821012345678', body: '피켓 알림', messageKey: 'BOOKING_CONFIRMED:o:a:ALIMTALK', kind: 'BOOKING_CONFIRMED', templateVersion: 'v1', locale: 'ko' as const };
    const alimtalk = { pfId: 'pf-local', templates: { 'BOOKING_CONFIRMED:ko:v1': 'tpl-booking' } };

    const forbidden = await new SolapiSmsTransport({
      ...base,
      alimtalk,
      fetch: async () => ({ status: 403, headers: {}, text: async () => '' }),
    })
      .send(message)
      .catch((e: unknown) => e);
    expect(forbidden).toBeInstanceOf(SmsTransportError);
    expect(forbidden).toMatchObject({ status: 403, providerReject: 'ip' });

    const template = await new SolapiSmsTransport({
      ...base,
      alimtalk,
      templateRejectCodes: solapiTemplateRejectCodesFromEnv({ PEAKET_SOLAPI_TEMPLATE_REJECT_CODES: '1030' }),
      fetch: async () => ({ status: 200, headers: {}, text: async () => JSON.stringify({ messageList: [{ messageId: 'tpl-1', statusCode: '1030', type: 'ATA' }] }) }),
    })
      .send(message)
      .catch((e: unknown) => e);
    expect(template).toMatchObject({ providerReject: 'template' });

    const unknown = await new SolapiSmsTransport({
      ...base,
      alimtalk,
      templateRejectCodes: solapiTemplateRejectCodesFromEnv({ PEAKET_SOLAPI_TEMPLATE_REJECT_CODES: '1030' }),
      fetch: async () => ({ status: 200, headers: {}, text: async () => JSON.stringify({ messageList: [{ messageId: 'tpl-2', statusCode: '1999', type: 'ATA' }] }) }),
    })
      .send(message)
      .catch((e: unknown) => e);
    expect(unknown).toBeInstanceOf(SmsTransportError);
    expect((unknown as { providerReject?: string }).providerReject, '표에 없는 코드는 추측하지 않는다').toBeUndefined();

    // ── 결과 보고 경로: 같은 보고를 다시 받아도 늘지 않고, 표에 없는 코드는 세지 않는다 ──
    const store = new MemoryFanNotifyStore();
    const registry = new PlatformMetrics('core-svc').registry;
    const registered = new PromNotifySignals();
    registered.register(registry);
    const events = new ProviderEvents({
      wiring: { sms: { secret: SIGNING_KEY, now: () => NOW, templateRejectCodes: new Set(['1030']) } },
      store,
      signals: { event: () => undefined, rejected: () => undefined, orphan: () => undefined },
      notifySignals: registered,
      clock: () => NOW,
    });
    const send = async (raw: string) =>
      events.sms(Buffer.from(raw, 'utf8'), { 'content-type': 'application/json', 'x-solapi-event-name': 'SINGLE-REPORT', 'x-solapi-signature': signature(raw) });

    const known = report('1030', 'M4VT1');
    expect((await send(known)).accepted).toBe(true);
    expect(await metricValue(registry, 'notify_solapi_template_rejected_total')).toBe(1);
    expect((await send(known)).accepted).toBe(true);
    expect(await metricValue(registry, 'notify_solapi_template_rejected_total'), '같은 보고 재수신은 늘지 않는다').toBe(1);
    // 잔액 부족은 결과 보고로 와도 같은 계수에 한 번 센다(경보 notify_solapi_balance_empty)
    expect(await metricValue(registry, 'notify_solapi_balance_denied_total')).toBe(0);
    const noBalance = report('2230', 'M4VT3');
    await send(noBalance);
    await send(noBalance);
    expect(await metricValue(registry, 'notify_solapi_balance_denied_total')).toBe(1);

    await send(report('1999', 'M4VT2'));
    expect(await metricValue(registry, 'notify_solapi_template_rejected_total'), '모르는 코드는 세지 않는다').toBe(1);
    // 라벨 없는 카운터를 시작 때 0으로 등록하는 구현도 맞다. 시계열이 없거나 0이면 둘 다 0이다
    expect((await metricValue(registry, 'notify_solapi_ip_denied_total')) ?? 0, '모르는 코드는 IP 거절도 세지 않는다').toBe(0);
  });
});
