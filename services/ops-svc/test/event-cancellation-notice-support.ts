// 회차 취소 판정을 파트너 알림으로 보내는 시험의 공용 무대(PS-08~PS-10·PS-12·PS-15, ADR-0517 결정 3, SCR-062). 계획 FEAT-partner-inbox-settle-2026-12-22.
// 진짜: AppModule(HTTP 입구·판정 유스케이스·저장소)과 시작 조립 eventCancellationDepsFromEnv가 만드는 core-svc HTTP 클라이언트. 단위 시험은 메모리, 통합 시험은 PostgreSQL로 조립한다.
// 가짜: core-svc(HTTP 경계에서 답하는 FakeCore), purchase-svc 포트 셋(시작기·미리보기·미룸), 재인증, 시계.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, type Database, type FakeClock, fakeClock } from '@peaket/platform';
import { expect } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { eventCancellationDepsFromEnv } from '../src/event-cancellation-wiring.js';
import { UnavailableAdminIdentity } from '../src/modules/admin-accounts/index.js';
import { EventCancellations, type EventRefundStarter, PromEventCancellationSignals } from '../src/modules/event-cancellations/index.js';
import { DRY_RUN, fakeReauth, JOB, okHolds, tokenFor } from './event-cancellation-fixtures.js';
import { FakeIdentity } from './support.js';

export const MIN = 60_000;
/** 2026-12-22(화) 11:00 KST */
export const START = Date.parse('2026-12-22T02:00:00.000Z');
export const CORE_URL = 'http://core-svc.test:8080';
export const TOKEN = 'notice-internal';
export const DECISIONS_PATH = '/internal/v1/notify/event-cancellation-decisions';
export const FAILURES_METRIC = 'ops_event_cancellation_notice_failures_total';
export const OVERDUE_EVENT = 'event-cancellation-notice-overdue';

/** core의 답: 숫자는 상태 코드, offline은 연결 실패, hang은 끊길 때까지 답이 없음, lost는 받아 적은 뒤 답을 잃음 */
export type CoreMode = 'ok' | 'offline' | 'hang' | 'lost' | number;
export interface Sent {
  readonly body: Record<string, unknown>;
  readonly token: string | null;
  readonly atMs: number;
  /** core가 받아 적었다(답하기 직전에 정한다) */
  ok: boolean;
}

/** core-svc 자리의 HTTP 대역. 오류 답은 core의 실제 처리기 꼴(application/problem+json)이다 */
export class FakeCore {
  readonly sent: Sent[] = [];
  readonly owners = new Map<string, { promoterId: string; startsAtMs: number }>();
  /** 요청마다 답을 고른다 */
  modeOf: (body: Record<string, unknown>) => CoreMode = () => 'ok';
  /** 답하기 전에 기다릴 일(겹친 두 파드를 만든다) */
  gate: () => Promise<void> = async () => undefined;
  /** 붙든 답을 푼다. 붙들지 않았으면 아무 일도 없다 */
  release: () => void = () => undefined;

  /** 판정 알림의 답을 release()까지 붙든다 */
  hold(): void {
    const held = new Promise<void>((resolve) => (this.release = resolve));
    this.gate = () => held;
  }

  /** 받는 내부 입구와 그 답. 기본은 회차 취소 판정 알림이고, 긴급 공지(ADR-0518)는 제 입구를 준다 */
  constructor(
    private readonly now: () => number,
    private readonly entrance: { readonly path: string; readonly reply: unknown } = { path: DECISIONS_PATH, reply: { created: 1, duplicate: 0 } },
  ) {}

  readonly fetch: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin !== new URL(CORE_URL).origin) throw new TypeError(`예상 밖 주소다: ${url.origin}`);
    const config = /^\/internal\/v1\/events\/([^/]+)\/sale-config$/.exec(url.pathname);
    if (config) {
      const owner = this.owners.get(config[1]!);
      return owner ? this.#json(200, { ...owner, title: '겨울 콘서트' }) : this.#problem(404, 'not-found');
    }
    if (/^\/internal\/v1\/events\/[^/]+\/cancellation-status$/.test(url.pathname)) return new Response(null, { status: 204 });
    if (url.pathname !== this.entrance.path || req.method !== 'POST') return this.#problem(404, 'not-found');
    const body = (await req.json()) as Record<string, unknown>;
    const mode = this.modeOf(body);
    const entry: Sent = { body, token: req.headers.get('x-peaket-internal-token'), atMs: this.now(), ok: false };
    this.sent.push(entry);
    await this.gate();
    entry.ok = mode === 'ok' || mode === 'lost';
    if (mode === 'offline' || mode === 'lost') throw new TypeError('fetch failed');
    if (mode === 'hang') return new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)));
    if (mode === 'ok') return this.#json(202, this.entrance.reply);
    return this.#problem(mode, mode === 401 ? 'unauthenticated' : mode === 422 ? 'invalid-notify-event' : 'dependency-unavailable');
  };

  /** 받아들여진 것만 */
  get accepted(): Record<string, unknown>[] {
    return this.sent.filter((s) => s.ok).map((s) => s.body);
  }
  of(requestId: string): Sent[] {
    return this.sent.filter((s) => s.body['requestId'] === requestId);
  }
  readonly #json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  readonly #problem = (status: number, type: string) => new Response(JSON.stringify({ type: `https://peaket.example/problems/${type}`, title: '처리하지 못했습니다', status }), { status, headers: { 'content-type': 'application/problem+json' } });
}

/** fetch를 감싸 답을 다 받지 못한 요청을 센다. 본문까지 받은 뒤에 넘긴다 */
export function countingFetch(inner: typeof fetch) {
  const flying = { n: 0 };
  const counted: typeof fetch = async (input, init) => {
    flying.n += 1;
    try {
      const res = await inner(input, init);
      const body = await res.arrayBuffer();
      return new Response(body.byteLength === 0 ? null : body, { status: res.status, headers: res.headers });
    } finally {
      flying.n -= 1;
    }
  };
  return { flying, counted };
}

/**
 * 답 뒤에 바탕에서 보내던 알림이 끝나기를 기다리는 함수를 만든다. 보내는 중인 HTTP도 도는 DB 문장도 없는 때가 여덟 번 이어지면 끝난 것이다.
 * 바탕에서 보내지 않고 고리만 보내는 구현이면 바로 끝난다. core의 답을 붙들어 두었으면(held) DB 문장만 본다: 바탕의 보내기가 모두 답을 기다리는 데까지 간 때다
 */
export const idleOf = (flying: { readonly n: number }, database: Database | undefined) => async (when: { held?: boolean } = {}): Promise<void> => {
  const pool = database?.pool;
  for (let quiet = 0; quiet < 8; ) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const busy = (!when.held && flying.n > 0) || (pool !== undefined && (pool.waitingCount > 0 || pool.totalCount > pool.idleCount));
    quiet = busy ? 0 : quiet + 1;
  }
};

/**
 * ops-svc 하나. core와 clock을 넘기면 다른 무대와 나눠 쓴다(파드 둘·다시 시작). fetch는 부른 쪽이 core.fetch로 바꿔 둔 뒤 부른다.
 * realCoreUrl을 주면 core-svc 호출이 그 주소로 실제로 나간다
 */
export async function opsStage(o: { database?: Database; core?: FakeCore; clock?: FakeClock; realCoreUrl?: string } = {}) {
  const clock = o.clock ?? fakeClock({ now: START });
  const core = o.core ?? new FakeCore(() => clock.now());
  const identity = new FakeIdentity();
  /** during: 일괄 환불을 시작하는 사이에 할 일(그때 요청은 RUNNING이고 시작 결과가 아직 없다) */
  const refunds = { state: 'RUNNING', fails: false, during: async (): Promise<void> => undefined };
  const stopper = { fails: false };
  const starter: EventRefundStarter = {
    start: async (i) => {
      await refunds.during();
      if (refunds.fails) throw new Error('purchase down');
      return { jobId: i.requestId, state: i.kind === 'POSTPONE' ? 'REFUND_WINDOW' : refunds.state };
    },
    pause: async (i) => ({ jobId: i.requestId, state: 'PAUSED' }),
    resume: async (i) => ({ jobId: i.requestId, state: 'RUNNING' }),
  };
  const signals = new PromEventCancellationSignals();
  // 클라이언트는 만들 때의 fetch를 쓴다. 만드는 동안만 세는 것으로 바꾼다
  const { flying, counted } = countingFetch(globalThis.fetch);
  const before = globalThis.fetch;
  globalThis.fetch = counted;
  const deps = eventCancellationDepsFromEnv({ env: { PEAKET_CORE_HTTP_URL: o.realCoreUrl ?? CORE_URL }, internalToken: TOKEN, executor: { execute: async () => ({ status: 'SUCCEEDED' }) } });
  globalThis.fetch = before;
  const logs: Record<string, unknown>[] = [];
  const reauth = fakeReauth();
  const eventCancellations = {
    ...deps,
    // 진짜 core에는 판매 설정까지 심지 않으므로 소속 확인만 대역이 답한다
    ...(o.realCoreUrl ? { owners: { find: async (id: string) => core.owners.get(id) } } : {}),
    refunds: starter,
    reauth,
    reader: { preview: async () => DRY_RUN, job: async () => JOB },
    stopper: {
      stop: async () => {
        if (stopper.fails) throw new Error('sale stop down');
      },
    },
    holds: okHolds(),
    suspension: { isSuspended: async () => true },
    coreApplyFailures: signals.coreApplyFailures,
    // 시험이 정한 이름(계획 §6.2). 지금 있는 두 계수기와 같은 꼴이다
    noticeFailures: (signals as { noticeFailures?: { inc(): void } }).noticeFailures,
  };
  const wiring = { executor: { execute: async () => ({ status: 'SUCCEEDED' as const }) }, adminAccounts: { identity: new UnavailableAdminIdentity(), reauth }, eventCancellations };
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register(o.database ? { database: o.database, ...wiring } : { memory: true, ...wiring }),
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
  signals.register(registry);
  const app = svc.app.get(EventCancellations);
  const commander = identity.ops('commander');
  const operator = identity.ops('operator');
  type Headers = Record<string, string>;
  const post = async (url: string, headers: Headers, body: unknown) => {
    const r = await svc.http.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
    return { statusCode: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown> };
  };
  const signed = (who: Headers): Headers => ({ ...who, 'idempotency-key': randomUUID(), 'x-reauth-token': tokenFor(who['x-user-id']!) });
  const ok = async (reply: ReturnType<typeof post>, status: number, state: string): Promise<Record<string, unknown>> => {
    const r = await reply;
    expect([r.statusCode, r.body['status']], JSON.stringify(r.body)).toEqual([status, state]);
    return r.body;
  };
  const base = '/v1/ops/event-cancellations';
  const idle = idleOf(flying, o.database);

  /** core가 아는 회차 하나 */
  const round = (promoterId: string = randomUUID(), eventId: string = randomUUID()): { eventId: string; promoterId: string } => {
    core.owners.set(eventId, { promoterId, startsAtMs: START + 60 * 86_400_000 });
    return { eventId, promoterId };
  };
  type Round = ReturnType<typeof round>;

  const s = {
    round,
    core,
    clock,
    refunds,
    stopper,
    logs,
    close: () => svc.close(),
    /** 파트너가 취소나 연기를 요청한다 */
    async request(r: Round, over: Record<string, unknown> = {}): Promise<string> {
      return String((await ok(post(`/v1/partner/events/${r.eventId}/cancellation`, { ...identity.partner(r.promoterId), 'idempotency-key': randomUUID() }, { kind: 'CANCEL', reason: '출연진 부상', ...over }), 202, 'REQUESTED'))['requestId']);
    },
    /** 관제가 판매 중지된 회차를 직접 요청한다 */
    async requestByOps(eventId: string): Promise<string> {
      return String((await ok(post(base, signed(commander), { eventId, reason: '내부메모-요청' }), 201, 'REQUESTED'))['requestId']);
    },
    judge: (id: string) => ok(post(`${base}/${id}/judgement`, commander, { fault: 'ORGANIZER', reason: '내부메모-판정', fanNoticeReason: '공연이 취소되었습니다' }), 200, 'PENDING_APPROVAL'),
    idle,
    /** 확정하고 바탕의 알림이 끝나기까지 기다린다 */
    async approve(id: string) {
      const r = await s.approveOnly(id);
      await idle();
      return r;
    },
    /** 확정의 답만 기다린다 */
    approveOnly: (id: string) => post(`${base}/${id}/approvals`, signed(operator), {}),
    /** 판정 전 반려는 commander, 판정 뒤 반려는 판정자가 아닌 사람이 한다 */
    async reject(id: string, reason: string, who: 'commander' | 'operator' = 'commander') {
      const r = await s.rejectOnly(id, reason, who);
      await idle();
      return r;
    },
    /** 반려의 답만 기다린다 */
    rejectOnly: (id: string, reason: string, who: 'commander' | 'operator' = 'commander') => post(`${base}/${id}/rejections`, who === 'commander' ? commander : operator, { reason }),
    pause: (id: string) => ok(post(`${base}/${id}/pauses`, commander, { reason: '결제사 점검' }), 200, 'PAUSED'),
    /** 요청 → 판정 → 확정 */
    async confirmed(r: Round = round(), over: Record<string, unknown> = {}): Promise<string> {
      const id = await s.request(r, over);
      await s.judge(id);
      await ok(s.approve(id), 200, over['kind'] === 'POSTPONE' ? 'REFUND_WINDOW' : 'RUNNING');
      return id;
    },
    async rejected(r: Round = round(), reason = '증빙이 모자랍니다', over: Record<string, unknown> = {}): Promise<string> {
      const id = await s.request(r, over);
      await ok(s.reject(id, reason), 200, 'REJECTED');
      return id;
    },
    /** 보내기 고리 한 바퀴(지금 시각) */
    async sweep(): Promise<void> {
      const retry: unknown = Reflect.get(app, 'retryDecisionNotices');
      if (typeof retry !== 'function') throw new Error('EventCancellations.retryDecisionNotices가 없다(판정 알림을 다시 보내는 고리가 아직 없다)');
      await Reflect.apply(retry, app, []);
      await idle();
    },
    /** 1분씩 n바퀴 */
    async ticks(n: number): Promise<void> {
      for (let i = 0; i < n; i += 1) {
        clock.advance(MIN);
        await s.sweep();
      }
    },
    async failures(): Promise<number | undefined> {
      const text = await registry.metrics();
      const line = text.split('\n').find((l) => l.startsWith(FAILURES_METRIC));
      return line === undefined ? undefined : Number(line.split(' ').at(-1));
    },
    overdue: (id: string) => logs.filter((l) => l['event'] === OVERDUE_EVENT && l['requestId'] === id),
  };
  return s;
}
export type Ops = Awaited<ReturnType<typeof opsStage>>;
