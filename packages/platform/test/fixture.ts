// 시험용 모듈: 서비스 템플릿으로 띄운 서비스를 바깥(HTTP)에서 시험한다(docs/architecture.md §8.6의 5).
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { Body, Controller, Get, HttpException, Inject, Module, Param, Post, Query, Res } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import type { FastifyReply, LightMyRequestResponse } from 'fastify';
import { z } from 'zod';
import {
  CLOCK,
  LogPolicy,
  PLATFORM_LOGGER,
  ProblemError,
  Roles,
  contractSchema,
  createExternalHttpClient,
  createService,
  currentDeadline,
  fakeClock,
  requestLog,
  purchaseMac,
  purchaseMacInput,
  type FakeClock,
  type HotPathMetrics,
  type PlatformLogger,
  type PurchaseSessionPort,
} from '../src/index.js';

export const Item = z.object({ id: z.string(), count: z.number().int(), note: z.string().nullable() });

/** 처리기 안에서 기다리게 하는 문(처리 중 요청 게이지 시험) */
export function gate() {
  let open!: () => void;
  let entered!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const reached = new Promise<void>((r) => (entered = r));
  return { open, opened, entered, reached };
}
export const slowGate = { current: gate() };

/** 바깥 호출 시험(telemetry.test.ts)이 정하는 모의 외부 서버 주소 */
export const outbound = { baseUrl: 'http://127.0.0.1:9' };

// 시험 경로는 모두 공개 작업이다(허용 역할이 없으면 서비스가 시작하지 않는다, AZ-T1)
@Controller('v1/demo')
@Roles(['public'])
export class DemoController {
  constructor(
    @Inject(CLOCK) private readonly clock: FakeClock,
    @Inject(PLATFORM_LOGGER) private readonly logger: PlatformLogger,
  ) {}

  @Get('items/:itemId')
  @ApiOkResponse({ schema: contractSchema(Item) })
  item(@Param('itemId') itemId: string) {
    return { id: itemId, count: 1, note: null };
  }

  @Get('slow-120')
  @LogPolicy({ sloLatencyMs: 100 })
  slow120() {
    this.clock.advance(120);
    return { ok: true };
  }

  @Get('boom')
  boom() {
    throw new Error("SELECT * FROM secret_table WHERE pid = 'p-1'");
  }

  @Post('holds')
  hold() {
    throw new ProblemError({
      type: 'seat-already-held',
      detail: 'A-12는 방금 다른 분이 선택했습니다.',
      normalBranch: true,
      extensions: { suggestedSeats: ['A-13', 'A-14'] },
    });
  }

  /** 정한 때까지 기다리게 하는 답. 서버는 정상이다 */
  @Get('planned-wait')
  plannedWait() {
    throw new ProblemError({ type: 'batching', detail: '순서를 정하는 중입니다', retryAfterSeconds: 2, normalBranch: true });
  }

  /** 이름 붙은 5xx의 사정은 응답에 싣지 않는다 */
  @Get('named-5xx')
  named5xx() {
    throw new ProblemError({ type: 'payment-failed', detail: '결제사 10.0.3.7이 token=abc를 거절했다' });
  }

  @Post('replays')
  inProgress() {
    throw new ProblemError({ type: 'idempotency-request-in-progress', detail: '같은 요청을 처리하고 있습니다', retryAfterSeconds: 1 });
  }

  @Get('busy')
  busy() {
    throw new ProblemError({ type: 'server-busy', detail: '잠시 뒤에 다시 시도해 주세요', retryAfterSeconds: 2 });
  }

  /** 다시 시도 시각의 세 갈래: 적지 않은 503, 적은 503, 처리기가 응답에 먼저 단 503. nest는 이름 없는 503이다 */
  @Get('unavailable/:kind')
  unavailable(@Param('kind') kind: string, @Res({ passthrough: true }) reply: FastifyReply) {
    if (kind === 'nest') throw new HttpException('쓸 수 없음', 503);
    if (kind === 'on-reply') void reply.header('Retry-After', '60');
    if (kind === 'bad-gateway') throw new ProblemError({ type: 'payment-failed' });
    throw new ProblemError({ type: 'dependency-unavailable', ...(kind === 'given' ? { retryAfterSeconds: 5 } : {}) });
  }

  @Get('wait')
  async wait() {
    slowGate.current.entered();
    await slowGate.current.opened;
    return { ok: true };
  }

  @Post('wait')
  async waitPost(@Body() _body: unknown) {
    slowGate.current.entered();
    await slowGate.current.opened;
    return { ok: true };
  }

  @Get('upstream')
  upstream() {
    // 다른 서비스를 부르는 HTTP 클라이언트 오류처럼 statusCode를 단 일반 오류
    throw Object.assign(new Error('upstream identity-svc said 401 token=abc'), { statusCode: 401 });
  }

  @Get('redirect')
  redirect() {
    throw new HttpException('moved', 302);
  }

  @Get('deadline')
  deadline() {
    this.clock.advance(10);
    const d = currentDeadline();
    return { remaining: d.remainingMs(), next: d.budgetFor(100) };
  }

  @Post('deadline')
  deadlineAfterBody(@Body() body: { n: number }) {
    return { n: body.n, remaining: currentDeadline().remainingMs() };
  }

  @Get('need-20')
  need() {
    currentDeadline().ensure(20);
    return { ok: true };
  }

  @Get('events/:eventId/rich')
  rich(@Param('eventId') eventId: string) {
    const log = requestLog();
    log.set({ pg: 'toss', queuePhase: 'purchase', flags: ['seat-map-v2', 'degraded-payment'], orderId: '0b7e7c52-1111-4c2a-9e55-1d2a3b4c5d6e' });
    log.identify({ pid: 'p-123', sessionId: 's-456', accountId: 'a-789' });
    log.dependency('redis', 4);
    log.dependency('redis', 3);
    log.dependency('pg', 1.5);
    this.clock.advance(12);
    return { eventId };
  }

  @Get('soon')
  soon() {
    requestLog().keep();
    return { soon: true };
  }

  @Get('newline')
  newline() {
    requestLog().set({ flags: ['a\n{"level":"fatal","msg":"forged"}'] });
    return { ok: true };
  }

  @Get('log-inside')
  logInside() {
    this.logger.info({ email: 'fan@example.com', card: { paymentKey: 'tgen_20261101abcd', authorization: 'Bearer secret' } }, 'inside');
    return { ok: true };
  }

  @Post('wait-boom')
  async waitBoom(@Body() _body: unknown) {
    slowGate.current.entered();
    await slowGate.current.opened;
    throw new Error('db exploded');
  }

  @Get('wait-boom')
  async waitBoomGet() {
    slowGate.current.entered();
    await slowGate.current.opened;
    throw new Error('db exploded on get');
  }

  @Get('hang')
  async hang() {
    slowGate.current.entered();
    // 끝나지 않는 처리기(끊긴 뒤 응답을 보내지 않는 경우)
    await new Promise(() => {});
  }

  @Get('call-out')
  async callOut(@Query('spend') spend?: string) {
    // 남은 시간을 spend ms만큼 쓴 뒤 외부 제공자를 부른다
    this.clock.advance(Number(spend ?? 0));
    const client = createExternalHttpClient({ provider: 'toss-payments', baseUrl: outbound.baseUrl, timeoutCapMs: 3_000, clock: this.clock });
    const res = await client.request({ method: 'POST', path: '/v1/payments/{paymentKey}/confirm', params: { paymentKey: 'tgen_abc' }, body: '{}' });
    return { status: res.status };
  }

  @Post('entry')
  @LogPolicy({ entry: true })
  entry() {
    return { ok: true };
  }

  @Get('entry-busy')
  @LogPolicy({ entry: true })
  entryBusy() {
    throw new ProblemError({ type: 'server-busy', detail: '잠시 뒤에 다시 시도해 주세요', retryAfterSeconds: 2 });
  }

  @Post('echo')
  echo(@Body() body: unknown) {
    return body;
  }
}

@Module({ controllers: [DemoController] })
export class DemoModule {}

export type LogLine = Record<string, unknown>;

export interface Started {
  svc: Awaited<ReturnType<typeof createService>>;
  clock: FakeClock;
  /** 표준 출력 대신 모은 로그 줄(JSON으로 읽은 것) */
  lines: LogLine[];
  /** 모은 날것의 글(줄바꿈 검사용) */
  raw: string[];
  /** 정규 로그 줄만 */
  requests: () => LogLine[];
  inject: (opts: { method: string; url: string; headers?: Record<string, string>; payload?: string }) => Promise<LightMyRequestResponse>;
  metrics: () => Promise<string>;
}

/** 쓴 글을 모으는 로그 목적지 */
export function collector() {
  const raw: string[] = [];
  const lines: LogLine[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      const text = String(chunk);
      raw.push(text);
      for (const l of text.split('\n')) if (l) lines.push(JSON.parse(l) as LogLine);
      cb();
    },
  });
  return { raw, lines, stream };
}

export async function start(env: Record<string, string> = { PEAKET_ENV: 'ci', PEAKET_LOG_SAMPLE_ONE_IN: '1' }, o: { now?: number; hotPath?: HotPathMetrics } = {}): Promise<Started> {
  const clock = fakeClock({ now: o.now });
  const { raw, lines, stream } = collector();
  const svc = await createService({ name: 'demo-svc', module: DemoModule, env, clock, logDestination: stream, ...(o.hotPath ? { hotPath: o.hotPath } : {}) });
  o.hotPath?.register(svc.metrics.registry);
  return {
    svc,
    clock,
    lines,
    raw,
    requests: () => lines.filter((l) => typeof l.msg === 'string' && l.msg.startsWith('request')),
    inject: (opts) => svc.http.inject(opts as never),
    metrics: async () => (await svc.management.inject({ method: 'GET', url: '/metrics' })).payload,
  };
}

/** Prometheus·OpenMetrics 글 형식에서 이름과 라벨이 맞는 줄의 값(없으면 undefined). exemplar가 붙은 줄(`… 1 # {…}`)도 읽는다 */
export function sample(text: string, name: string, labels: Record<string, string> = {}): number | undefined {
  for (const line of text.split('\n')) {
    if (!line.startsWith(`${name}{`) && !line.startsWith(`${name} `)) continue;
    const m = /^([^{\s]+)(?:\{(.*)\})?\s+(\S+)(?:\s+#\s.*)?$/.exec(line);
    if (!m || m[1] !== name) continue;
    const got = Object.fromEntries([...(m[2] ?? '').matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)].map((x) => [x[1], x[2]]));
    if (Object.entries(labels).every(([k, v]) => got[k] === v)) return Number(m[3]);
  }
  return undefined;
}

// ---- 구매 세션 요청 서명(FND-100). 홀드 경로 계약은 X-Purchase-Seq·X-Purchase-Mac을 요구해 그 처리기에 @PurchaseSigned()가 붙는다 ----

/** 시험용 요청 인증 키(32바이트) */
export const PURCHASE_TEST_KEY = Buffer.alloc(32, 7);
/** 머리 x-purchase-mac에 이 값을 두면 signPurchaseHeaders가 그 요청에 맞게 서명한다 */
export const SIGN = 'sign';

/** 구매 세션 포트 대역: 신원의 세션마다 구매 세션 하나, 일련번호는 메모리 */
export function testPurchaseSessions(key: Buffer = PURCHASE_TEST_KEY): PurchaseSessionPort & { last: Map<string, number> } {
  const last = new Map<string, number>();
  return {
    last,
    async resolve(_request, principal) {
      return { ref: `ps-${principal.sessionId}`, key };
    },
    async advance(ref, seq) {
      if (seq <= (last.get(ref) ?? 0)) return false;
      last.set(ref, seq);
      return true;
    },
  };
}

let purchaseSeq = 0;
/** x-purchase-mac이 SIGN이면 서명을 붙인다. x-purchase-seq가 'next'거나 없으면 늘 새 번호, 숫자가 아니면 그대로 둔다(형식 거절 시험) */
export function signPurchaseHeaders(method: string, url: string, headers: Record<string, string>, payload = '', key: Buffer = PURCHASE_TEST_KEY): Record<string, string> {
  if (headers['x-purchase-mac'] !== SIGN) return headers;
  const raw = headers['x-purchase-seq'];
  const seq = raw === undefined || raw === 'next' ? String((purchaseSeq += 1)) : raw;
  const n = Number(seq);
  const mac = /^[1-9]\d*$/.test(seq) && Number.isSafeInteger(n) ? purchaseMac(key, purchaseMacInput(method, url, n, Buffer.from(payload, 'utf8'))) : 'm';
  return { ...headers, 'x-purchase-seq': seq, 'x-purchase-mac': mac };
}
