// 시뮬레이터 HTTP 경로. 토스페이먼츠 모양 API(승인·조회·주문 ID 조회·취소), 포트원 V2 모양 API(`/payments/...`, BUILD_ORDER HOT-140),
// 포트원 플랫폼(파트너 정산) 모양 API(`/platform/...`, F-07-7 I-08 (b), portone-platform.ts), 토스 지급대행 모양 API(`/v2/sellers`·`/v2/payouts`, toss-payout.ts)와 시험용 제어 API(/sim/*).
// 토스 모양·제어 API는 시험 키 기본 인증(`Authorization: Basic base64(키 + ':')`), 포트원 모양은 `Authorization: PortOne 키`가 있어야 한다(ASVS v5.0.0-8.2.1). 요청 로그는 남기지 않는다(16.2.5).
// 매표소 단말기 결제(`/v1/onsite/payments`, ADR-0648)는 토스 모양 쪽에 있고 같은 원장을 쓴다: 조회·취소·거래 조회는 다른 결제와 같은 경로다.
// 정본: docs/features/payment.md §2.1(토스·포트원 모양, 매표소 단말기)·§6(가상계좌), docs/features/settlement.md §3·§5.3(플랫폼). main.ts가 이 앱을 연다.
import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ONSITE_KEY_PREFIX, OPS, ORDER_ID, PgSimulatorEngine, PORTONE_IDEMPOTENCY_RETENTION_MS, SIM_PAY_METHODS, type Fault, type OnsiteStartCommand, type OnsiteTap, type SeedTransaction, type SimInstrument, type SimResponse } from './engine.js';
import type { SimShipment } from './escrow.js';
import { parseLatencySpec, type LatencySpec } from './latency.js';
import { defaultPortoneWebhookSecret, parsePortoneIdempotencyKey, portoneAuthenticateResponse, type PortoneChannelTable, portoneCancelResponse, portoneConfirmResponse, portoneQueryResponse, PORTONE_STORE_ID, portoneTransactionView, portoneWebhookEvents } from './portone-shape.js';
import { PLATFORM_TEMPLATES, PortonePlatformSim, type PlatformAccountTransfer, type PlatformFaultMode, type PlatformPartnerSettlement, type PlatformPayout, type PlatformTemplate } from './portone-platform.js';
import { systemClock, type SimClock } from './time.js';
import { TOSS_SELLER_STATUSES, TossPayoutSim, type TossSeller } from './toss-payout.js';

export interface SimulatorAppOptions {
  /** sim_sk_로 시작하는 시험 키 */
  secretKey: string;
  clock?: SimClock;
  sleep?: (ms: number) => Promise<void>;
  /** 지연 난수의 시드(없으면 Math.random) */
  seed?: number;
  confirmLatency?: LatencySpec;
  /** 포트원 모양 웹훅 서명 시크릿(whsec_ + base64). 없으면 시험 키에서 만든다 */
  portoneWebhookSecret?: string;
  /** 포트원 채널 표(채널 키 → 하위 결제사, BUILD_ORDER PRF-203). 제어 API PUT /sim/portone/channels로 바꾼다. 표에 없는 키는 SIMULATOR다 */
  portoneChannels?: Readonly<Record<string, string>>;
  /** 토스 지급대행 본문을 여닫는 보안 키(32바이트). 없으면 지급대행 경로를 열지 않는다 */
  tossPayoutSecurityKey?: Buffer;
}

export type SimulatorApp = FastifyInstance;

/** 포트원 채널 키와 하위 결제사 값(시뮬레이터가 받는 모양, BUILD_ORDER PRF-203) */
const CHANNEL_KEY = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,100}$' } as const;
const PG_PROVIDER = { type: 'string', pattern: '^[A-Z][A-Z0-9_]{1,39}$' } as const;
const PAYMENT_ID_PARAM = { type: 'object', required: ['paymentId'], properties: { paymentId: { type: 'string', minLength: 1, maxLength: 200 } } } as const;

const KEY_PARAM = { type: 'object', required: ['paymentKey'], properties: { paymentKey: { type: 'string', minLength: 1, maxLength: 200 } } } as const;
const IDEM_HEADER = { type: 'object', properties: { 'idempotency-key': { type: 'string', minLength: 1, maxLength: 300 } } } as const;
const AMOUNT = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const;
/** 가상계좌 환불 계좌(토스 refundReceiveAccount: 은행 코드·숫자만 20자·예금주 60자, 공식 문서 2026-11-19 확인). 저장하지 않는다(BUILD_ORDER GAT-090) */
const REFUND_RECEIVE_ACCOUNT = {
  type: 'object',
  required: ['bank', 'accountNumber', 'holderName'],
  additionalProperties: false,
  properties: { bank: { type: 'string', minLength: 1, maxLength: 40 }, accountNumber: { type: 'string', pattern: '^[0-9]{1,20}$' }, holderName: { type: 'string', minLength: 1, maxLength: 60 } },
} as const;
/** 포트원 refundAccount(CancelPaymentBodyRefundAccount의 bank·number·holderName) */
const PORTONE_REFUND_ACCOUNT = {
  type: 'object',
  required: ['bank', 'number', 'holderName'],
  additionalProperties: false,
  properties: { bank: { type: 'string', minLength: 1, maxLength: 40 }, number: { type: 'string', pattern: '^[0-9]{1,20}$' }, holderName: { type: 'string', minLength: 1, maxLength: 60 }, holderPhoneNumber: { type: 'string', maxLength: 20 } },
} as const;
const ORDER = { type: 'string', pattern: '^[A-Za-z0-9_-]{6,64}$' } as const;
/** 결제창 인증이 받는 시험 결제 수단(BUILD_ORDER HOT-145) */
const INSTRUMENT = {
  method: { type: 'string', enum: SIM_PAY_METHODS },
  card: {
    type: ['object', 'null'],
    required: ['number'],
    additionalProperties: false,
    properties: { number: { type: 'string', minLength: 1, maxLength: 20 }, issuerCode: { type: ['string', 'null'], maxLength: 40 }, cardType: { type: 'string', maxLength: 10 }, bin: { type: ['string', 'null'], maxLength: 8 } },
  },
} as const;

/** 구매자가 결제대금예치를 고른 상품(ADR-0632) */
const ESCROW_PRODUCTS = {
  type: 'array',
  minItems: 1,
  maxItems: 100,
  items: { type: 'object', required: ['id', 'name', 'quantity'], properties: { id: { type: 'string', minLength: 1, maxLength: 200 }, name: { type: 'string', maxLength: 200 }, quantity: { type: 'integer', minimum: 1 } } },
} as const;
const SHIPMENT = {
  type: 'object',
  additionalProperties: false,
  properties: { carrierCode: { type: 'string', minLength: 1, maxLength: 20 }, trackingNumber: { type: 'string', pattern: '^[0-9A-Za-z-]{1,40}$' }, shippedAt: { type: 'string', maxLength: 40 } },
} as const;
const ID_PARAM = { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 64 } } } as const;

/** 포트원 채널 표를 담는 칸. 제어 API가 표를 통째로 바꾸면 결제 조회 경로가 새 표를 본다 */
interface PortoneChannelState {
  table: PortoneChannelTable;
}

const pathOf = (req: Pick<FastifyRequest, 'url'>): string => req.url.split('?')[0] ?? '';
const isPortone = (req: FastifyRequest): boolean => req.url.startsWith('/payments/') || req.url.startsWith('/payments-by-cursor') || PortonePlatformSim.owns(pathOf(req));

/** 응답 유실: 응답을 쓰지 않고 연결을 끊는다(어댑터에서는 결과 모름) */
function dropConnection(req: FastifyRequest, reply: FastifyReply): void {
  reply.hijack();
  req.raw.socket?.destroy();
}

function send(req: FastifyRequest, reply: FastifyReply, r: SimResponse) {
  if (r.drop) return dropConnection(req, reply);
  return reply.code(r.status).send(r.body);
}

const idemOf = (req: FastifyRequest) => (req.headers['idempotency-key'] as string | undefined) ?? undefined;

/** 시뮬레이터 앱을 조립한다. 인증·오류 응답을 먼저 걸고, 결제사 모양 경로와 시험용 제어 경로를 차례로 붙인다 */
export function buildSimulatorApp(o: SimulatorAppOptions): SimulatorApp {
  const engine = new PgSimulatorEngine({ clock: o.clock, sleep: o.sleep, seed: o.seed, confirmLatency: o.confirmLatency });
  const portoneWebhookSecret = o.portoneWebhookSecret ?? defaultPortoneWebhookSecret(o.secretKey);
  const portoneChannels: PortoneChannelState = { table: new Map(Object.entries(o.portoneChannels ?? {})) };
  const app = Fastify({ logger: false });
  const platform = new PortonePlatformSim();

  requireSecretKey(app, o.secretKey);
  answerErrors(app);

  registerTossRoutes(app, engine);
  registerEscrowRoutes(app, engine);
  registerOnsiteRoutes(app, engine);
  registerPortoneRoutes(app, engine, portoneChannels);
  registerPlatformRoutes(app, platform);
  const tossPayout = o.tossPayoutSecurityKey && new TossPayoutSim({ securityKey: o.tossPayoutSecurityKey, clock: o.clock ?? systemClock });
  if (tossPayout) registerTossPayoutRoutes(app, tossPayout);

  registerPlatformControls(app, platform);
  registerPaymentWindowControls(app, engine, portoneChannels, portoneWebhookSecret);
  registerFaultControls(app, engine);
  registerWebhookControls(app, engine);
  registerDepositControls(app, engine);
  registerOnsiteControls(app, engine);
  app.post('/sim/reset', async (_req, reply) => {
    engine.reset();
    platform.reset();
    tossPayout?.reset();
    return reply.code(204).send();
  });

  return app;
}

/** 모든 경로가 시험 키를 요구한다. 포트원 모양은 PortOne 머리, 그 밖은 기본 인증이다 */
function requireSecretKey(app: SimulatorApp, secretKey: string): void {
  const expected = Buffer.from(`Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`);
  const expectedPortone = Buffer.from(`PortOne ${secretKey}`);
  app.addHook('onRequest', async (req, reply) => {
    const got = Buffer.from(req.headers.authorization ?? '');
    const portone = isPortone(req);
    const want = portone ? expectedPortone : expected;
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      return reply.code(401).send(portone ? { type: 'UNAUTHORIZED', message: '인증되지 않은 키입니다' } : { code: 'UNAUTHORIZED_KEY', message: '인증되지 않은 키입니다' });
    }
  });
}

function answerErrors(app: SimulatorApp): void {
  // 검증 오류·4xx는 두 모양 모두 400으로, 그 밖의 오류는 토스 500·포트원 502로 답한다(어댑터가 재시도 여부를 가른다)
  app.setErrorHandler((e: { validation?: unknown; statusCode?: number }, req, reply) => {
    const portone = isPortone(req);
    if (e.validation || (e.statusCode !== undefined && e.statusCode >= 400 && e.statusCode < 500)) {
      return reply.code(400).send(portone ? { type: 'INVALID_REQUEST', message: '요청이 틀렸습니다' } : { code: 'INVALID_REQUEST', message: '요청이 틀렸습니다' });
    }
    if (portone) return reply.code(502).send({ type: 'PG_PROVIDER', message: '시뮬레이터 내부 오류입니다' });
    return reply.code(500).send({ code: 'FAILED_INTERNAL_SYSTEM_PROCESSING', message: '시뮬레이터 내부 오류입니다' });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ code: 'NOT_FOUND', message: '없는 경로입니다' }));
}

// ---- 결제사 모양 API ----
function registerTossRoutes(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.post<{ Body: { paymentKey: string; orderId: string; amount: number } }>(
    '/v1/payments/confirm',
    {
      schema: {
        headers: IDEM_HEADER,
        body: { type: 'object', required: ['paymentKey', 'orderId', 'amount'], additionalProperties: false, properties: { paymentKey: KEY_PARAM.properties.paymentKey, orderId: ORDER, amount: AMOUNT } },
      },
    },
    async (req, reply) => send(req, reply, await engine.confirm(req.body, idemOf(req))),
  );
  app.get<{ Params: { paymentKey: string } }>('/v1/payments/:paymentKey', { schema: { params: KEY_PARAM } }, async (req, reply) =>
    send(req, reply, await engine.query(req.params.paymentKey)),
  );
  app.get<{ Params: { orderId: string } }>(
    '/v1/payments/orders/:orderId',
    { schema: { params: { type: 'object', required: ['orderId'], properties: { orderId: ORDER } } } },
    async (req, reply) => send(req, reply, await engine.queryByOrder(req.params.orderId)),
  );
  app.post<{ Params: { paymentKey: string }; Body: { cancelReason: string; cancelAmount?: number; refundReceiveAccount?: { bank: string; accountNumber: string; holderName: string } } }>(
    '/v1/payments/:paymentKey/cancel',
    {
      schema: {
        params: KEY_PARAM,
        headers: IDEM_HEADER,
        body: {
          type: 'object',
          required: ['cancelReason'],
          additionalProperties: false,
          properties: { cancelReason: { type: 'string', minLength: 1, maxLength: 200 }, cancelAmount: AMOUNT, refundReceiveAccount: REFUND_RECEIVE_ACCOUNT },
        },
      },
    },
    async (req, reply) => {
      const { refundReceiveAccount, ...rest } = req.body;
      return send(req, reply, await engine.cancel(req.params.paymentKey, { ...rest, ...(refundReceiveAccount === undefined ? {} : { refundAccount: refundReceiveAccount }) }, idemOf(req)));
    },
  );

  // 거래 조회(대사, BUILD_ORDER HOT-153)
  app.get<{ Querystring: { startDate: string; endDate: string; startingAfter?: string; limit?: number } }>(
    '/v1/transactions',
    { schema: { querystring: { type: 'object', required: ['startDate', 'endDate'], additionalProperties: false, properties: { startDate: { type: 'string', maxLength: 40 }, endDate: { type: 'string', maxLength: 40 }, startingAfter: { type: 'string', maxLength: 200 }, limit: { type: 'integer', minimum: 1, maximum: 10_000 } } } } },
    async (req) => engine.transactions({ startDate: req.query.startDate, endDate: req.query.endDate, limit: req.query.limit ?? 100, ...(req.query.startingAfter === undefined ? {} : { startingAfter: req.query.startingAfter }) }),
  );
}

// ---- 결제대금예치(토스 v2 모양, ADR-0632) ----
function registerEscrowRoutes(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.get<{ Params: { id: string } }>('/v2/escrows/:id', { schema: { params: ID_PARAM } }, async (req, reply) => send(req, reply, engine.escrow(req.params.id)));
  app.post<{ Body: { targetId: string; shipment: SimShipment } }>(
    '/v2/deliveries',
    {
      schema: {
        headers: IDEM_HEADER,
        body: {
          type: 'object',
          required: ['targetType', 'targetId', 'deliveryMethod', 'shipment'],
          additionalProperties: false,
          properties: { targetType: { const: 'ESCROW_PRODUCT' }, targetId: ID_PARAM.properties.id, deliveryMethod: { const: 'SHIPMENT' }, shipment: { ...SHIPMENT, required: ['carrierCode', 'trackingNumber', 'shippedAt'] } },
        },
      },
    },
    async (req, reply) => send(req, reply, engine.registerDelivery(req.body.targetId, req.body.shipment)),
  );
  app.get<{ Params: { id: string } }>('/v2/deliveries/:id', { schema: { params: ID_PARAM } }, async (req, reply) => send(req, reply, engine.delivery(req.params.id)));
  app.post<{ Params: { id: string }; Body: { shipment: Partial<SimShipment> } }>(
    '/v2/deliveries/:id',
    { schema: { params: ID_PARAM, headers: IDEM_HEADER, body: { type: 'object', required: ['deliveryMethod', 'shipment'], additionalProperties: false, properties: { deliveryMethod: { const: 'SHIPMENT' }, shipment: SHIPMENT } } } },
    async (req, reply) => send(req, reply, engine.delivery(req.params.id, req.body.shipment)),
  );
  app.post<{ Params: { paymentKey: string; event: 'delivered' | 'confirmed' | 'cancel-requested' } }>(
    '/sim/escrows/:paymentKey/:event',
    { schema: { params: { type: 'object', required: ['paymentKey', 'event'], properties: { ...KEY_PARAM.properties, event: { type: 'string', enum: ['delivered', 'confirmed', 'cancel-requested'] } } } } },
    async (req, reply) => send(req, reply, engine.controlEscrow(req.params.paymentKey, req.params.event)),
  );
}

// ---- 매표소 단말기 결제(ADR-0648). 실제 단말기 계약이 없어 경로와 칸은 이 저장소가 정했다 [가정] ----
const ONSITE_KEY = { type: 'string', pattern: `^${ONSITE_KEY_PREFIX}[A-Za-z0-9_-]{6,64}$` } as const;
const ONSITE_KEY_PARAM = { type: 'object', required: ['paymentKey'], properties: { paymentKey: ONSITE_KEY } } as const;
const TERMINAL_ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' } as const;

function registerOnsiteRoutes(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.post<{ Body: OnsiteStartCommand }>(
    '/v1/onsite/payments',
    {
      schema: {
        body: {
          type: 'object',
          required: ['paymentKey', 'orderId', 'amount', 'orderName', 'terminalId'],
          additionalProperties: false,
          properties: { paymentKey: ONSITE_KEY, orderId: ORDER, amount: AMOUNT, orderName: { type: 'string', minLength: 1, maxLength: 100 }, terminalId: TERMINAL_ID },
        },
      },
    },
    async (req, reply) => send(req, reply, await engine.startOnsite(req.body)),
  );
  app.post<{ Params: { paymentKey: string } }>('/v1/onsite/payments/:paymentKey/stop', { schema: { params: ONSITE_KEY_PARAM } }, async (req, reply) => send(req, reply, await engine.stopOnsite(req.params.paymentKey)));
}

// ---- 포트원 V2 모양 API(같은 원장, 같은 장애 넣기, BUILD_ORDER HOT-140) ----
const portoneIdemOf = (req: FastifyRequest, reply: FastifyReply): string | undefined | 'BAD' => {
  const key = parsePortoneIdempotencyKey(req.headers['idempotency-key']);
  if (key !== null) return key;
  void reply.code(400).send({ type: 'INVALID_REQUEST', message: '멱등키 형식이 틀렸습니다' });
  return 'BAD';
};
const orderIdOf = (paymentId: string) => (paymentId.startsWith('pay-') ? paymentId.slice(4) : paymentId);
/** 상점 ID를 생략하면 인증 정보의 상점이다. 다르면 없는 결제와 같은 답이다(잘못된 상점 설정은 기록 없음과 가려지지 않는다) */
const wrongStore = (storeId: string | undefined, reply: FastifyReply): boolean => {
  if (storeId === undefined || storeId === PORTONE_STORE_ID) return false;
  void reply.code(404).send({ type: 'PAYMENT_NOT_FOUND', message: '결제를 찾을 수 없습니다' });
  return true;
};

function registerPortoneRoutes(app: SimulatorApp, engine: PgSimulatorEngine, channels: PortoneChannelState): void {
  app.post<{ Params: { paymentId: string }; Body: { paymentToken: string; totalAmount: number; currency: string; isTest?: boolean; storeId?: string; txId?: string } }>(
    '/payments/:paymentId/confirm',
    {
      schema: {
        params: PAYMENT_ID_PARAM,
        body: {
          type: 'object',
          required: ['paymentToken', 'totalAmount', 'currency'],
          additionalProperties: false,
          properties: { paymentToken: { type: 'string', minLength: 1, maxLength: 200 }, totalAmount: AMOUNT, currency: { type: 'string', minLength: 1, maxLength: 8 }, isTest: { type: 'boolean' }, storeId: { type: 'string', maxLength: 200 }, txId: { type: 'string', maxLength: 200 } },
        },
      },
    },
    async (req, reply) => {
      const idem = portoneIdemOf(req, reply);
      if (idem === 'BAD' || wrongStore(req.body.storeId, reply)) return reply;
      // 시뮬레이터는 시험 채널이다: KRW와 시험 결제만 받는다
      if (req.body.currency !== 'KRW' || req.body.isTest === false) return reply.code(409).send({ type: 'INFORMATION_MISMATCH', message: '결제 정보가 다릅니다' });
      const c = { paymentKey: req.params.paymentId, orderId: orderIdOf(req.params.paymentId), amount: req.body.totalAmount };
      return send(req, reply, portoneConfirmResponse(await engine.confirm(c, idem, { retentionMs: PORTONE_IDEMPOTENCY_RETENTION_MS, token: req.body.paymentToken, ...(req.body.txId === undefined ? {} : { txId: req.body.txId }) })));
    },
  );
  app.get<{ Params: { paymentId: string }; Querystring: { storeId?: string } }>(
    '/payments/:paymentId',
    { schema: { params: PAYMENT_ID_PARAM, querystring: { type: 'object', additionalProperties: false, properties: { storeId: { type: 'string', maxLength: 200 } } } } },
    async (req, reply) => (wrongStore(req.query.storeId, reply) ? reply : send(req, reply, portoneQueryResponse(await engine.query(req.params.paymentId), channels.table))),
  );
  app.post<{ Params: { paymentId: string }; Body: { reason: string; amount?: number; currentCancellableAmount?: number; storeId?: string; refundAccount?: { bank: string; number: string; holderName: string } } }>(
    '/payments/:paymentId/cancel',
    {
      schema: {
        params: PAYMENT_ID_PARAM,
        body: {
          type: 'object',
          required: ['reason'],
          additionalProperties: false,
          properties: {
            reason: { type: 'string', minLength: 1, maxLength: 200 },
            amount: AMOUNT,
            currentCancellableAmount: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            storeId: { type: 'string', maxLength: 200 },
            refundAccount: PORTONE_REFUND_ACCOUNT,
          },
        },
      },
    },
    async (req, reply) => {
      const idem = portoneIdemOf(req, reply);
      if (idem === 'BAD' || wrongStore(req.body.storeId, reply)) return reply;
      const ra = req.body.refundAccount;
      const body = {
        cancelReason: req.body.reason,
        ...(req.body.amount === undefined ? {} : { cancelAmount: req.body.amount }),
        ...(ra === undefined ? {} : { refundAccount: { bank: ra.bank, accountNumber: ra.number, holderName: ra.holderName } }),
      };
      const options = { retentionMs: PORTONE_IDEMPOTENCY_RETENTION_MS, ...(req.body.currentCancellableAmount === undefined ? {} : { currentCancellableAmount: req.body.currentCancellableAmount }) };
      return send(req, reply, portoneCancelResponse(await engine.cancel(req.params.paymentId, body, idem, options)));
    },
  );

  // 포트원 결제 대용량 다건 조회(대사, BUILD_ORDER HOT-153). 다른 상점이면 빈 답이다(응답이 목록이라 404를 쓰지 않는다)
  app.get<{ Querystring: { storeId?: string; from: string; until: string; cursor?: string; size?: number } }>(
    '/payments-by-cursor',
    { schema: { querystring: { type: 'object', required: ['from', 'until'], additionalProperties: false, properties: { storeId: { type: 'string', maxLength: 200 }, from: { type: 'string', maxLength: 40 }, until: { type: 'string', maxLength: 40 }, cursor: { type: 'string', maxLength: 40 }, size: { type: 'integer', minimum: 1, maximum: 10_000 } } } } },
    async (req) => {
      if (req.query.storeId !== undefined && req.query.storeId !== PORTONE_STORE_ID) return { items: [] };
      const page = engine.portonePaymentsByCursor({ from: req.query.from, until: req.query.until, size: req.query.size ?? 1000, ...(req.query.cursor === undefined ? {} : { cursor: req.query.cursor }) });
      return { items: page.items.map((v) => portoneTransactionView(v, channels.table)), ...(page.cursor === undefined ? {} : { cursor: page.cursor }) };
    },
  );
}

// ---- 포트원 플랫폼(파트너 정산) 모양 API(F-07-7 I-08 (b), ADR-0370 결정 1·7·8). 계좌번호를 남기지 않는다 ----
function registerPlatformRoutes(app: SimulatorApp, platform: PortonePlatformSim): void {
  // 플랫폼 경로는 본문 없는 JSON 요청(DELETE 정산건 취소 등)을 빈 본문으로 받는다. 다른 경로는 Fastify 기본대로 빈 JSON 본문이 400이다
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text === '' && PortonePlatformSim.owns(pathOf(req))) return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      const e = new Error('본문이 JSON이 아닙니다') as Error & { statusCode: number };
      e.statusCode = 400;
      done(e, undefined);
    }
  });
  app.route<{ Querystring: Record<string, string | undefined>; Body: unknown }>({
    method: ['GET', 'POST', 'PATCH', 'DELETE'],
    url: '/platform/*',
    handler: async (req, reply) => {
      const r = platform.handle(req.method, pathOf(req), req.query ?? {}, req.body ?? null);
      if ('drop' in r) return dropConnection(req, reply);
      return reply.code(r.status).send(r.body);
    },
  });
}

// ---- 토스 지급대행(셀러·예약지급) 모양 API(ADR-0369). 쓰기 본문은 JWE 글이라 여기서 풀지 않고 넘긴다 ----
const SELLER_ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' } as const;

function registerTossPayoutRoutes(app: SimulatorApp, sim: TossPayoutSim): void {
  const answer = async (req: FastifyRequest, reply: FastifyReply) => {
    const r = sim.handle(req.method, pathOf(req), typeof req.body === 'string' ? req.body : '', idemOf(req));
    if (!r.sealed) return reply.code(r.status).send(r.body);
    return reply.code(r.status).type('text/plain').send(sim.seal(r.body));
  };
  for (const url of ['/v2/sellers', '/v2/payouts', '/v2/payouts/:id/cancel']) app.post(url, { schema: { headers: IDEM_HEADER } }, answer);
  app.route({ method: ['GET', 'POST'], url: '/v2/sellers/:id', handler: answer });
  app.get('/v2/payouts/:id', answer);

  // 흉내 서버가 잊은 셀러를 다시 넣거나 셀러 상태를 바꾼다(본인 확인 필요·거절 등)
  app.put<{ Body: TossSeller }>(
    '/sim/toss/sellers',
    {
      schema: {
        body: { type: 'object', required: ['id', 'refSellerId', 'status'], additionalProperties: false, properties: { id: SELLER_ID, refSellerId: SELLER_ID, status: { type: 'string', enum: TOSS_SELLER_STATUSES } } },
      },
    },
    async (req, reply) => {
      sim.putSeller(req.body);
      return reply.code(204).send();
    },
  );
}

// ---- 시험용 제어 API ----
const PLATFORM_ACCOUNT = {
  type: 'object',
  required: ['bank', 'number', 'holder'],
  additionalProperties: false,
  properties: { bank: { type: 'string', minLength: 1, maxLength: 40 }, number: { type: 'string', pattern: '^[0-9]{1,20}$' }, holder: { type: 'string', minLength: 1, maxLength: 100 } },
} as const;
const NULLABLE_TEXT = { type: ['string', 'null'], maxLength: 200 } as const;

/** 플랫폼 흉내의 예금주·지급 내역·이체 원장·예약 변경·정산 내역·장애를 넣는다 */
function registerPlatformControls(app: SimulatorApp, platform: PortonePlatformSim): void {
  // 포트원 플랫폼 예금주 조회가 돌려줄 이름. bank는 플랫폼 경로의 {bank}와 같은 값(포트원 은행 열거값)이고, 없으면 bankCode를 그대로 쓴다
  app.post<{ Body: { bank?: string; bankCode?: string; accountNumber: string; holderName: string } }>(
    '/sim/portone/bank-account-holders',
    {
      schema: {
        body: {
          type: 'object',
          required: ['accountNumber', 'holderName'],
          additionalProperties: false,
          properties: {
            bank: { type: 'string', minLength: 1, maxLength: 40 },
            bankCode: { type: 'string', minLength: 1, maxLength: 40 },
            accountNumber: { type: 'string', pattern: '^[0-9]{1,20}$' },
            holderName: { type: 'string', minLength: 1, maxLength: 100 },
          },
        },
      },
    },
    async (req, reply) => {
      const bank = req.body.bank ?? req.body.bankCode;
      if (bank === undefined) return reply.code(400).send({ code: 'INVALID_REQUEST', message: '은행이 없습니다' });
      platform.holder(bank, req.body.accountNumber, req.body.holderName);
      return reply.code(204).send();
    },
  );
  // 포트원 지급 내역(GET /platform/payouts가 돌려줌). 같은 id는 바꾼다
  app.post<{ Body: { items: PlatformPayout[] } }>(
    '/sim/portone/payouts',
    {
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            items: {
              type: 'array',
              maxItems: 10_000,
              items: {
                type: 'object',
                required: ['id', 'bulkPayoutId', 'transferId', 'status', 'completedAt', 'failureCode'],
                additionalProperties: false,
                properties: {
                  id: { type: 'string', minLength: 1, maxLength: 200 },
                  bulkPayoutId: { type: 'string', minLength: 1, maxLength: 200 },
                  transferId: { type: 'string', minLength: 1, maxLength: 200 },
                  status: { type: 'string', enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'STOPPED', 'CANCELLED'] },
                  completedAt: NULLABLE_TEXT,
                  failureCode: NULLABLE_TEXT,
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      platform.addPayouts(req.body.items);
      return reply.code(204).send();
    },
  );
  // 지급대행 계좌의 이체 원장(GET /platform/account-transfers가 돌려줌). 같은 id는 한 번만
  app.post<{ Body: { items: PlatformAccountTransfer[] } }>(
    '/sim/portone/account-transfers',
    {
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            items: {
              type: 'array',
              maxItems: 10_000,
              items: {
                type: 'object',
                required: ['id', 'type', 'withdrawalType', 'payoutId', 'amount', 'bank', 'accountNumber', 'holderName', 'balance', 'tradedAt'],
                additionalProperties: false,
                properties: {
                  id: { type: 'string', minLength: 1, maxLength: 200 },
                  type: { type: 'string', enum: ['WITHDRAWAL', 'DEPOSIT'] },
                  withdrawalType: NULLABLE_TEXT,
                  payoutId: NULLABLE_TEXT,
                  amount: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
                  bank: { type: ['string', 'null'], maxLength: 40 },
                  accountNumber: { type: ['string', 'null'], pattern: '^[0-9]{1,20}$' },
                  holderName: { type: ['string', 'null'], maxLength: 100 },
                  balance: { type: ['integer', 'null'] },
                  tradedAt: { type: 'string', minLength: 1, maxLength: 40 },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      platform.addAccountTransfers(req.body.items);
      return reply.code(204).send();
    },
  );
  // 파트너의 예약된 계좌 변경(GET /platform/partners/{id}/schedule이 돌려줌). account null이면 지운다. 없는 파트너는 404
  app.post<{ Body: { partnerId: string; account: { bank: string; number: string; holder: string } | null } }>(
    '/sim/portone/partner-schedules',
    {
      schema: {
        body: { type: 'object', required: ['partnerId', 'account'], additionalProperties: false, properties: { partnerId: { type: 'string', minLength: 1, maxLength: 200 }, account: { anyOf: [PLATFORM_ACCOUNT, { type: 'null' }] } } },
      },
    },
    async (req, reply) => reply.code(platform.schedule(req.body.partnerId, req.body.account) ? 204 : 404).send(),
  );
  // 정산일의 파트너 정산 내역(GET /platform/partner-settlements가 돌려줌)
  app.post<{ Body: { settlementDate: string; items: PlatformPartnerSettlement[] } }>(
    '/sim/portone/partner-settlements',
    {
      schema: {
        body: {
          type: 'object',
          required: ['settlementDate', 'items'],
          additionalProperties: false,
          properties: {
            settlementDate: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
            items: {
              type: 'array',
              maxItems: 10_000,
              items: {
                type: 'object',
                required: ['partnerId', 'transferId', 'settlementAmount'],
                additionalProperties: false,
                properties: { partnerId: { type: 'string', minLength: 1, maxLength: 200 }, transferId: { type: 'string', minLength: 1, maxLength: 200 }, settlementAmount: { type: 'integer' } },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      platform.setPartnerSettlements(req.body.settlementDate, req.body.items);
      return reply.code(204).send();
    },
  );
  // 플랫폼 경로 장애(path는 'GET /platform/payouts' 같은 경로 틀, times가 없으면 늘). /sim/reset이 지운다
  app.post<{ Body: { path: PlatformTemplate; mode: PlatformFaultMode; times?: number } }>(
    '/sim/portone/faults',
    {
      schema: {
        body: {
          type: 'object',
          required: ['path', 'mode'],
          additionalProperties: false,
          properties: { path: { type: 'string', enum: PLATFORM_TEMPLATES }, mode: { type: 'string', enum: ['timeout', '5xx', 'shape'] }, times: { type: 'integer', minimum: 1, maximum: 1_000 } },
        },
      },
    },
    async (req, reply) => {
      platform.fault(req.body.path, req.body.mode, req.body.times);
      return reply.code(204).send();
    },
  );
}

/** 대사 씨앗, 결제창 인증, 포트원 채널 표 */
function registerPaymentWindowControls(app: SimulatorApp, engine: PgSimulatorEngine, channels: PortoneChannelState, portoneWebhookSecret: string): void {
  app.post<{ Body: { items: SeedTransaction[] } }>(
    '/sim/transactions/seed',
    {
      // 측정(10만 건)의 씨앗이라 기본 본문 상한(1MB)을 넓힌다
      bodyLimit: 64 * 1024 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['items'],
          additionalProperties: false,
          properties: {
            items: {
              type: 'array',
              items: { type: 'object', required: ['paymentKey', 'orderId', 'amount', 'status', 'atMs'], additionalProperties: false, properties: { paymentKey: { type: 'string', minLength: 1, maxLength: 200 }, orderId: ORDER, amount: AMOUNT, status: { type: 'string', enum: ['DONE', 'PARTIAL_CANCELED', 'CANCELED', 'WAITING_FOR_DEPOSIT'] }, atMs: { type: 'integer' } } },
            },
          },
        },
      },
    },
    async (req) => ({ inserted: engine.seedTransactions(req.body.items) }),
  );
  app.post<{ Body: { orderId: string; amount: number; orderName?: string; channelKey?: string } & SimInstrument }>(
    '/sim/portone/authenticate',
    {
      schema: {
        body: { type: 'object', required: ['orderId', 'amount'], additionalProperties: false, properties: { orderId: ORDER, amount: AMOUNT, orderName: { type: 'string', minLength: 1, maxLength: 100 }, channelKey: CHANNEL_KEY, ...INSTRUMENT } },
      },
    },
    async (req, reply) => send(req, reply, portoneAuthenticateResponse(engine.authenticatePortone(req.body))),
  );
  // 포트원 채널 표를 바꾼다(채널 키 → 하위 결제사, BUILD_ORDER PRF-203). 이미 인증한 결제의 답에도 새 표가 실린다
  app.put<{ Body: { channels: Record<string, string> } }>(
    '/sim/portone/channels',
    { schema: { body: { type: 'object', required: ['channels'], additionalProperties: false, properties: { channels: { type: 'object', maxProperties: 50, propertyNames: CHANNEL_KEY, additionalProperties: PG_PROVIDER } } } } },
    async (req, reply) => {
      channels.table = new Map(Object.entries(req.body.channels));
      return reply.code(204).send();
    },
  );
  app.get<{ Querystring: { paymentId?: string } }>(
    '/sim/portone/webhooks',
    { schema: { querystring: { type: 'object', additionalProperties: false, properties: { paymentId: PAYMENT_ID_PARAM.properties.paymentId } } } },
    async (req) => portoneWebhookEvents(engine.webhooks(req.query.paymentId), portoneWebhookSecret),
  );
  app.post<{ Body: { orderId: string; amount: number; orderName?: string } & SimInstrument }>(
    '/sim/authenticate',
    {
      schema: {
        body: { type: 'object', required: ['orderId', 'amount'], additionalProperties: false, properties: { orderId: ORDER, amount: AMOUNT, orderName: { type: 'string', minLength: 1, maxLength: 100 }, escrowProducts: ESCROW_PRODUCTS, ...INSTRUMENT } },
      },
    },
    async (req, reply) => send(req, reply, engine.authenticate(req.body)),
  );
}

/** 장애·세션 만료·지연 */
function registerFaultControls(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.post<{ Body: Record<string, unknown> }>('/sim/faults', async (req, reply) => {
    const f = parseFault(req.body);
    if (!f) return reply.code(400).send({ code: 'INVALID_REQUEST', message: '장애 설정이 틀렸습니다' });
    engine.addFault(f);
    return reply.code(204).send();
  });
  app.post<{ Params: { paymentKey: string } }>('/sim/sessions/:paymentKey/expire', { schema: { params: KEY_PARAM } }, async (req, reply) => reply.code(engine.expireSession(req.params.paymentKey) ? 204 : 404).send());
  app.delete('/sim/faults', async (_req, reply) => {
    engine.clearFaults();
    return reply.code(204).send();
  });
  app.put<{ Body: unknown }>('/sim/latency', async (req, reply) => {
    let spec: LatencySpec;
    try {
      spec = parseLatencySpec(req.body);
    } catch {
      return reply.code(400).send({ code: 'INVALID_REQUEST', message: '지연 설정이 틀렸습니다' });
    }
    engine.setLatency(spec);
    return reply.code(204).send();
  });
}

/** 원장, 웹훅 목록과 전달 */
function registerWebhookControls(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.get('/sim/ledger', async (_req, reply) => {
    const body = engine.ledger().map((r) => `${JSON.stringify(r)}\n`).join('');
    return reply.code(200).header('content-type', 'application/x-ndjson; charset=utf-8').send(body);
  });
  app.get<{ Querystring: { paymentKey?: string } }>(
    '/sim/webhooks',
    { schema: { querystring: { type: 'object', additionalProperties: false, properties: { paymentKey: KEY_PARAM.properties.paymentKey } } } },
    async (req) => engine.webhooks(req.query.paymentKey),
  );
  // F-08-9 P-T1: 같은 webhook-id를 duplicates회 보내 payment-svc의 멱등 처리를 시험한다(로컬·CI 전용).
  app.post<{ Body: { targetUrl: string; paymentKey?: string; duplicates?: number } }>(
    '/sim/webhooks/deliver',
    {
      schema: {
        body: {
          type: 'object',
          required: ['targetUrl'],
          additionalProperties: false,
          properties: {
            targetUrl: { type: 'string', minLength: 1, maxLength: 300 },
            paymentKey: KEY_PARAM.properties.paymentKey,
            duplicates: { type: 'integer', minimum: 2, maximum: 10 },
          },
        },
      },
    },
    async (req, reply) => {
      const target = webhookTargetOf(req.body.targetUrl);
      if (!target) {
        return reply.code(400).send({ code: 'INVALID_REQUEST', message: '받는 곳은 payment-svc.v1.svc.cluster.local 또는 루프백만 된다' });
      }
      const events = engine.webhooks(req.body.paymentKey);
      const duplicates = req.body.duplicates ?? 2;
      let sent = 0;
      for (const e of events) {
        const id = e.headers['tosspayments-webhook-transmission-id'] ?? `wh_f089_${e.paymentKey}`;
        for (let i = 0; i < duplicates; i++) {
          const r = await fetch(target, {
            method: 'POST',
            headers: { ...e.headers, 'content-type': 'application/json', 'tosspayments-webhook-transmission-id': id },
            body: JSON.stringify(e.body),
          });
          if (!r.ok) return reply.code(502).send({ code: 'WEBHOOK_DELIVERY_FAILED', message: `받는 쪽 ${r.status}`, sent });
          sent++;
        }
      }
      return reply.code(200).send({ sent, events: events.length, duplicates });
    },
  );
}

/** 가상계좌 입금·입금 오류·만료와 입금 통보 */
function registerDepositControls(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.get('/sim/deposits', async () => ({ items: engine.depositsWaiting() }));
  app.post<{ Params: { paymentKey: string } }>('/sim/deposits/:paymentKey', { schema: { params: KEY_PARAM } }, async (req, reply) => send(req, reply, engine.deposit(req.params.paymentKey)));
  app.post<{ Params: { paymentKey: string }; Body?: { dueDate?: string } }>('/sim/deposits/:paymentKey/reverse', { schema: { params: KEY_PARAM } }, async (req, reply) => send(req, reply, engine.reverseDeposit(req.params.paymentKey, req.body ?? {})));
  app.post<{ Params: { paymentKey: string } }>('/sim/deposits/:paymentKey/expire', { schema: { params: KEY_PARAM } }, async (req, reply) => send(req, reply, engine.expireDeposit(req.params.paymentKey)));
  app.get<{ Querystring: { orderId?: string } }>(
    '/sim/deposit-callbacks',
    { schema: { querystring: { type: 'object', additionalProperties: false, properties: { orderId: ORDER } } } },
    async (req) => engine.depositCallbacks(req.query.orderId),
  );
}

/** 매표소 단말기: 카드를 기다리는 결제 목록과 카드 대기(승인·거절·다른 금액으로 승인) */
function registerOnsiteControls(app: SimulatorApp, engine: PgSimulatorEngine): void {
  app.get<{ Querystring: { terminalId?: string } }>(
    '/sim/onsite/payments',
    { schema: { querystring: { type: 'object', additionalProperties: false, properties: { terminalId: TERMINAL_ID } } } },
    async (req) => ({ items: engine.onsiteWaiting(req.query.terminalId) }),
  );
  app.post<{ Params: { paymentKey: string }; Body: OnsiteTap }>(
    '/sim/onsite/payments/:paymentKey/tap',
    {
      schema: {
        params: ONSITE_KEY_PARAM,
        body: { type: 'object', required: ['result'], additionalProperties: false, properties: { result: { type: 'string', enum: ['APPROVE', 'DECLINE'] }, amount: AMOUNT, code: { type: 'string', pattern: '^[A-Z][A-Z0-9_]{2,63}$' } } },
      },
    },
    async (req, reply) => send(req, reply, engine.tapOnsite(req.params.paymentKey, req.body)),
  );
}

/** 웹훅을 보내도 되는 호스트: 클러스터 안 payment-svc나 루프백만 허용한다(제어 API가 임의 주소로 요청을 보내지 않게) */
const WEBHOOK_TARGET_HOSTS: readonly string[] = ['payment-svc.v1.svc.cluster.local', '127.0.0.1', 'localhost'];

/** 웹훅을 받을 주소. 주소가 아니거나 http(s)가 아니거나 허용한 호스트가 아니면 undefined */
function webhookTargetOf(raw: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  return isHttp && WEBHOOK_TARGET_HOSTS.includes(url.hostname) ? url : undefined;
}

const CODE = /^[A-Z][A-Z0-9_]{2,63}$/;

/** 장애가 걸릴 작업·주문 ID·횟수. 틀리면 undefined */
function faultTargetOf(o: Readonly<Record<string, unknown>>): Pick<Fault, 'op' | 'orderId' | 'times'> | undefined {
  if (!(OPS as readonly unknown[]).includes(o.op)) return undefined;
  if (o.orderId !== undefined && (typeof o.orderId !== 'string' || !ORDER_ID.test(o.orderId))) return undefined;
  if (o.times !== undefined && !(Number.isInteger(o.times) && (o.times as number) > 0)) return undefined;
  return { op: o.op as Fault['op'], ...(o.orderId === undefined ? {} : { orderId: o.orderId as string }), ...(o.times === undefined ? {} : { times: o.times as number }) };
}

/** 제어 API의 장애 설정을 검사한다. 틀리면 undefined */
export function parseFault(v: unknown): Fault | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const base = faultTargetOf(o);
  if (!base) return undefined;
  switch (o.kind) {
    case 'decline':
      if (typeof o.code !== 'string' || !CODE.test(o.code)) return undefined;
      if (o.message !== undefined && (typeof o.message !== 'string' || o.message.length > 200)) return undefined;
      return { ...base, kind: 'decline', code: o.code, ...(o.message === undefined ? {} : { message: o.message as string }) };
    case 'in-progress':
    case 'throttle':
      return { ...base, kind: o.kind };
    case 'pg-error':
    case 'drop':
      if (typeof o.applied !== 'boolean') return undefined;
      return { ...base, kind: o.kind, applied: o.applied };
    case 'delay':
      if (!(Number.isInteger(o.ms) && (o.ms as number) >= 0 && (o.ms as number) <= 120_000)) return undefined;
      return { ...base, kind: 'delay', ms: o.ms as number };
    default:
      return undefined;
  }
}
