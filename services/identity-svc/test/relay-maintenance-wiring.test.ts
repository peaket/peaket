// identity 릴레이(src/relay.ts)가 정비 일마다 어느 DB 연결을 쓰는지 본다(F-09-2, BAS-060 FMT ⑧, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §3.2·§4.2).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한': identity의 자기 정비 일(탈퇴 뒤 정리, 본인확인 기록 파기 등)은 서비스 역할(PEAKET_DATABASE_URL)로, Outbox 파티션 일 둘만 정비 역할로 돈다.
// relay.ts를 실제로 불러 끝까지 조립하게 하고, 바깥 경계(DB 연결 만들기, 릴레이 프로세스 띄우기, Lease API, Kafka 생산자)만 대역으로 바꾼다.
// 실제 DB에서 도는 것은 test-int/maintenance-round.int.test.ts ②가 본다.
import { type Database, type MaintenanceMetrics, type MaintenanceTask, type OutboxRelayProcess, PlatformMetrics, startOutboxRelayProcess } from '@peaket/platform';
import { createKafkaProducer } from '@peaket/platform/stream-worker';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
// relay.ts가 쓰는 모듈을 먼저 불러 둔다(아래 시험의 시간에 모듈 읽기가 들지 않게)
import '../src/maintenance-tasks.js';

/** 지금 도는 일이 건드린 연결의 이름(주소의 DB 이름) */
const touched = vi.hoisted(() => new Set<string>());

vi.mock(import('@peaket/platform'), async (importOriginal) => {
  const real = await importOriginal();
  /** 어느 칸으로 부르든 이름을 적고 던지는 연결. 만들기만 해서는 적히지 않는다 */
  const recording = (name: string): Database => {
    const node = (): object =>
      new Proxy(() => undefined, {
        get: (_target, key) => (key === 'then' ? undefined : node()),
        apply: () => {
          touched.add(name);
          throw new Error(`${name} 연결을 썼다`);
        },
      });
    // type-escape: 질의 빌더의 모든 칸을 대신해야 해 Proxy를 쓴다. 답을 지어내지 않고 부르면 늘 던진다 F-09-2
    return node() as unknown as Database;
  };
  return {
    ...real,
    createDatabase: vi.fn<typeof real.createDatabase>((o) => recording(new URL(o.url).pathname.slice(1))),
    // type-escape: relay.ts는 Lease API를 프로세스에 넘기기만 한다. 진짜는 파드 안에서만 만들 수 있다 F-09-2
    inClusterLeaseApi: vi.fn<typeof real.inClusterLeaseApi>(() => ({}) as unknown as ReturnType<typeof real.inClusterLeaseApi>),
    // type-escape: relay.ts는 돌려준 프로세스의 registry·listen·stop만 쓴다. 진짜는 Lease가 있어야 뜬다 F-09-2
    startOutboxRelayProcess: vi.fn<typeof real.startOutboxRelayProcess>(async (o) => ({ registry: new real.PlatformMetrics(o.service).registry, listen: async () => undefined, stop: async () => undefined }) as unknown as OutboxRelayProcess),
  };
});
vi.mock(import('@peaket/platform/stream-worker'), async (importOriginal) => ({
  ...(await importOriginal()),
  // type-escape: relay.ts는 connect·disconnect만 부른다. 진짜는 브로커에 잇는다 F-09-2
  createKafkaProducer: vi.fn<typeof createKafkaProducer>(() => ({ connect: async () => undefined, disconnect: async () => undefined }) as unknown as ReturnType<typeof createKafkaProducer>),
}));

const ENV = {
  PEAKET_ENV: 'ci',
  PEAKET_POD: 'identity-relay-0',
  PEAKET_OUTBOX_DATABASE_URL: 'postgres://relay:fmt-mark@127.0.0.1:1/outbox_relay',
  PEAKET_MAINTENANCE_DATABASE_URL: 'postgres://maint:fmt-mark@127.0.0.1:1/maintenance',
  PEAKET_DATABASE_URL: 'postgres://app:fmt-mark@127.0.0.1:1/service',
  PEAKET_KAFKA_BROKERS: '127.0.0.1:1',
  // 연락처 가명의 키 회전이 끝난 설정. 다시 계산(contact-ref-rotate)과 옛 판 지우기(inv-ref-bridge-close)가 DB까지 가게 한다
  PEAKET_INV_REF_CONTACT_KEY_VERSION: '2',
  PEAKET_INV_REF_CONTACT_PREVIOUS_KEY_VERSION: '1',
  PEAKET_INV_REF_CONTACT_BRIDGE_UNTIL: '2026-01-01T00:00:00Z',
};
const OUTBOX_TASKS = ['outbox-partitions-drop', 'outbox-partitions-ensure'];
/** relay.ts는 라벨 키 링과 이음 설정을 늘 넘기므로 조사용 가명 일 셋까지 스물하나다 */
const IDENTITY_TASKS = [
  'withdrawal-finish',
  'signup-incomplete-purge',
  'ad-consent-reconfirm',
  'verification-renewal',
  'refresh-hash-expired',
  'reauth-use-expired',
  'session-label-expired',
  'conflict-attempt-purge',
  'verification-record-purge',
  'restricted-hold-expired',
  'admin-known-source-expired',
  'admin-login-step-expired',
  'admin-refresh-hash-expired',
  'admin-invite-expired',
  'admin-account-request-expired',
  'admin-reauth-expired',
  'account-hold-closed',
  'staff-assignment-expired',
  'staff-promoter-missing',
  'session-ended-purge',
  'staff-assignment-purge',
  'booth-reverification-purge',
  'contact-ref-backfill',
  'contact-ref-rotate',
  'inv-ref-bridge-close',
];

const signals = ['SIGTERM', 'SIGINT'] as const;
let before: ((...a: unknown[]) => void)[][] = [];
beforeEach(() => {
  vi.clearAllMocks();
  touched.clear();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  // relay.ts는 실제 시계를 쓴다. 정비 시간(04:00~06:00 KST)에만 DB에 가는 일이 있어 시각만 고정한다
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-14T04:30:00+09:00') });
  before = signals.map((n) => process.listeners(n) as ((...a: unknown[]) => void)[]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  // relay.ts가 붙인 종료 처리기를 뗀다(시험 프로세스를 끝내지 않게)
  signals.forEach((n, i) => {
    for (const l of process.listeners(n) as ((...a: unknown[]) => void)[]) if (!before[i]!.includes(l)) process.removeListener(n, l);
  });
});

// 30초는 시험의 한도일 뿐 판정 값이 아니다(바쁜 기계에서 relay.ts를 읽는 시간이 든다)
let loads = 0;
/** relay.ts의 본문을 새로 돌린다. 물음표 뒤가 다르면 새 모듈이라, 가져온 모듈은 그대로 두고 relay.ts만 다시 돈다 */
const runRelay = async (): Promise<void> => {
  const path: string = `../src/relay.ts?fmt=${++loads}`;
  await import(/* @vite-ignore */ path);
};

/** relay.ts가 프로세스에 넘긴 정비 일 */
async function relayTasks(): Promise<MaintenanceTask[]> {
  await runRelay();
  const given = vi.mocked(startOutboxRelayProcess).mock.calls[0]![0].maintenanceTasks as MaintenanceTask[] | ((m: MaintenanceMetrics) => MaintenanceTask[]);
  return typeof given === 'function' ? given({} as never) : given;
}

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ⑧ identity 릴레이의 자기 정비 일은 모두 서비스 역할 연결만, Outbox 파티션 일 둘은 정비 역할 연결만 쓰고, 이름이 겹치지 않으며 표가 없는 공용 일은 없다', async () => {
  const tasks = await relayTasks();
  const used: Record<string, string[]> = {};
  for (const task of tasks) {
    touched.clear();
    // 연결을 쓰면 던진다. 삼키는 일도 있어 던졌는지가 아니라 어느 연결을 썼는지를 본다
    await (async () => task.run())().catch(() => undefined);
    used[task.name] = [...touched].sort();
  }
  expect(used).toEqual(Object.fromEntries([...OUTBOX_TASKS.map((n) => [n, ['maintenance']]), ...IDENTITY_TASKS.map((n) => [n, ['service']])]));
  expect(new Set(tasks.map((t) => t.name)).size).toBe(tasks.length);
}, 30_000);

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ⑧ identity 릴레이는 서비스 역할 주소가 없거나 비면 Kafka에 잇기 전에 환경 값 이름을 적어 멈추고, 다른 주소의 값은 오류에 싣지 않는다', async () => {
  for (const value of [undefined, '']) {
    vi.stubEnv('PEAKET_DATABASE_URL', value);
    const error = await runRelay().then(
      () => '던지지 않았다',
      (e: unknown) => String(e),
    );
    expect(error, JSON.stringify(value)).toMatch(/PEAKET_DATABASE_URL/);
    expect(error).not.toContain('fmt-mark');
    expect(createKafkaProducer).not.toHaveBeenCalled();
    expect(startOutboxRelayProcess).not.toHaveBeenCalled();
  }
}, 30_000);
