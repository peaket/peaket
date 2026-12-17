// payment-svc 릴레이 조립의 정비 일 목록(BUILD_ORDER PRF-180 코드 리뷰 L9, docs/features/payment.md §2 '승인 명령 접수의 첫 구현' 프로세스·만들지 않은 것).
// 이 단계의 마이그레이션에는 Outbox 표만 있어 다른 공용 정비 일(멱등 기록·보류 행·통계 스냅샷)을 돌리면 정비 시간마다 실패한다. 실제로 띄워 보는 것은 test-int가 본다.
import type { Database, LeaseApi, MaintenanceMetrics, MaintenanceTask, OutboxPublisher, OutboxRelayProcess, OutboxRelayProcessOptions, PlatformLogger } from '@peaket/platform';
import { fakeClock, maintenanceMetrics, PlatformMetrics, platformMaintenanceTasks, startOutboxRelayProcess } from '@peaket/platform';
import { describe, expect, test, vi } from 'vitest';
import { startPaymentRelay } from '../src/relay-app.js';

vi.mock('@peaket/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@peaket/platform')>()),
  startOutboxRelayProcess: vi.fn(async () => ({}) as OutboxRelayProcess),
}));

const started = async (): Promise<OutboxRelayProcessOptions> => {
  vi.mocked(startOutboxRelayProcess).mockClear();
  const database = {} as Database;
  await startPaymentRelay({ database, maintenanceDatabase: database, serviceDatabase: database, outboxPublisher: {} as OutboxPublisher, leaseApi: {} as LeaseApi, clock: fakeClock({ now: 0 }) });
  return vi.mocked(startOutboxRelayProcess).mock.calls[0]![0];
};

const startedWith = async (o: Partial<Parameters<typeof startPaymentRelay>[0]>) => {
  vi.mocked(startOutboxRelayProcess).mockClear();
  const database = {} as Database;
  await startPaymentRelay({ database, maintenanceDatabase: database, serviceDatabase: database, outboxPublisher: {} as OutboxPublisher, leaseApi: {} as LeaseApi, clock: fakeClock({ now: 0 }), ...o });
  return vi.mocked(startOutboxRelayProcess).mock.calls[0]![0];
};

/**
 * 릴레이 프로세스가 받은 정비 일을 푼다. F-01-11-s2부터 `maintenanceTasks`는 배열 또는
 * `(metrics: MaintenanceMetrics) => MaintenanceTask[]` 공장이다. 여기서는 공장을 직접 한 번 불러 목록을 본다.
 */
const resolveTasks = (o: OutboxRelayProcessOptions): MaintenanceTask[] => {
  const tasks = o.maintenanceTasks as MaintenanceTask[] | ((metrics: MaintenanceMetrics) => MaintenanceTask[]) | undefined;
  return typeof tasks === 'function' ? tasks(maintenanceMetrics(new PlatformMetrics(o.service).registry, o.service)) : (tasks ?? []);
};

/** startOutboxRelayProcess 대역이 부르지 않는 leaderLoops를 실제로 한 번 불러 PaymentReconciliation을 만든다 */
const runLeaderLoops = (o: OutboxRelayProcessOptions, clock: ReturnType<typeof fakeClock>) => {
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  expect(o.leaderLoops, 'leaderLoops').toBeDefined();
  o.leaderLoops!({
    leader: { isLeader: () => true },
    registry: new PlatformMetrics(o.service).registry,
    logger: logger as unknown as PlatformLogger,
    clock,
  });
  return logger;
};

interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

const fetchRecorder = (respond: () => Response): { calls: FetchCall[]; fetchImpl: typeof fetch } => {
  const calls: FetchCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers });
    return respond();
  };
  return { calls, fetchImpl };
};

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('startPaymentRelay', () => {
  test('P-T17_리뷰 고침 M8: 정비 일은 Outbox 파티션 만들기·지우기와 웹훅 수신 기록·입금 해시·대사 작업 표 지우기, payment 보존 지우기다(표가 없는 일은 돌리지 않는다, BUILD_ORDER HOT-153)', async () => {
    const o = await started();
    // F-01-11-s2: 릴레이가 만든 MaintenanceMetrics를 작업에 넘기려고 공장형을 쓴다
    expect(typeof o.maintenanceTasks).toBe('function');
    const names = resolveTasks(o).map((t) => t.name);
    expect([...names].sort()).toEqual(['deposit-secret-hash-delete', 'outbox-partitions-drop', 'outbox-partitions-ensure', 'payment-entry-trial-delete', 'payment-retention', 'reconciliation-seen-delete', 'webhook-receipts-delete']);
  });

  test('P-T32_결제사 어댑터를 넘기면 대사 일이 더해진다(매일 일, 시간 규칙은 일이 스스로 본다)', async () => {
    const tasks = resolveTasks(await startedWith({ gateways: { of: () => undefined } }));
    expect(tasks.find((t) => t.name === 'payment-reconciliation')).toMatchObject({ when: 'daily' });
  });

  test('P-T32_리뷰 고침 M10: 운영(PEAKET_ENV=prod)에서 온세일 일정 부품이 없으면 대사 일을 켜지 않는다. 일정을 넘기면 켠다', async () => {
    const off = resolveTasks(await startedWith({ gateways: { of: () => undefined }, env: { PEAKET_ENV: 'prod' } }));
    expect(off.map((t) => t.name)).not.toContain('payment-reconciliation');
    const on = resolveTasks(await startedWith({ gateways: { of: () => undefined }, env: { PEAKET_ENV: 'prod' }, onSaleCalendar: { active: async () => false } }));
    expect(on.map((t) => t.name)).toContain('payment-reconciliation');
  });

  test('P-T32_운영(PEAKET_ENV=prod)에서 PEAKET_CORE_HTTP_URL이 있으면 온세일 일정 어댑터를 붙여 대사 일을 켠다', async () => {
    // KST 00:30: 대사 시작 창(00:10~04:xx) 안이고, 지금을 오픈 시각으로 한 LARGE 일정의 온세일 창 [T-10분, T+60분) 안이다
    const now = Date.parse('2026-12-05T00:30:00+09:00');
    const clock = fakeClock({ now, monotonic: 0 });
    const { calls, fetchImpl } = fetchRecorder(() => json({ items: [{ eventId: 'ev-onsale', opensAt: new Date(now).toISOString(), scale: 'LARGE' }] }));
    vi.stubGlobal('fetch', fetchImpl);
    try {
      const of = vi.fn(() => undefined);
      const o = await startedWith({
        clock,
        gateways: { of },
        env: { PEAKET_ENV: 'prod', PEAKET_CORE_HTTP_URL: 'http://core.internal:8080', PEAKET_INTERNAL_TOKEN: 'tok-onsale' },
      });
      expect(calls, '시작 때 네트워크 요청은 없다').toHaveLength(0);

      const tasks = resolveTasks(o);
      const task = tasks.find((t) => t.name === 'payment-reconciliation');
      expect(task).toMatchObject({ when: 'daily' });

      runLeaderLoops(o, clock);
      expect(calls, '어댑터를 만들 때는 요청하지 않는다').toHaveLength(0);

      await expect(task!.run()).resolves.toEqual({ deferred: true });
      expect(calls).toHaveLength(1);
      const call = calls[0]!;
      const url = new URL(call.url);
      expect(`${url.origin}${url.pathname}`).toBe('http://core.internal:8080/internal/v1/events/onsale-opens');
      expect(url.searchParams.get('from')).toBe(new Date(now - 2 * 60 * 60_000).toISOString());
      expect(url.searchParams.get('to')).toBe(new Date(now + 2 * 60 * 60_000).toISOString());
      expect(call.method).toBe('GET');
      expect(call.headers['x-peaket-internal-token']).toBe('tok-onsale');
      expect(of, '온세일 창 안이라 결제사를 부르지 않는다').not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('P-T32_명시 온세일 일정은 운영의 PEAKET_CORE_HTTP_URL 어댑터보다 우선한다', async () => {
    const now = Date.parse('2026-12-05T00:30:00+09:00');
    const clock = fakeClock({ now, monotonic: 0 });
    const fetchSpy = vi.fn(async () => {
      throw new Error('환경 온세일 어댑터를 부르면 안 된다');
    });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const of = vi.fn(() => undefined);
      const active = vi.fn(async () => true);
      const o = await startedWith({
        clock,
        gateways: { of },
        env: { PEAKET_ENV: 'prod', PEAKET_CORE_HTTP_URL: 'http://core.internal:8080', PEAKET_INTERNAL_TOKEN: 'tok-onsale' },
        onSaleCalendar: { active },
      });
      const task = resolveTasks(o).find((t) => t.name === 'payment-reconciliation');
      expect(task).toMatchObject({ when: 'daily' });
      runLeaderLoops(o, clock);
      await expect(task!.run()).resolves.toEqual({ deferred: true });
      expect(active).toHaveBeenCalledTimes(1);
      expect(active).toHaveBeenCalledWith(now);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(of).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('P-T32_빈 PEAKET_CORE_HTTP_URL은 운영에서 주소 없음과 같이 대사 일을 켜지 않는다', async () => {
    const clock = fakeClock({ now: 0 });
    const o = await startedWith({
      clock,
      gateways: { of: () => undefined },
      env: { PEAKET_ENV: 'prod', PEAKET_CORE_HTTP_URL: '' },
    });
    expect(resolveTasks(o).map((t) => t.name)).not.toContain('payment-reconciliation');
    const logger = runLeaderLoops(o, clock);
    expect(logger.warn).toHaveBeenCalledWith({ kind: 'payment-reconciliation-calendar' }, expect.any(String));
  });

  test('P-T32_온세일 일정 원천 주소가 없는 local·ci·demo 환경에서는 일정 없음으로 대사 일을 켠다', async () => {
    const now = Date.parse('2026-12-05T00:30:00+09:00');
    for (const env of ['local', 'ci', 'demo'] as const) {
      for (const url of [undefined, ''] as const) {
        const clock = fakeClock({ now, monotonic: 0 });
        const fetchSpy = vi.fn(async () => {
          throw new Error('온세일 원천 주소가 없으면 부르면 안 된다');
        });
        vi.stubGlobal('fetch', fetchSpy);
        try {
          const label = `${env}:${url === undefined ? '주소 없음' : '빈 주소'}`;
          const o = await startedWith({
            clock,
            gateways: { of: () => undefined },
            env: { PEAKET_ENV: env, ...(url === undefined ? {} : { PEAKET_CORE_HTTP_URL: url }) },
          });
          const task = resolveTasks(o).find((t) => t.name === 'payment-reconciliation');
          expect(task, label).toMatchObject({ when: 'daily' });
          const logger = runLeaderLoops(o, clock);
          expect(logger.warn, label).toHaveBeenCalledWith({ kind: 'payment-reconciliation-calendar' }, expect.any(String));
          await expect(task!.run(), label).resolves.toEqual({ runs: [] });
          expect(fetchSpy, label).not.toHaveBeenCalled();
        } finally {
          vi.unstubAllGlobals();
        }
      }
    }
  });

  test('P-T32_리뷰 고침 M14: 원장을 쓰는 입금 해시 지우기는 정비 역할이 아니라 서비스 역할로 돈다(purchase-svc 릴레이와 같은 나눔)', async () => {
    const transaction = vi.fn(async () => 0);
    const serviceDatabase = { transaction } as unknown as Database;
    const maintenance = {
      get db(): never {
        throw new Error('정비 역할을 쓰면 안 된다');
      },
      transaction: async () => {
        throw new Error('정비 역할을 쓰면 안 된다');
      },
    } as unknown as Database;
    const tasks = resolveTasks(await startedWith({ serviceDatabase, maintenanceDatabase: maintenance, clock: fakeClock({ now: Date.parse('2026-11-10T04:30:00+09:00') }) }));
    await tasks.find((t) => t.name === 'deposit-secret-hash-delete')!.run();
    expect(transaction).toHaveBeenCalled();
  });

  test('P-T53_리뷰 고침 L9: 공용 정비 일에는 이 서비스가 뺀 일이 실제로 있다(위 시험이 거르는 쪽을 본다)', () => {
    const all = platformMaintenanceTasks({} as Database, fakeClock({ now: 0 })).map((t) => t.name);
    expect(all).toContain('idempotency-records-delete');
    expect(all).toContain('held-events-delete');
  });

  test('P-T53_리뷰 고침 L9: 서비스 이름은 payment-svc다', async () => {
    expect((await started()).service).toBe('payment-svc');
  });
});
