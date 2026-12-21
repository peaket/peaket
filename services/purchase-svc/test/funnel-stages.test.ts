// purchase-svc 퍼널 단계 카운터 first_hold·payment_accepted(OPS-140-S4-S2, F-01-11-s4).
// 정본: docs/observability.md §5 '처리량 급감 신호'(480~485행: 지표 funnel_stage_total{event_id, stage}, 다섯 단계를 네 서비스가 낸다).
// 계획: docs/review/plans/F-01-11-s4.md §3.1(FunnelStageSignals: stages·register(registry)·count(eventId, stage), UUID 꼴이 아닌 eventId는 세지 않음),
//       §3.2 표 first_hold·payment_accepted 줄(셀 때·세지 않을 때, 커밋 뒤에 세고 셈은 본 흐름을 바꾸지 않음), §5.4 S2 줄.
// 서비스는 다른 HTTP 시험(snapshot-http·accept-http)과 같은 메모리 조립으로 띄우고, 홀드·결제 접수를 바깥 경계(fastify inject)로 부른다.
// 값은 서비스 레지스트리 긁기 글(registry.metrics())의 funnel_stage_total 줄로 정확한 값까지 본다(없음은 줄이 없음).
// 회차 ID는 UUID 꼴이다(FunnelStageSignals가 UUID 꼴이 아니면 세지 않는다). 그래서 hold-cases.ts의 newEvent() 대신 randomUUID()를 쓴다.
//
// 시험이 정한 연결 자리:
// - AppModule.register의 새 선택지 `funnel`(최상위 키): FunnelStageSignals 하나를 받아 홀드(inventory)와 결제 접수(booking)가 센다.
// - '첫 홀드' 표시: 계획 §3.2는 세션 저장소 포트에 원자적 표시 포트를 더한다고 적고 예로 markFirstHold(eventId, sessionKey): Promise<boolean>을 든다.
//   지금 포트의 recordHold도 첫 홀드 표시 fh를 처음 한 번만 쓰고 그 결과(첫 홀드인가)를 돌려준다. 표시 쓰기 실패 사례의 짝 가짜는
//   실제 메모리 구현(MemoryPurchaseSessionStore)을 감싸 두 표시 쓰기 길(recordHold, markFirstHold)만 좌석 Redis 장애(SeatStoreUnavailable)로 던진다.
//   어느 길로 구현하든 '표시 쓰기가 실패하면 세지 않는다'를 본다. markFirstHold의 이름·인자는 계획의 예를 따른다.
// - 조립: src/start.ts가 `const <이름> = new FunnelStageSignals({ stages: ['first_hold', 'payment_accepted'] ...`를 만들고
//   `<이름>.register(service.metrics.registry)`로 붙이며 AppModule.register에 `funnel` 키로 넘긴다(queue-svc reassess-grpc.test.ts의 소스 경계 검사 꼴).
import 'reflect-metadata';
import { createPublicKey, diffieHellman, generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { createService, fakeClock, FunnelStageSignals, purchaseMac, purchaseMacInput, purchaseRequestKey } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  KEEP_AFTER_SALE_END_MS,
  MemoryPurchaseSessions,
  MemoryPurchaseSessionStore,
  MemorySeatMap,
  MemorySeatStore,
  type PurchaseSessionStore,
  RecordingHoldAttempts,
  RecordingSessionStartedLog,
  SeatStoreUnavailable,
  ServerEcdhKey,
  StoredPurchaseSessions,
} from '../src/modules/inventory/index.js';
import { claimsOf, ISS, newKey, signAdmission } from './admission-fixtures.js';
import { AcceptFakes, okOrder } from './accept-cases.js';
import { account, DAY, SEAT_COUNT, SEAT_DEFS } from './hold-cases.js';
import { ACCOUNT, AMOUNT, CONSENT_VERSION, EVENT, JOURNEY, LOGIN, NOW, OrderFakes, PID, PSID } from './order-cases.js';
import { clientKeyOf } from './session-fixtures.js';

/** 계획 §3.2: purchase-svc가 내는 두 단계(정본 §5 481행의 이름) */
const PURCHASE_STAGES = ['first_hold', 'payment_accepted'] as const;
/** 결제 접수 시험의 다른 회차(UUID 꼴) */
const EVENT_2 = '0190f3a1-7c2e-7c00-8000-0000000000c2';

const quiet = new Writable({
  write: (_c, _e, cb) => cb(),
});

type Service = Awaited<ReturnType<typeof createService>>;
const opened: Service[] = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
});

interface Sample {
  labels: Record<string, string>;
  value: number;
}

/** 서비스 레지스트리 긁기 글에서 funnel_stage_total 표본만(라벨 전부와 값, 라벨 글 차례로 정렬) */
async function funnelSamples(svc: Service): Promise<Sample[]> {
  const out: Sample[] = [];
  for (const line of (await svc.metrics.registry.metrics()).split('\n')) {
    const m = /^funnel_stage_total\{([^}]*)\} (\S+)$/.exec(line);
    if (!m) continue;
    const labels = Object.fromEntries([...m[1]!.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    out.push({ labels, value: Number(m[2]) });
  }
  return out.sort((a, b) => JSON.stringify(a.labels).localeCompare(JSON.stringify(b.labels)));
}

/**
 * 구매 세션 저장소 포트의 짝 가짜: 실제 메모리 구현을 그대로 부르고, '첫 홀드' 표시를 쓰는 길(recordHold의 fh, 계획 §3.2의 markFirstHold)만
 * 좌석 Redis 일시 장애로 던진다(Redis 구현이 내는 오류와 같은 SeatStoreUnavailable)
 */
class FirstHoldMarkFailingStore implements PurchaseSessionStore {
  /** 참이면 표시 쓰기 길이 던지고, 거짓이면 실제 메모리 구현으로 넘긴다 */
  failing = true;
  constructor(private readonly inner: MemoryPurchaseSessionStore & FirstHoldMark) {}
  open: PurchaseSessionStore['open'] = (i) => this.inner.open(i);
  read: PurchaseSessionStore['read'] = (jti) => this.inner.read(jti);
  advance: PurchaseSessionStore['advance'] = (jti, seq) => this.inner.advance(jti, seq);
  markStarted: PurchaseSessionStore['markStarted'] = (jti) => this.inner.markStarted(jti);
  claimSeatBehavior: PurchaseSessionStore['claimSeatBehavior'] = (jti, o) => this.inner.claimSeatBehavior(jti, o);
  end: PurchaseSessionStore['end'] = (jti, o) => this.inner.end(jti, o);
  sweep: PurchaseSessionStore['sweep'] = (jti, o) => this.inner.sweep(jti, o);
  presence: PurchaseSessionStore['presence'] = (jti, eventId, visible, o) => this.inner.presence(jti, eventId, visible, o);
  setPaying: PurchaseSessionStore['setPaying'] = (jti, paying, o) => this.inner.setPaying(jti, paying, o);
  recordHold: PurchaseSessionStore['recordHold'] = async (jti, holdId, seatIds, o, idleUntilMs) => {
    if (this.failing) throw new SeatStoreUnavailable(new Error(`down s:session:{${jti}}`), 'unavailable');
    return this.inner.recordHold(jti, holdId, seatIds, o, idleUntilMs);
  };
  extendSession: PurchaseSessionStore['extendSession'] = (jti, kind, o) => this.inner.extendSession(jti, kind, o);
  async markFirstHold(eventId: string, sessionKey: string): Promise<boolean> {
    if (this.failing) throw new SeatStoreUnavailable(new Error(`down s:session:{${sessionKey}}`), 'unavailable');
    if (!this.inner.markFirstHold) throw new Error('메모리 구매 세션 저장소에 markFirstHold가 없다');
    return this.inner.markFirstHold(eventId, sessionKey);
  }
}

/** 계획 §3.2의 '첫 홀드' 표시 포트(예 이름). 지금 메모리 구현에 없을 수 있어 선택 메서드로 둔다 */
interface FirstHoldMark {
  markFirstHold?(eventId: string, sessionKey: string): Promise<boolean>;
}

interface Fan {
  accountId: string;
  login: string;
  jti: string;
  token: string;
  clientKey: string;
  macKey: Buffer;
}

/**
 * 홀드 무대: 메모리 좌석 저장소·좌석맵 판·실제 구매 세션 저장소(StoredPurchaseSessions + MemoryPurchaseSessionStore)로 AppModule을 띄운다.
 * funnel에 FunnelStageSignals를 넘기고 서비스 레지스트리에 붙인다. failFirstHoldMark면 세션 저장소를 표시 쓰기 실패 짝 가짜로 감싼다
 */
async function holdWorld(o: { failFirstHoldMark?: boolean } = {}) {
  const hNow = Date.parse('2026-12-08T03:00:00.000Z');
  const clock = fakeClock({ now: hNow, monotonic: 50 });
  const inner = new MemorySeatStore(clock);
  const seatMap = new MemorySeatMap();
  const mem = new MemoryPurchaseSessionStore(clock);
  const marks = o.failFirstHoldMark ? new FirstHoldMarkFailingStore(mem) : undefined;
  const store: PurchaseSessionStore = marks ?? mem;
  const admissionKey = newKey('k1');
  const serverPriv = (() => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const j = privateKey.export({ format: 'jwk' }) as Record<string, string>;
    return new ServerEcdhKey({ kty: 'EC', crv: 'P-256', x: j.x!, y: j.y!, d: j.d!, kid: 'ecdh-1' });
  })();
  const serverPub = createPublicKey({ key: serverPriv.publicJwk(), format: 'jwk' });
  const sessions = new StoredPurchaseSessions({ store, ecdh: serverPriv, clock });
  const signals = new FunnelStageSignals({ stages: [...PURCHASE_STAGES] });
  const svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({
      memory: true,
      store: inner,
      seatMap,
      attempts: new RecordingHoldAttempts(),
      sessions,
      admission: { store, startedLog: new RecordingSessionStartedLog(), keys: new Map([['k1', admissionKey.pub]]), issuer: ISS },
      funnel: signals,
    }),
    purchaseSessions: sessions,
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet,
  });
  opened.push(svc);
  expect(signals.register(svc.metrics.registry)).toBe(signals);

  const eventId = randomUUID();
  seatMap.put({ eventId, layoutVersion: '3', seatCount: SEAT_COUNT, perAccountLimit: 4, saleEndsAtMs: hNow + DAY }, SEAT_DEFS);
  await inner.openSale({ eventId, seatCount: SEAT_COUNT, keepUntilMs: hNow + DAY + KEEP_AFTER_SALE_END_MS });

  const identity = (f: Fan): Record<string, string> => ({ 'x-user-id': f.accountId, 'x-session-id': f.login, 'x-user-aud': 'fan', 'x-user-scope': 'ticket:buy' });

  /** 입장 토큰을 받은 팬이 좌석 스냅샷(입장 토큰 첫 사용)으로 구매 세션을 연다 */
  const fan = async (k: number): Promise<Fan> => {
    const jti = randomUUID();
    const accountId = account(k);
    const login = `ls-${eventId}-${k}`;
    const token = signAdmission(admissionKey, claimsOf({ nowMs: clock.now(), jti, accountId, loginSessionId: login, eventId }));
    const client = clientKeyOf();
    const macKey = Buffer.from(purchaseRequestKey(diffieHellman({ privateKey: client.privateKey, publicKey: serverPub }), jti));
    const f = { accountId, login, jti, token, clientKey: client.text, macKey };
    const r = await svc.http.inject({
      method: 'GET',
      url: `/v1/events/${eventId}/seatmap-snapshot`,
      headers: { ...identity(f), 'x-admission-token': token, 'x-client-ephemeral-key': client.text },
    });
    expect(r.statusCode).toBe(200);
    return f;
  };

  let seq = 0;
  /** 서명한 좌석 홀드 POST /v1/events/{eventId}/holds */
  const hold = (f: Fan, seatIds: string[]) => {
    const url = `/v1/events/${eventId}/holds`;
    const payload = JSON.stringify({ seatIds });
    const n = ++seq;
    return svc.http.inject({
      method: 'POST',
      url,
      headers: {
        ...identity(f),
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
        'x-admission-token': f.token,
        'x-purchase-seq': String(n),
        'x-purchase-mac': purchaseMac(f.macKey, purchaseMacInput('POST', url, n, Buffer.from(payload, 'utf8'))),
      },
      payload,
    });
  };
  return { svc, eventId, fan, hold, marks, samples: () => funnelSamples(svc) };
}

/**
 * 결제 접수 무대: accept-http.test.ts와 같은 메모리 조립(inventory memory + booking 조립 값, 결제 접수 포트는 accept-cases.ts의 타입 있는 가짜).
 * 접수 트랜잭션의 결과(ACCEPTED·REPLAYED·STALE)는 그 포트 가짜의 outcome으로 고른다
 */
async function acceptWorld() {
  const KEY = Buffer.alloc(32, 9);
  const clock = fakeClock({ now: NOW });
  const orders = new OrderFakes(clock);
  const fx = new AcceptFakes();
  const sessions = new MemoryPurchaseSessions();
  sessions.open({ sessionId: PSID, accountId: ACCOUNT, eventId: EVENT, journeyId: JOURNEY, loginSessionId: LOGIN, key: KEY });
  const signals = new FunnelStageSignals({ stages: [...PURCHASE_STAGES] });
  const svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({
      memory: true,
      sessions,
      booking: { ...orders.ports(), sessions: fx.sessions, ...fx.bookingPorts(), consentVersion: CONSENT_VERSION, clock },
      funnel: signals,
    }),
    purchaseSessions: sessions,
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet,
  });
  opened.push(svc);
  expect(signals.register(svc.metrics.registry)).toBe(signals);

  let seq = 0;
  /** 서명한 결제 접수 POST /v1/orders/{orderId}/payment-acceptance(토스 본문, 요청마다 새 멱등 키) */
  const accept = (orderId: string = okOrder().orderId) => {
    const url = `/v1/orders/${orderId}/payment-acceptance`;
    const payload = JSON.stringify({ pg: 'TOSS', paymentKey: 'tgen_funnel_s2', amount: AMOUNT });
    const n = ++seq;
    return svc.http.inject({
      method: 'POST',
      url,
      headers: {
        'x-user-id': ACCOUNT,
        'x-session-id': LOGIN,
        'x-user-aud': 'fan',
        'x-user-scope': 'ticket:buy',
        'x-user-pid': PID,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
        'x-purchase-seq': String(n),
        'x-purchase-mac': purchaseMac(KEY, purchaseMacInput('POST', url, n, Buffer.from(payload, 'utf8'))),
      },
      payload,
    });
  };
  return { svc, fx, accept, samples: () => funnelSamples(svc) };
}

describe('OPS-140-S4-S2 first_hold: 구매 세션의 첫 HELD', () => {
  test('OPS-140-S4-S2 ① 구매 세션의 첫 HELD에 funnel_stage_total{event_id=<회차>, stage="first_hold"}가 1이 되고, 라벨은 event_id·stage 둘뿐이다', async () => {
    const w = await holdWorld();
    const a = await w.fan(1);
    expect(await w.samples()).toEqual([]);
    const r = await w.hold(a, ['A01', 'A02']);
    expect(r.statusCode).toBe(201);
    expect(await w.samples()).toEqual([{ labels: { event_id: w.eventId, stage: 'first_hold' }, value: 1 }]);
  });

  test('OPS-140-S4-S2 ② 같은 구매 세션의 둘째 HELD는 세지 않아 1 그대로다', async () => {
    const w = await holdWorld();
    const a = await w.fan(1);
    expect((await w.hold(a, ['A01'])).statusCode).toBe(201);
    expect((await w.hold(a, ['B03'])).statusCode).toBe(201);
    expect(await w.samples()).toEqual([{ labels: { event_id: w.eventId, stage: 'first_hold' }, value: 1 }]);
  });

  test('OPS-140-S4-S2 ③ 실패(충돌 409) 홀드는 세지 않고 첫 홀드를 가져가지 않는다: 그 세션(다른 구매 세션)의 뒤 첫 HELD가 1 더해 2가 된다', async () => {
    const w = await holdWorld();
    const a = await w.fan(1);
    const b = await w.fan(2);
    expect((await w.hold(a, ['A01'])).statusCode).toBe(201);
    // b가 a의 좌석을 잡으려다 충돌로 실패한다
    expect((await w.hold(b, ['A01'])).statusCode).toBe(409);
    expect(await w.samples()).toEqual([{ labels: { event_id: w.eventId, stage: 'first_hold' }, value: 1 }]);
    // b의 첫 HELD(다른 구매 세션)는 1 더한다
    expect((await w.hold(b, ['A05'])).statusCode).toBe(201);
    expect(await w.samples()).toEqual([{ labels: { event_id: w.eventId, stage: 'first_hold' }, value: 2 }]);
  });

  test('OPS-140-S4-S2 ④ 서로 다른 구매 세션 셋의 첫 HELD는 각각 센다(3), 각 세션의 둘째 HELD는 더하지 않는다', async () => {
    const w = await holdWorld();
    const fans = [await w.fan(1), await w.fan(2), await w.fan(3)];
    const firsts = ['A01', 'A03', 'A05'];
    const seconds = ['B01', 'B03', 'B05'];
    for (const [i, f] of fans.entries()) expect((await w.hold(f, [firsts[i]!])).statusCode).toBe(201);
    for (const [i, f] of fans.entries()) expect((await w.hold(f, [seconds[i]!])).statusCode).toBe(201);
    expect(await w.samples()).toEqual([{ labels: { event_id: w.eventId, stage: 'first_hold' }, value: 3 }]);
  });

  test("OPS-140-S4-S2 ⑤ '첫 홀드' 표시 쓰기가 실패(좌석 Redis 장애)하면 홀드는 201로 성공하지만 세지 않는다: funnel_stage_total 줄이 없고, 표시가 되는 다른 세션의 첫 HELD만 1이다", async () => {
    const w = await holdWorld({ failFirstHoldMark: true });
    const a = await w.fan(1);
    const r = await w.hold(a, ['A01']);
    expect(r.statusCode).toBe(201);
    expect((JSON.parse(r.payload) as { seatIds: string[] }).seatIds).toEqual(['A01']);
    expect(await w.samples()).toEqual([]);
    // 짝 대조: 표시 쓰기가 다시 되면 다른 구매 세션의 첫 HELD는 센다(실패한 세션 몫은 더해지지 않아 1이다)
    w.marks!.failing = false;
    const b = await w.fan(2);
    expect((await w.hold(b, ['A05'])).statusCode).toBe(201);
    expect(await w.samples()).toEqual([{ labels: { event_id: w.eventId, stage: 'first_hold' }, value: 1 }]);
  });
});

describe('OPS-140-S4-S2 payment_accepted: 결제 접수의 새 전이', () => {
  test('OPS-140-S4-S2 ⑥ 결제 시도가 ACCEPTED로 새로 바뀐 접수(202)에 funnel_stage_total{event_id=<주문의 회차>, stage="payment_accepted"}가 1이다', async () => {
    const w = await acceptWorld();
    expect(await w.samples()).toEqual([]);
    const r = await w.accept();
    expect(r.statusCode).toBe(202);
    expect(w.fx.accepted).toHaveLength(1);
    expect(await w.samples()).toEqual([{ labels: { event_id: EVENT, stage: 'payment_accepted' }, value: 1 }]);
  });

  test('OPS-140-S4-S2 ⑦ 같은 요청의 되풀이(트랜잭션 안 재생 REPLAYED, 커밋된 멱등 기록 COMMITTED)는 202여도 세지 않는다', async () => {
    const w = await acceptWorld();
    expect((await w.accept()).statusCode).toBe(202);
    w.fx.outcome = { status: 'REPLAYED' };
    expect((await w.accept()).statusCode).toBe(202);
    w.fx.committed = { status: 'COMMITTED', orderId: okOrder().orderId };
    expect((await w.accept()).statusCode).toBe(202);
    expect(await w.samples()).toEqual([{ labels: { event_id: EVENT, stage: 'payment_accepted' }, value: 1 }]);
  });

  test('OPS-140-S4-S2 ⑧ STALE(주문 상태·시도 SUPERSEDED·EXPIRED)와 트랜잭션 실패는 세지 않는다: funnel_stage_total 줄이 없고, 뒤의 새 전이 하나만 1이다', async () => {
    const w = await acceptWorld();
    w.fx.outcome = { status: 'STALE', reason: 'ORDER_STATE', current: 'AUTHENTICATED' };
    expect((await w.accept()).statusCode).toBe(409);
    w.fx.outcome = { status: 'STALE', reason: 'ORDER_STATE', current: 'EXPIRED' };
    expect((await w.accept()).statusCode).toBe(409);
    w.fx.outcome = { status: 'STALE', reason: 'ATTEMPT_GONE', current: 'SUPERSEDED' };
    expect((await w.accept()).statusCode).toBe(409);
    w.fx.outcome = { status: 'STALE', reason: 'ATTEMPT_GONE', current: 'EXPIRED' };
    expect((await w.accept()).statusCode).toBe(409);
    w.fx.outcome = new Error('트랜잭션 실패(시험)');
    expect((await w.accept()).statusCode).toBe(500);
    expect(w.fx.accepted).toHaveLength(5);
    expect(await w.samples()).toEqual([]);
    // 짝 대조: 같은 무대에서 새 전이(ACCEPTED)는 센다(앞의 다섯은 더해지지 않아 1이다)
    w.fx.outcome = { status: 'ACCEPTED' };
    expect((await w.accept()).statusCode).toBe(202);
    expect(await w.samples()).toEqual([{ labels: { event_id: EVENT, stage: 'payment_accepted' }, value: 1 }]);
  });

  test('OPS-140-S4-S2 ⑨ 회차가 다른 주문의 새 접수는 그 회차 시계열에 따로 센다', async () => {
    const w = await acceptWorld();
    expect((await w.accept()).statusCode).toBe(202);
    w.fx.order = okOrder({ eventId: EVENT_2 });
    expect((await w.accept()).statusCode).toBe(202);
    expect((await w.accept()).statusCode).toBe(202);
    expect(await w.samples()).toEqual([
      { labels: { event_id: EVENT, stage: 'payment_accepted' }, value: 1 },
      { labels: { event_id: EVENT_2, stage: 'payment_accepted' }, value: 2 },
    ]);
  });
});

describe('OPS-140-S4-S2 조립', () => {
  test('OPS-140-S4-S2 ⑩ src/start.ts가 purchase-svc 두 단계의 FunnelStageSignals를 만들어 서비스 레지스트리에 붙이고 AppModule.register에 funnel로 넘긴다', () => {
    const src = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8');
    const code = src
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    const made = /const (\w+) = new FunnelStageSignals\(\{\s*stages:\s*\[\s*'first_hold',\s*'payment_accepted'\s*\]/.exec(code);
    expect(made, "const <이름> = new FunnelStageSignals({ stages: ['first_hold', 'payment_accepted'] ...").not.toBeNull();
    const name = made![1]!;
    expect(code).toMatch(new RegExp(`\\b${name}\\.register\\(service\\.metrics\\.registry\\)`));
    // AppModule.register( … ) 인자 글(괄호 짝을 세어 자른다) 안에 funnel 키가 그 이름을 넘긴다
    const at = code.indexOf('AppModule.register(');
    expect(at).toBeGreaterThanOrEqual(0);
    let depth = 0;
    let end = at + 'AppModule.register'.length;
    for (; end < code.length; end++) {
      if (code[end] === '(') depth++;
      else if (code[end] === ')' && --depth === 0) break;
    }
    const args = code.slice(at, end + 1);
    const passed = name === 'funnel' ? /\bfunnel\s*(?:[,}\n]|:\s*funnel\b)/ : new RegExp(`\\bfunnel:\\s*${name}\\b`);
    expect(args).toMatch(passed);
  });
});
