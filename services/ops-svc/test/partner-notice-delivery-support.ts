// 파트너 긴급 공지를 core-svc로 넘기는 시험의 공용 무대(UN-07~UN-10·UN-17, ADR-0518, SCR-068). 계획 FEAT-partner-urgent-notice-2026-12-22.
// 진짜: AppModule(HTTP 입구·유스케이스·저장소)과 시작 조립 partnerNoticeDepsFromEnv가 만드는 core-svc HTTP 클라이언트. 단위 시험은 메모리, 통합 시험은 PostgreSQL로 조립한다.
// 가짜: core-svc(HTTP 경계에서 답하는 FakeCore), 회차 실재 확인, 시계.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, type Database, type FakeClock, fakeClock } from '@peaket/platform';
import { expect } from 'vitest';
import { AppModule } from '../src/app.module.js';
import * as partnerNotices from '../src/modules/partner-notices/index.js';
import { CORE_URL, countingFetch, FakeCore, idleOf, MIN, START, TOKEN } from './event-cancellation-notice-support.js';
import { FakeIdentity } from './support.js';

export { FakeCore, MIN, START, TOKEN };
export const SEC = 1_000;
export const HOUR = 60 * MIN;
/** 고리 한 바퀴의 간격 [가정](UN-07) */
export const ROUND = 5 * SEC;
export const NOTICES_PATH = '/internal/v1/notify/partner-urgent-notices';
export const FAILURES_METRIC = 'ops_partner_notice_delivery_failures_total';
export const OVERDUE_EVENT = 'partner-notice-overdue';
export const EXPIRED_EVENT = 'partner-notice-not-delivered';
/** core의 답에 실린 받은 판매자 수 */
export const RECIPIENTS = 7;
export const noticeCore = (clock: FakeClock): FakeCore => new FakeCore(() => clock.now(), { path: NOTICES_PATH, reply: { recipientCount: RECIPIENTS } });

export interface Notice {
  noticeId: string;
  targetKind: string;
  eventId: string | null;
  title: string;
  sentAt: string;
  recipientCount: number | null;
  deliveryStatus?: string;
}
interface Signals {
  readonly deliveryFailures: { inc(): void };
  register(registry: unknown): unknown;
}

const WIRING = '../src/partner-notice-wiring.js';
/** 시험이 정한 이름(계획 §6.2): 시작 조립이 넘길 것을 만드는 함수. main.ts와 이 무대가 함께 쓴다 */
export async function wiredDeps(env: Record<string, string>): Promise<Record<string, unknown>> {
  const mod = (await import(/* @vite-ignore */ WIRING).catch(() => ({}))) as { partnerNoticeDepsFromEnv?: (i: { env: Record<string, string>; internalToken: string }) => Record<string, unknown> };
  if (typeof mod.partnerNoticeDepsFromEnv !== 'function') throw new Error('src/partner-notice-wiring.ts의 partnerNoticeDepsFromEnv가 없다(공지를 넘기는 부품이 아직 없다)');
  return mod.partnerNoticeDepsFromEnv({ env, internalToken: TOKEN });
}

/**
 * ops-svc 하나. core와 clock을 넘기면 다른 무대와 나눠 쓴다(파드 둘·다시 시작). fetch는 부른 쪽이 core.fetch로 바꿔 둔 뒤 부른다.
 * realCoreUrl을 주면 core-svc 호출이 그 주소로 실제로 나간다
 */
export async function noticeStage(o: { database?: Database; core?: FakeCore; clock?: FakeClock; realCoreUrl?: string } = {}) {
  const clock = o.clock ?? fakeClock({ now: START });
  const core = o.core ?? noticeCore(clock);
  const identity = new FakeIdentity();
  const Signals = (partnerNotices as Record<string, unknown>)['PromPartnerNoticeSignals'] as (new () => Signals) | undefined;
  const signals = Signals && new Signals();
  // 클라이언트는 만들 때의 fetch를 쓴다. 만드는 동안만 세는 것으로 바꾼다
  const { flying, counted } = countingFetch(globalThis.fetch);
  const before = globalThis.fetch;
  globalThis.fetch = counted;
  const deps = await wiredDeps({ PEAKET_CORE_HTTP_URL: o.realCoreUrl ?? CORE_URL }).finally(() => (globalThis.fetch = before));
  const rounds = new Set<string>();
  const wiring = { partnerNotices: { ...deps, events: { find: async (id: string) => (rounds.has(id) ? { promoterId: randomUUID() } : undefined) }, deliveryFailures: signals?.deliveryFailures } };
  const logs: Record<string, unknown>[] = [];
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register(o.database ? { database: o.database, executor: { execute: async () => ({ status: 'SUCCEEDED' as const }) }, ...wiring } : { memory: true, ...wiring }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({
      write(chunk, _e, cb) {
        for (const line of String(chunk).split('\n')) if (line.trim() !== '') logs.push(JSON.parse(line) as Record<string, unknown>);
        cb();
      },
    }),
    adminAuthz: identity,
  });
  const registry = svc.metrics.registry;
  signals?.register(registry);
  const app = svc.app.get(partnerNotices.PartnerNotices);
  const operator = identity.ops('operator');
  const idle = idleOf(flying, o.database);

  const s = {
    core,
    clock,
    logs,
    idle,
    operator,
    close: () => svc.close(),
    /** ops가 아는 회차 하나 */
    round(eventId: string = randomUUID()): string {
      rounds.add(eventId);
      return eventId;
    },
    draft: (over: Record<string, unknown> = {}): Record<string, unknown> => ({ targetKind: 'ALL', phase: 'OCCURRED', title: '결제 지연', body: '결제 대행사 응답이 늦습니다.\n하실 일은 없습니다.', channels: ['CONSOLE_POPUP', 'EMAIL'], ...over }),
    /** [보내기]의 답 */
    async post(body: Record<string, unknown>, key: string = randomUUID()): Promise<Notice> {
      const r = await svc.http.inject({ method: 'POST', url: '/v1/ops/partner-notices', headers: { ...operator, 'content-type': 'application/json', 'idempotency-key': key }, payload: JSON.stringify(body) });
      expect(r.statusCode, r.payload).toBe(202);
      return JSON.parse(r.payload) as Notice;
    },
    async send(over: Record<string, unknown> = {}): Promise<string> {
      return (await s.post(s.draft(over))).noticeId;
    },
    /** 발송 이력(새것부터) */
    async history(): Promise<Notice[]> {
      const r = await svc.http.inject({ method: 'GET', url: '/v1/ops/partner-notices?limit=100', headers: operator });
      expect(r.statusCode, r.payload).toBe(200);
      return (JSON.parse(r.payload) as { items: Notice[] }).items;
    },
    /** 이력에 보이는 전달 상태와 받은 판매자 수 */
    async state(id: string): Promise<[string | undefined, number | null | undefined]> {
      const n = (await s.history()).find((x) => x.noticeId === id);
      return [n?.deliveryStatus, n?.recipientCount];
    },
    /** 넘기는 고리 한 바퀴(지금 시각). 바탕의 보내기까지 끝나기를 기다린다 */
    async sweep(): Promise<void> {
      await s.sweepOnly();
      await idle();
    },
    async sweepOnly(): Promise<void> {
      const deliver: unknown = Reflect.get(app, 'deliverDue');
      if (typeof deliver !== 'function') throw new Error('PartnerNotices.deliverDue가 없다(공지를 core-svc로 넘기는 고리가 아직 없다)');
      await Reflect.apply(deliver, app, []);
    },
    /** 그만큼 지난 뒤 한 바퀴 */
    async after(ms: number): Promise<void> {
      clock.advance(ms);
      await s.sweep();
    },
    /** 5초씩 n바퀴 */
    async rounds(n: number): Promise<void> {
      for (let i = 0; i < n; i += 1) await s.after(ROUND);
    },
    sentOf: (id: string) => core.sent.filter((x) => x.body['noticeId'] === id),
    acceptedIds: () => core.accepted.map((b) => String(b['noticeId'])),
    async failures(): Promise<number | undefined> {
      const line = (await registry.metrics()).split('\n').find((l) => l.startsWith(FAILURES_METRIC));
      return line === undefined ? undefined : Number(line.split(' ').at(-1));
    },
    logsOf: (event: string, id: string) => logs.filter((l) => l['event'] === event && l['noticeId'] === id),
  };
  return s;
}
export type NoticeOps = Awaited<ReturnType<typeof noticeStage>>;
