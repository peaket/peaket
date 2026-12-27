// 로컬 수동 테스트용 추가 시드(BAT-087 기본 시드와 별개).
// - 자동 시나리오(S1~S9)와 클라우드 데모에 영향을 주지 않도록 `base.yaml`을 바꾸지 않는다.
// - 공개 API로 만들 수 있는 것은 API로, 로컬 데모에서만 쓰는 보조 상태는 결정적 ID로 SQL에 넣는다.
// - 여러 번 실행해도 같은 ID는 다시 만들지 않는다(멱등).
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_CONTRACT_FILE, DEMO_SEED_FILE, demoUuid, demoAuth, httpsJson, prepareDemoSecrets, readSeed } from './demo-auth.mjs';
import { DEMO_HOSTS, DEMO_GATEWAY_PORTS, demoOrigins } from './demo-objects.mjs';
import { demoReviewImagesSql, expandSeatMap } from './demo-seed.mjs';
import { kubectl } from './demo/runner.mjs';
import { V1_CONSENT_VERSION } from './v1-stage.mjs';
import { admissionClaims, createClientKeyPair, purchaseMac, requestKey, sharedSecret } from '../../packages/api-client/src/purchase/crypto.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEMO_DEVICE_ID = Buffer.alloc(16, 7).toString('base64url');
const DEMO_CONSENT_VERSION = V1_CONSENT_VERSION;
const WISH_PRODUCTION_KEYS = Object.freeze(['e1', 'e3']);
export const MANUAL_SALE_REVIEW_TITLE = '수동 테스트용 신규 공연';
/** 판매 검토 대기 공연의 이미지(파일은 apps/web/public/production/<id>에 있다) */
const MANUAL_SALE_REVIEW_IMAGES = Object.freeze({ posterId: 'c0000004-0000-4000-8000-000000000001', detailId: 'c0000004-0000-4000-8000-000000000002' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tail = (s, n = 800) => (String(s ?? '').length > n ? `…${String(s ?? '').slice(-n)}` : String(s ?? ''));
const sqlLiteral = (v) => `'${String(v).replaceAll("'", "''")}'`;
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * 공개 후기에 넣을 결정적 행. 실제 주문 없이도 공연 상세의 후기 영역을 볼 수 있게 로컬 데모에서만 쓰는 값이다.
 * @param {{ eventId: string, accountId: string, now: Date }} o
 */
export function manualReviewRow(o) {
  const body = '무대 연출과 음향이 정말 좋았어요. 다음 공연도 기대됩니다! (수동 테스트 데이터)';
  return {
    id: demoUuid('manual:review:e1:jimin'),
    eventId: o.eventId,
    accountId: o.accountId,
    basisOrderId: demoUuid('manual:review-basis:e1:jimin'),
    rating: 5,
    body,
    status: 'VISIBLE',
    contentFingerprint: sha256(`peaket-demo-review:v1:${body}`),
    authorDisplay: '지**',
    edited: false,
    createdAt: o.now,
    updatedAt: o.now,
  };
}

/** 고객 문의 작성 본문(계약: 제목 5~50자, 본문 10~2,000자). */
export function manualInquiryRequest() {
  return {
    category: 'CANCEL_REFUND',
    title: '결제 취소·환불 문의 (수동 테스트)',
    body: '수동 테스트용 문의입니다. 결제 취소와 환불이 가능한지, 처리 기간은 얼마나 걸리는지 알고 싶어요.',
  };
}

/** 판매 검토 대기 공연의 이벤트 일정 창(현재 시각 기준 상대). */
export function manualSaleReviewEventWindow(now) {
  const base = now instanceof Date ? now.getTime() : Number(now);
  const at = (hours) => new Date(base + hours * 60 * 60_000).toISOString();
  return {
    openAt: at(24),
    startsAt: at(72),
    endsAt: at(74),
    entryOpensAt: at(70),
  };
}

/**
 * 홈 coming soon·검색 조건(장르·상태·일정·공연장)에 쓰이는 오픈 예정 공연 셋.
 * 모두 오픈 시각이 미래라 카드 상태가 UPCOMING으로 잡히고, 기존 시드에 없던 장르를 채운다.
 */
export const MANUAL_SHOWCASE_PRODUCTIONS = Object.freeze([
  Object.freeze({
    key: 'showcase-play',
    title: '한여름 밤의 꿈',
    genre: '연극',
    ageRating: '만 12세 이상',
    runningMinutes: 120,
    placeName: '피켓 소극장',
    placeAddress: '서울특별시 예시구 극장로 3',
    aliases: ['MIDSUMMER NIGHT DREAM'],
    posterId: 'a0000001-0000-4000-8000-000000000001',
    detailId: 'c0000002-0000-4000-8000-000000000002',
    openAfterHours: 72,
    startAfterHours: 288,
    endAfterHours: 290,
    entryBeforeHours: 1,
    perPersonLimit: 4,
    prices: Object.freeze({ R: 88000, S: 66000, A: 44000 }),
  }),
  Object.freeze({
    key: 'showcase-classic',
    title: '겨울 실내악의 밤',
    genre: '클래식',
    ageRating: '전체 관람가',
    runningMinutes: 100,
    placeName: '피켓 아레나',
    placeAddress: '서울특별시 예시구 아레나로 1',
    aliases: ['WINTER CHAMBER NIGHT'],
    posterId: 'a0000002-0000-4000-8000-000000000002',
    detailId: 'c0000001-0000-4000-8000-000000000002',
    openAfterHours: 96,
    startAfterHours: 360,
    endAfterHours: 362,
    entryBeforeHours: 1,
    perPersonLimit: 4,
    prices: Object.freeze({ R: 110000, S: 88000, A: 66000 }),
  }),
  Object.freeze({
    key: 'showcase-talk',
    title: '토크 콘서트: 무대 뒤 이야기',
    genre: '기타',
    ageRating: '만 15세 이상',
    runningMinutes: 90,
    placeName: '피켓 스튜디오',
    placeAddress: '서울특별시 예시구 스튜디오로 5',
    aliases: ['BEHIND THE STAGE TALK'],
    posterId: 'a0000003-0000-4000-8000-000000000003',
    detailId: 'c0000005-0000-4000-8000-000000000002',
    openAfterHours: 120,
    startAfterHours: 432,
    endAfterHours: 434,
    entryBeforeHours: 1,
    perPersonLimit: 2,
    prices: Object.freeze({ R: 55000, S: 44000, A: 33000 }),
  }),
]);

/** 오픈 예정 공연 하나의 회차 시각 창(현재 시각 기준 상대). */
export function showcaseEventWindow(now, spec) {
  const base = now instanceof Date ? now.getTime() : Number(now);
  const at = (hours) => new Date(base + hours * 60 * 60_000).toISOString();
  return {
    openAt: at(spec.openAfterHours),
    startsAt: at(spec.startAfterHours),
    endsAt: at(spec.endAfterHours),
    entryOpensAt: at(spec.startAfterHours - spec.entryBeforeHours),
  };
}

/** 홈·굿즈 스토어에 보이는 게시 상품 일곱. 판매 중·품절·판매 예정·판매 종료와 배송·현장 수령을 고루 담는다. */
export const MANUAL_SHOWCASE_PRODUCTS = Object.freeze([
  Object.freeze({
    key: 'lightstick',
    name: 'LUMEN 공식 응원봉',
    price: 35000,
    shippingFee: 3000,
    returnShippingFee: 5000,
    returnAddress: '서울특별시 예시구 반품로 1',
    fulfillments: Object.freeze(['DELIVERY', 'PICKUP']),
    limitedQty: 500,
    attributes: Object.freeze({
      perAccountLimit: 2,
      options: Object.freeze([Object.freeze({ name: '색상', values: Object.freeze(['화이트', '블랙']) })]),
    }),
  }),
  Object.freeze({
    key: 'tshirt',
    name: '가을 페스티벌 티셔츠',
    price: 42000,
    shippingFee: 3500,
    returnShippingFee: 5000,
    returnAddress: '서울특별시 예시구 반품로 1',
    fulfillments: Object.freeze(['DELIVERY', 'PICKUP']),
    limitedQty: 300,
    attributes: Object.freeze({
      perAccountLimit: 2,
      options: Object.freeze([Object.freeze({ name: '사이즈', values: Object.freeze(['S', 'M', 'L']) })]),
    }),
  }),
  Object.freeze({
    key: 'programbook',
    name: '소극장 뮤지컬 프로그램북',
    price: 15000,
    shippingFee: null,
    returnShippingFee: null,
    returnAddress: null,
    fulfillments: Object.freeze(['PICKUP']),
    limitedQty: 200,
    attributes: Object.freeze({ perAccountLimit: 2 }),
  }),
  Object.freeze({
    key: 'photocard',
    name: '겨울 한정 포토카드',
    price: 12000,
    shippingFee: 3000,
    returnShippingFee: 5000,
    returnAddress: '서울특별시 예시구 반품로 1',
    fulfillments: Object.freeze(['DELIVERY']),
    limitedQty: 0,
    attributes: Object.freeze({ perAccountLimit: 2 }),
  }),
  Object.freeze({
    key: 'keyring',
    name: 'LUMEN 투어 키링',
    price: 18000,
    shippingFee: 3000,
    returnShippingFee: 5000,
    returnAddress: '서울특별시 예시구 반품로 1',
    fulfillments: Object.freeze(['DELIVERY', 'PICKUP']),
    limitedQty: 180,
    saleStartsInHours: 48,
    saleEndsInHours: 240,
    attributes: Object.freeze({
      perAccountLimit: 3,
      options: Object.freeze([Object.freeze({ name: '색상', values: Object.freeze(['퍼플', '민트']) })]),
    }),
  }),
  Object.freeze({
    key: 'hoodie',
    name: '겨울 시즌 한정 후드',
    price: 89000,
    shippingFee: 3000,
    returnShippingFee: 5000,
    returnAddress: '서울특별시 예시구 반품로 1',
    fulfillments: Object.freeze(['DELIVERY']),
    limitedQty: 120,
    saleStartsInHours: -240,
    saleEndsInHours: -24,
    attributes: Object.freeze({
      perAccountLimit: 2,
      options: Object.freeze([Object.freeze({ name: '사이즈', values: Object.freeze(['M', 'L', 'XL']) })]),
    }),
  }),
  Object.freeze({
    key: 'ecobag',
    name: '피켓 에코백',
    price: 24000,
    shippingFee: 3000,
    returnShippingFee: 5000,
    returnAddress: '서울특별시 예시구 반품로 1',
    fulfillments: Object.freeze(['DELIVERY']),
    limitedQty: 400,
    attributes: Object.freeze({ perAccountLimit: 3 }),
  }),
]);

/** 현장 수령 상품마다 시간대를 붙일 회차. 상품 키·공연 제목·회차 순서·수령 창(분)을 정한다. */
export const MANUAL_PICKUP_SLOTS = Object.freeze([
  Object.freeze({ key: 'lightstick', productKey: 'lightstick', productionTitle: 'LUMEN 콘서트 2026 서울', eventIndexes: Object.freeze([0, 1]), beforeMinutes: 120, afterMinutes: 30, ticketHoldersOnly: false }),
  Object.freeze({ key: 'tshirt', productKey: 'tshirt', productionTitle: '가을 야외 페스티벌', eventIndexes: Object.freeze([0]), beforeMinutes: 120, afterMinutes: 60, ticketHoldersOnly: false }),
  Object.freeze({ key: 'programbook', productKey: 'programbook', productionTitle: '소극장 뮤지컬', eventIndexes: Object.freeze([0, 1]), beforeMinutes: 90, afterMinutes: 30, ticketHoldersOnly: false }),
  Object.freeze({ key: 'keyring', productKey: 'keyring', productionTitle: '한여름 밤의 꿈', eventIndexes: Object.freeze([0]), beforeMinutes: 120, afterMinutes: 30, ticketHoldersOnly: false }),
]);

/** 상품 만들기 API 본문(계약 PartnerProductCreate) */
export function showcaseProductBody(spec, now = new Date()) {
  const at = (hours) => new Date(now.getTime() + hours * 60 * 60_000).toISOString();
  return {
    type: 'MERCH',
    name: spec.name,
    price: spec.price,
    shippingFee: spec.shippingFee,
    returnShippingFee: spec.returnShippingFee,
    returnAddress: spec.returnAddress,
    ticketLinked: false,
    limitedQty: spec.limitedQty,
    fulfillments: [...spec.fulfillments],
    transferable: false,
    status: 'PUBLISHED',
    ...(typeof spec.saleStartsInHours === 'number' ? { saleStartsAt: at(spec.saleStartsInHours) } : {}),
    ...(typeof spec.saleEndsInHours === 'number' ? { saleEndsAt: at(spec.saleEndsInHours) } : {}),
    attributes: JSON.parse(JSON.stringify(spec.attributes)),
  };
}

/**
 * 수동 테스트용 알림함 행(SCR-072). 여러 분류·읽음/안 읽음을 섞고 고정 ID·논리 키로 멱등하게 넣는다.
 * 제목·본문은 서버가 종류·변수로 만들고, 여기서는 원문 개인정보 없는 변수만 둔다.
 */
export function manualNotificationRows({ accountId, now, eventId, idPrefix = 'jimin' }) {
  const ago = (ms) => new Date(now.getTime() - ms).toISOString();
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  const row = (key, kind, category, targetRef, vars, ageMs, readAgeMs) => ({
    id: demoUuid(`manual:notification:${idPrefix}:${key}`),
    accountId,
    logicalKey: `manual:${idPrefix}:${key}`,
    kind,
    category,
    targetRef,
    vars,
    createdAt: ago(ageMs),
    readAt: readAgeMs === null ? null : ago(readAgeMs),
  });
  return [
    row('payment-completed', 'PAYMENT_COMPLETED', 'PAYMENT', null, {}, 45 * min, null),
    row('refunded', 'REFUNDED', 'CANCEL_REFUND', null, { refundAmount: 132000 }, 3 * hour, null),
    row('login-linked', 'LOGIN_METHOD_LINKED', 'SECURITY', null, { provider: 'KAKAO' }, 20 * hour, 19 * hour),
    row('transfer-accepted', 'TRANSFER_ACCEPTED', 'TRANSFER', null, { party: 'RECEIVER' }, 6 * min, null),
    row('inquiry-replied', 'INQUIRY_REPLIED', 'SUPPORT', null, { replyKind: 'ANSWER', number: 'Q-2612-0001', url: '/help/inquiries' }, 2 * hour, hour),
    row('event-alert', 'OPEN_VERIFY', 'EVENT_ALERT', eventId, { title: '입장 확인을 시작해 주세요', body: '공연 당일 입장 확인을 미리 마치면 현장에서 빠르게 들어갈 수 있습니다.', url: `/events/${eventId}` }, 30 * min, null),
    row('ad', 'AD', 'AD', null, { title: '이번 주 새로 열리는 공연', body: '겨울 실내악의 밤 등 새 공연을 만나 보세요.', url: '/search?status=upcoming', sender: 'PEAKET', contact: '고객센터', unsubscribeUrl: '/my/settings' }, 5 * day, 4 * day),
  ];
}

function readContract() {
  if (existsSync(DEMO_CONTRACT_FILE)) return JSON.parse(readFileSync(DEMO_CONTRACT_FILE, 'utf8'));
  return { hosts: DEMO_HOSTS, ports: DEMO_GATEWAY_PORTS, origins: demoOrigins() };
}

function makeKubectl(env) {
  return (args) => kubectl(args, { env });
}

function sqlLiteralMaybe(v) {
  return sqlLiteral(v);
}

/**
 * 수동 테스트용 데이터를 적용한다.
 * @param {{ env?: NodeJS.ProcessEnv, log?: (s: string) => void }} [o]
 */
export async function applyManualFixtures(o = {}) {
  const env = o.env ?? process.env;
  const log = o.log ?? (() => {});
  const now = new Date();
  const seed = readSeed(DEMO_SEED_FILE);
  const c = readContract();
  const origins = c.origins ?? demoOrigins(c.ports ?? DEMO_GATEWAY_PORTS);
  const kubectlRun = makeKubectl(env);

  const psql = (db, statement) => {
    try {
      return kubectlRun(['-n', 'purchase', 'exec', 'deploy/demo-postgres', '--', 'psql', '-U', 'postgres', '-d', db, '-Atc', statement]).trim();
    } catch (e) {
      throw new Error(`DB(${db}) 질의 실패: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const fan = await demoAuth('fan', 'jimin');
  const haneul = await demoAuth('fan', 'haneul').catch(() => null);
  const fanCookie = fan.cookies.map((x) => `${x.name}=${x.value}`).join('; ');
  const apiCall = async (hostKey, method, path, body, cookie, extraHeaders = {}) => {
    const host = c.hosts?.[hostKey] ?? DEMO_HOSTS[hostKey];
    const port = c.ports?.[hostKey] ?? DEMO_GATEWAY_PORTS[hostKey];
    const originKey = hostKey === 'partner-api' ? 'partner' : hostKey === 'ops-api' ? 'console' : hostKey === 'queue' ? 'queue' : 'www';
    return httpsJson({
      host,
      port,
      method,
      path,
      ...(body === undefined ? {} : { body }),
      headers: {
        ...(cookie ? { cookie } : {}),
        origin: origins[originKey] ?? demoOrigins()[originKey],
        'sec-fetch-site': 'same-origin',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...extraHeaders,
      },
    });
  };

  const partner = await demoAuth('admin', 'stella-admin');
  const partnerCookie = partner.cookies.map((x) => `${x.name}=${x.value}`).join('; ');
  const ops = await demoAuth('admin', 'sujin');
  const opsCookie = ops.cookies.map((x) => `${x.name}=${x.value}`).join('; ');
  const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const promoterId = psql('peaket_demo_core', `select id from promoter where legal_name = ${sqlLiteral(seed.promoters[0].legalName)} limit 1`);
  if (!isUuid(promoterId)) throw new Error('기본 시드의 파트너(promoter)를 찾지 못했습니다. 먼저 node tools/local/cluster.mjs demo-seed --apply 를 실행하세요.');

  const productionRows = psql('peaket_demo_core', 'select id, title from production order by created_at, id');
  const productionByTitle = new Map();
  for (const line of productionRows.split(/\r?\n/).filter(Boolean)) {
    const idx = line.indexOf('|');
    if (idx > 0) productionByTitle.set(line.slice(idx + 1), line.slice(0, idx));
  }
  const productionId = (key) => {
    const p = seed.productions.find((x) => x.key === key);
    const id = p ? productionByTitle.get(p.title) : undefined;
    if (!id) throw new Error(`기본 시드가 없거나 공연 ${key}를 찾지 못했습니다. 먼저 node tools/local/cluster.mjs demo-seed --apply 를 실행하세요.`);
    return id;
  };

  // 1) 찜 2개
  const wishIds = WISH_PRODUCTION_KEYS.map(productionId);
  const beforeWishes = Number(psql('peaket_demo_core', `select count(*) from wish where account_id = ${sqlLiteralMaybe(fan.accountId)}`) || 0);
  for (const pid of wishIds) {
    const res = await apiCall('api', 'PUT', `/v1/productions/${pid}/wish`, undefined, fanCookie);
    if (![200, 204, 409].includes(res.status)) throw new Error(`찜 추가 ${pid} 실패: ${res.status} ${tail(res.text)}`);
  }
  const afterWishes = Number(psql('peaket_demo_core', `select count(*) from wish where account_id = ${sqlLiteralMaybe(fan.accountId)}`) || 0);

  // 2) 문의 1건 (공개 API)
  const inquiryReq = manualInquiryRequest();
  const existingInquiry = psql('peaket_demo_core', `select id from inquiry where account_id = ${sqlLiteral(fan.accountId)} and title = ${sqlLiteral(inquiryReq.title)} order by created_at desc limit 1`);
  let inquiryCreated = 0;
  if (!existingInquiry) {
    const res = await apiCall('api', 'POST', '/v1/inquiries', inquiryReq, fanCookie, { 'idempotency-key': demoUuid('manual:inquiry:jimin') });
    if (res.status !== 201) throw new Error(`문의 작성 실패: ${res.status} ${tail(res.text)}`);
    inquiryCreated = 1;
  }
  const inquiryId = existingInquiry || psql('peaket_demo_core', `select id from inquiry where account_id = ${sqlLiteral(fan.accountId)} and title = ${sqlLiteral(inquiryReq.title)} order by created_at desc limit 1`);

  // 문의가 CS 처리 케이스로 보이도록 ops 내부 접수 경로를 한 번 호출한다(아웃박스 릴레이가 없는 로컬 데모 보완).
  let csCasesCreated = 0;
  if (/^[0-9a-f-]{36}$/.test(inquiryId)) {
    const beforeCases = Number(psql('peaket_demo_ops', 'select count(*) from cs_case') || 0);
    const payloadText = psql(
      'peaket_demo_core',
      `select convert_from(payload, 'UTF8') from outbox where topic = 'support.cases-requested' and convert_from(payload, 'UTF8') like ${sqlLiteral(`%"sourceId":"${inquiryId}"%`)} order by id desc limit 1`,
    );
    if (payloadText) {
      const script = `fetch(process.env.PEAKET_OPS_HTTP_URL + '/internal/v1/cs-cases', { method: 'POST', headers: { 'content-type': 'application/json', ...(process.env.PEAKET_INTERNAL_TOKEN ? { 'x-peaket-internal-token': process.env.PEAKET_INTERNAL_TOKEN } : {}) }, body: ${JSON.stringify(JSON.stringify(JSON.parse(payloadText)))} }).then(async (r) => console.log(JSON.stringify({ status: r.status, text: await r.text() }))).catch((e) => { console.log(JSON.stringify({ status: 0, text: String(e) })); process.exit(1) })`;
      const out = kubectlRun(['-n', 'core', 'exec', 'deploy/core-svc', '--', 'node', '-e', script]).trim();
      let reply;
      try {
        reply = JSON.parse(out.slice(out.lastIndexOf('\n') + 1));
      } catch {
        throw new Error(`CS 케이스 접수 응답을 읽지 못했습니다: ${tail(out, 300)}`);
      }
      if (reply.status !== 202) throw new Error(`CS 케이스 접수 실패: ${reply.status} ${tail(reply.text, 300)}`);
    }
    csCasesCreated = Math.max(0, Number(psql('peaket_demo_ops', 'select count(*) from cs_case') || 0) - beforeCases);
  }

  // 3) 후기 1건: 공연 종료 전에는 공개 후기 API가 막으므로 로컬 데모용 직접 SQL
  const e1EventId = psql(
    'peaket_demo_core',
    `select e.id from event e join production p on p.id = e.production_id where p.title = ${sqlLiteral(seed.productions.find((p) => p.key === 'e1').title)} order by e.starts_at, e.id limit 1`,
  );
  if (!/^[0-9a-f-]{36}$/.test(e1EventId)) throw new Error('기본 시드의 LUMEN 첫 회차를 찾지 못했습니다.');
  const review = manualReviewRow({ eventId: e1EventId, accountId: fan.accountId, now });
  const existingReview = psql('peaket_demo_core', `select id from review where id = ${sqlLiteral(review.id)}`);
  let reviewCreated = 0;
  if (!existingReview) {
    psql(
      'peaket_demo_core',
      `insert into review (id, event_id, account_id, basis_order_id, rating, body, status, content_fingerprint, author_display, edited, created_at, updated_at)
       values (${sqlLiteral(review.id)}::uuid, ${sqlLiteral(review.eventId)}::uuid, ${sqlLiteral(review.accountId)}::uuid, ${sqlLiteral(review.basisOrderId)}::uuid,
         ${review.rating}, ${sqlLiteral(review.body)}, ${sqlLiteral(review.status)}, ${sqlLiteral(review.contentFingerprint)}, ${sqlLiteral(review.authorDisplay)},
         ${review.edited}, ${sqlLiteral(review.createdAt.toISOString())}::timestamptz, ${sqlLiteral(review.updatedAt.toISOString())}::timestamptz)
       on conflict (id) do nothing`,
    );
    reviewCreated = 1;
  }

  // 4) 파트너·관제 판매 검토 대기 1건 (신규 공연 등록 → 좌석맵 → 판매 검사 제출, 승인은 일부러 하지 않음)
  let saleReviewCreated = 0;
  const placeId = psql('peaket_demo_core', `select id from place where name = ${sqlLiteral('피켓 아레나')} limit 1`);
  if (!/^[0-9a-f-]{36}$/.test(placeId)) throw new Error('기본 시드의 공연장(피켓 아레나)을 찾지 못했습니다.');
  const existingPending = psql('peaket_demo_core', `select id from production where title = ${sqlLiteral(MANUAL_SALE_REVIEW_TITLE)} limit 1`);
  const promoter = seed.promoters[0];
  const saleReviewPayload = () => ({
    seller: {
      legalName: promoter.legalName,
      representative: '박시온',
      address: '서울특별시 강남구 테헤란로 1',
      phone: '02-0000-0000',
      email: 'stella@example.test',
      businessRegNo: '000-00-00000',
      mailOrderReportNo: '제000-서울',
    },
    payoutAccount: { bankCode: '88', accountNumber: '000000000000', holderName: promoter.legalName },
    accessibleSeating: { confirmed: true },
  });
  if (!existingPending) {
    const w = manualSaleReviewEventWindow(now);
    const created = await apiCall(
      'partner-api',
      'POST',
      '/v1/partner/productions',
      {
        title: MANUAL_SALE_REVIEW_TITLE,
        genre: '콘서트',
        ageRating: '전체 관람가',
        runningMinutes: 90,
        placeId,
        artists: [],
        aliases: ['MANUAL TEST PRODUCTION'],
        events: [{ ...w, lobbyMinutes: 10, perPersonLimit: 2, seatAssignment: 'PICK', reentryAllowed: false }],
      },
      partnerCookie,
      { 'idempotency-key': demoUuid('manual:sale-review-production:v1') },
    );
    if (created.status !== 201 || !created.json?.productionId) throw new Error(`수동 공연 등록 실패: ${created.status} ${tail(created.text)}`);
    const productionId = created.json.productionId;
    const baseMap = seed.seatMaps[0];
    const layout = expandSeatMap(seed, baseMap);
    const priceEvent = seed.events.find((e) => e.key === 'e1-1025') ?? seed.events[0];
    const prices = priceEvent.prices ?? {};
    const cheapest = Math.min(...Object.values(prices).map(Number));
    const uniqueTiers = [...new Set(layout.sections.map((s) => s.tierId).filter(Boolean))];
    const priceTiers = uniqueTiers.map((tierId) => ({ tierId, name: tierId, price: Number(prices[tierId] ?? cheapest) }));
    const seatmap = await apiCall(
      'partner-api',
      'PUT',
      `/v1/partner/productions/${productionId}/seatmap`,
      { layoutVersion: 0, canvas: layout.canvas, priceTiers, sections: layout.sections },
      partnerCookie,
      { 'if-match': '"0"' },
    );
    if (![200, 201].includes(seatmap.status)) throw new Error(`수동 공연 좌석맵 등록 실패: ${seatmap.status} ${tail(seatmap.text)}`);
    psql('peaket_demo_core', demoReviewImagesSql({ productionId, title: MANUAL_SALE_REVIEW_TITLE, ...MANUAL_SALE_REVIEW_IMAGES }));
    const submitted = await apiCall('partner-api', 'POST', `/v1/partner/productions/${productionId}/sale-review`, saleReviewPayload(), partnerCookie, { 'idempotency-key': randomUUID() });
    if (![200, 202, 409].includes(submitted.status)) throw new Error(`수동 공연 판매 검사 제출 실패: ${submitted.status} ${tail(submitted.text)}`);
    saleReviewCreated = 1;
  }

  // 4b) 홈 coming soon·검색 조건별 공연 셋: 오픈 예정(모두 미래 오픈)으로 승인해 검색 문서와 홈 피드에 노출한다.
  let showcaseProductionsCreated = 0;
  const placeIdOf = (name, address) => {
    let id = psql('peaket_demo_core', `select id from place where name = ${sqlLiteral(name)} limit 1`);
    if (isUuid(id)) return id;
    id = demoUuid(`manual:place:${name}`);
    psql(
      'peaket_demo_core',
      `insert into place (id, name, address, region, status, created_by) values (${sqlLiteral(id)}::uuid, ${sqlLiteral(name)}, ${sqlLiteral(address)}, '서울', 'ACTIVE', ${sqlLiteral(promoterId)}::uuid) on conflict (id) do nothing`,
    );
    return id;
  };
  const productionRowOf = (title) => {
    const line = psql('peaket_demo_core', `select id, sale_review from production where title = ${sqlLiteral(title)} limit 1`);
    if (!line) return null;
    return { id: line.split('|')[0], saleReview: line.split('|')[1] };
  };
  const eventsOfProduction = (productionId) =>
    psql('peaket_demo_core', `select id from event where production_id = ${sqlLiteral(productionId)}::uuid order by starts_at, id`)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  const putShowcaseSeatmap = async (productionId, prices) => {
    const layout = expandSeatMap(seed, seed.seatMaps[0]);
    const cheapest = Math.min(...Object.values(prices).map(Number));
    const uniqueTiers = [...new Set(layout.sections.map((s) => s.tierId).filter(Boolean))];
    const priceTiers = uniqueTiers.map((tierId) => ({ tierId, name: tierId, price: Number(prices[tierId] ?? cheapest) }));
    const seatmap = await apiCall(
      'partner-api',
      'PUT',
      `/v1/partner/productions/${productionId}/seatmap`,
      { layoutVersion: 0, canvas: layout.canvas, priceTiers, sections: layout.sections },
      partnerCookie,
      { 'if-match': '"0"' },
    );
    if (![200, 201, 412].includes(seatmap.status)) throw new Error(`오픈 예정 공연 좌석맵 등록 실패: ${seatmap.status} ${tail(seatmap.text)}`);
  };
  for (const spec of MANUAL_SHOWCASE_PRODUCTIONS) {
    const pid = placeIdOf(spec.placeName, spec.placeAddress);
    let row = productionRowOf(spec.title);
    let productionId;
    let eventIds;
    if (!row) {
      const w = showcaseEventWindow(now, spec);
      const created = await apiCall(
        'partner-api',
        'POST',
        '/v1/partner/productions',
        {
          title: spec.title,
          genre: spec.genre,
          ageRating: spec.ageRating,
          runningMinutes: spec.runningMinutes,
          placeId: pid,
          artists: [],
          aliases: spec.aliases ?? [],
          events: [{ ...w, lobbyMinutes: 10, perPersonLimit: spec.perPersonLimit ?? 4, seatAssignment: 'PICK', reentryAllowed: false }],
        },
        partnerCookie,
        { 'idempotency-key': demoUuid(`manual:showcase-production:${spec.key}:v1`) },
      );
      if (created.status !== 201 || !created.json?.productionId) throw new Error(`오픈 예정 공연 등록 실패(${spec.title}): ${created.status} ${tail(created.text)}`);
      productionId = created.json.productionId;
      eventIds = Array.isArray(created.json.eventIds) ? created.json.eventIds : [];
      showcaseProductionsCreated += 1;
      row = { id: productionId, saleReview: 'DRAFT' };
    } else {
      productionId = row.id;
      eventIds = eventsOfProduction(productionId);
    }
    if (row.saleReview !== 'APPROVED') {
      if (eventIds.length === 0) eventIds = eventsOfProduction(productionId);
      if (eventIds.length === 0) throw new Error(`오픈 예정 공연 ${spec.title}의 회차를 찾지 못했습니다.`);
      await putShowcaseSeatmap(productionId, spec.prices);
      psql('peaket_demo_core', demoReviewImagesSql({ productionId, title: spec.title, posterId: spec.posterId, detailId: spec.detailId }));
      const submitted = await apiCall('partner-api', 'POST', `/v1/partner/productions/${productionId}/sale-review`, saleReviewPayload(), partnerCookie, { 'idempotency-key': randomUUID() });
      if (![200, 202, 409].includes(submitted.status)) throw new Error(`오픈 예정 공연 판매 심사 제출 실패(${spec.title}): ${submitted.status} ${tail(submitted.text)}`);
      const approved = await apiCall(
        'ops-api',
        'POST',
        `/v1/ops/sale-reviews/${productionId}/approvals`,
        { scales: eventIds.map((eventId) => ({ eventId, scale: 'SMALL' })), placeId: pid },
        opsCookie,
      );
      if (![200, 201, 202].includes(approved.status)) throw new Error(`오픈 예정 공연 판매 승인 실패(${spec.title}): ${approved.status} ${tail(approved.text)}`);
    }
    // 앞서 승인된 공연에 포스터 행이 없으면 채우고 검색 문서의 포스터 칸을 맞춘다(파생본은 apps/web/public/production/<posterId>에 있다).
    const posterAlt = `${spec.title} 포스터`;
    let posterId = psql('peaket_demo_core', `select id from production_image where production_id = ${sqlLiteral(productionId)}::uuid and kind = 'POSTER' limit 1`);
    if (!isUuid(posterId)) {
      psql(
        'peaket_demo_core',
        `insert into production_image (id, production_id, promoter_id, kind, alt, display_order, width, height, version, created_at, updated_at)
         values (${sqlLiteral(spec.posterId)}::uuid, ${sqlLiteral(productionId)}::uuid, ${sqlLiteral(promoterId)}::uuid, 'POSTER', ${sqlLiteral(posterAlt)}, 0, 1280, 1706, 1, now(), now())
         on conflict (production_id) where kind = 'POSTER' do nothing`,
      );
      posterId = psql('peaket_demo_core', `select id from production_image where production_id = ${sqlLiteral(productionId)}::uuid and kind = 'POSTER' limit 1`);
    }
    if (isUuid(posterId)) {
      psql(
        'peaket_demo_core',
        `update search_document set poster_image_id = ${sqlLiteral(posterId)}::uuid, poster_alt = ${sqlLiteral(posterAlt)}
         where production_id = ${sqlLiteral(productionId)}::uuid
           and (poster_image_id is distinct from ${sqlLiteral(posterId)}::uuid or poster_alt is distinct from ${sqlLiteral(posterAlt)})`,
      );
    }
  }

  // 4c) 굿즈 스토어 상품 일곱(게시 상태, 판매 중·품절·예정·종료). 이미 있으면 다시 만들지 않는다.
  let showcaseProductsCreated = 0;
  for (const spec of MANUAL_SHOWCASE_PRODUCTS) {
    const existing = psql('peaket_demo_core', `select id from product where promoter_id = ${sqlLiteral(promoterId)}::uuid and name = ${sqlLiteral(spec.name)} limit 1`);
    if (existing) continue;
    const created = await apiCall('partner-api', 'POST', '/v1/partner/products', showcaseProductBody(spec, now), partnerCookie, { 'idempotency-key': randomUUID() });
    if (created.status !== 201) throw new Error(`굿즈 상품 등록 실패(${spec.name}): ${created.status} ${tail(created.text)}`);
    showcaseProductsCreated += 1;
  }

  // 4d) 현장 수령 시간대(파트너 API가 아직 없어 로컬 데모만 SQL로 넣는다). 회차 시작 앞뒤로 수령 창을 만든다.
  let pickupSlotsUpserted = 0;
  const productIdByName = new Map();
  const productRows = psql('peaket_demo_core', `select id, name from product where promoter_id = ${sqlLiteral(promoterId)}::uuid order by name`);
  for (const line of productRows.split(/\r?\n/).filter(Boolean)) {
    const idx = line.indexOf('|');
    if (idx > 0) productIdByName.set(line.slice(idx + 1), line.slice(0, idx));
  }
  for (const spec of MANUAL_PICKUP_SLOTS) {
    const productSpec = MANUAL_SHOWCASE_PRODUCTS.find((p) => p.key === spec.productKey);
    const productId = productSpec ? productIdByName.get(productSpec.name) : undefined;
    if (!isUuid(productId)) continue;
    const events = psql(
      'peaket_demo_core',
      `select e.id, (extract(epoch from e.starts_at) * 1000)::bigint
         from event e join production p on p.id = e.production_id
        where p.title = ${sqlLiteral(spec.productionTitle)} and e.starts_at > now() + interval '1 hour'
        order by e.starts_at, e.id`,
    )
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const idx = line.indexOf('|');
        return { id: line.slice(0, idx), startsAtMs: Number(line.slice(idx + 1)) };
      });
    for (const eventIndex of spec.eventIndexes) {
      const event = events[eventIndex];
      if (!event || !isUuid(event.id) || !Number.isFinite(event.startsAtMs)) continue;
      const startsAt = new Date(event.startsAtMs - spec.beforeMinutes * 60_000).toISOString();
      const endsAt = new Date(event.startsAtMs + spec.afterMinutes * 60_000).toISOString();
      const slotId = demoUuid(`manual:pickup-slot:${spec.key}:${eventIndex}`);
      psql(
        'peaket_demo_core',
        `insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only)
         values (${sqlLiteral(slotId)}::uuid, ${sqlLiteral(productId)}::uuid, ${sqlLiteral(event.id)}::uuid,
                 ${sqlLiteral(startsAt)}::timestamptz, ${sqlLiteral(endsAt)}::timestamptz, ${spec.ticketHoldersOnly ? 'true' : 'false'})
         on conflict (id) do update set product_id = excluded.product_id, event_id = excluded.event_id, starts_at = excluded.starts_at,
           ends_at = excluded.ends_at, ticket_holders_only = excluded.ticket_holders_only`,
      );
      pickupSlotsUpserted += 1;
    }
  }

  // 4e) 알림함 더미: 여러 분류·읽음/안 읽음. 문구는 서버가 종류·변수로 만든다(개인정보 원문 없음).
  let notificationsCreated = 0;
  const notificationSeeds = [
    ...manualNotificationRows({ accountId: fan.accountId, now, eventId: e1EventId }),
    ...(haneul && haneul.accountId !== fan.accountId
      ? manualNotificationRows({ accountId: haneul.accountId, now, eventId: e1EventId, idPrefix: 'haneul' })
      : []),
  ];
  for (const notification of notificationSeeds) {
    const before = psql(
      'peaket_demo_core',
      `select count(*) from notification_inbox where account_id = ${sqlLiteral(notification.accountId)}::uuid and logical_key = ${sqlLiteral(notification.logicalKey)}`,
    );
    psql(
      'peaket_demo_core',
      `insert into notification_inbox (id, account_id, logical_key, kind, category, target_ref, vars, template_version, created_at, read_at)
       values (${sqlLiteral(notification.id)}::uuid, ${sqlLiteral(notification.accountId)}::uuid, ${sqlLiteral(notification.logicalKey)},
         ${sqlLiteral(notification.kind)}, ${sqlLiteral(notification.category)},
         ${notification.targetRef === null ? 'null' : sqlLiteral(notification.targetRef)},
         ${sqlLiteral(JSON.stringify(notification.vars))}::jsonb, 'v1', ${sqlLiteral(notification.createdAt)}::timestamptz,
         ${notification.readAt === null ? 'null' : `${sqlLiteral(notification.readAt)}::timestamptz`})
       on conflict (account_id, logical_key) do update set kind = excluded.kind, category = excluded.category,
         target_ref = excluded.target_ref, vars = excluded.vars`,
    );
    if (before === '0') notificationsCreated += 1;
  }

  // 5) 기본 시드와 자동 시나리오가 만든 주문·티켓은 건드리지 않고,
  //    지민이 E-1 티켓이 없을 때만 실제 공개 API 구매 흐름으로 티켓 1장을 만든다.
  const ticketResult = await ensureManualTicket({ c, origins, apiCall, fan, kubectlRun, log, now });

  return {
    ok: true,
    counts: {
      wishes: Math.max(0, afterWishes - beforeWishes),
      inquiries: inquiryCreated,
      csCases: csCasesCreated,
      reviews: reviewCreated,
      saleReviews: saleReviewCreated,
      showcaseProductions: showcaseProductionsCreated,
      showcaseProducts: showcaseProductsCreated,
      pickupSlots: pickupSlotsUpserted,
      notifications: notificationsCreated,
      orders: ticketResult.orderId ? 1 : 0,
      tickets: ticketResult.ticketCount ?? 0,
    },
    ticketId: ticketResult.ticketId ?? null,
    orderId: ticketResult.orderId ?? null,
  };
}

// ---------------------------------------------------------------------------
// 실제 구매 흐름으로 발권 티켓 1장 만들기(수동 fixture 전용).
// 자동 시나리오 runner.mjs의 API 구매 경로와 같은 계약을 쓰되 브라우저 없이 API만 부른다.
// ---------------------------------------------------------------------------

function jwtPayload(token) {
  const part = String(token ?? '').split('.')[1];
  if (!part) return {};
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

async function ensureManualTicket({ c, origins, apiCall, fan, kubectlRun, log, now }) {
  const cookie = fan.cookies.map((x) => `${x.name}=${x.value}`).join('; ');
  const seed = readSeed(DEMO_SEED_FILE);
  const title = seed.productions.find((p) => p.key === 'e1').title;
  const eventId = kubectlRun([
    '-n', 'purchase', 'exec', 'deploy/demo-postgres', '--', 'psql', '-U', 'postgres', '-d', 'peaket_demo_core', '-Atc',
    `select e.id from event e join production p on p.id = e.production_id where p.title = ${sqlLiteral(title)} order by e.starts_at, e.id limit 1`,
  ]).trim();
  if (!/^[0-9a-f-]{36}$/.test(eventId)) throw new Error('티켓 fixture용 E-1 회차를 찾지 못했습니다.');

  const wallet = await apiCall('api', 'GET', '/v1/tickets?limit=100', undefined, cookie);
  const walletIds = new Set(Array.isArray(wallet.json?.items) ? wallet.json.items.map((t) => t.ticketId) : []);
  if (wallet.status === 200 && Array.isArray(wallet.json?.items)) {
    const existing = wallet.json.items.find((t) => t.eventId === eventId && t.status === 'ISSUED');
    if (existing?.ticketId) return { ticketId: existing.ticketId, orderId: null, ticketCount: 0, skipped: true };
  }

  let session = fan;
  // 본인인증(티켓 구매 scope)은 첫 구매 때 필요하다.
  let claims = jwtPayload(session.cookies.find((x) => x.name === '__Secure-peaket_at')?.value);
  if (!String(claims.scope ?? '').split(' ').includes('ticket:buy')) {
    const start = await apiCall('api', 'POST', '/v1/identity/verifications', { purpose: 'FIRST', next: '/my' }, cookie);
    if (start.status === 201 && typeof start.json?.verificationId === 'string') {
      const id = start.json.verificationId;
      const { secrets } = prepareDemoSecrets();
      const body = { v: 1, tx: id, outcome: 'VERIFIED', person: 'demo-jimin', birth: '2000-01-01', iat: Date.now() };
      const result = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
      const mac = createHmac('sha256', Buffer.from(secrets.idvSecret, 'base64')).update(`peaket-test-idv-result:v1:${result}`).digest('base64url');
      const done = await apiCall('api', 'POST', `/v1/identity/verifications/${id}/result`, { providerResult: { verificationId: id, result, mac } }, cookie);
      if (done.status !== 200 || done.json?.status !== 'VERIFIED') throw new Error(`티켓 fixture 본인인증 완료 실패: ${done.status} ${tail(done.text)}`);
    } else if (start.status !== 409) {
      throw new Error(`티켓 fixture 본인인증 시작 실패: ${start.status} ${tail(start.text)}`);
    }
    session = await demoAuth('fan', 'jimin');
    claims = jwtPayload(session.cookies.find((x) => x.name === '__Secure-peaket_at')?.value);
  }
  const liveCookie = session.cookies.map((x) => `${x.name}=${x.value}`).join('; ');
  const call = (hostKey, method, path, body, headers = {}) => apiCall(hostKey, method, path, body, liveCookie, headers);

  // 이전 실행이 중간에 멈췄어도 다시 시도할 수 있게 대기열 입장 상태만 비운다(주문·티켓은 건드리지 않음).
  const valkey = (args) => kubectlRun(['-n', 'purchase', 'exec', 'deploy/demo-valkey', '--', 'valkey-cli', ...args]).trim();
  await call('queue', 'DELETE', `/v1/queues/${eventId}/entries/me`, undefined, { origin: origins.queue }).catch(() => undefined);
  for (const key of valkey(['--scan', '--pattern', `q:adm:*:${eventId}`]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    valkey(['DEL', key]);
  }
  valkey(['DEL', `q:{event:${eventId}}:admitted`, `q:{event:${eventId}}:slot_of`, `q:{event:${eventId}}:req`]);

  // 회차 오픈 시각이 아직이면 기다린다(시드는 승인 요청 직전에 오픈을 2분 뒤로 둔다).
  const info = await call('api', 'GET', `/v1/events/${eventId}`);
  if (info.status !== 200) throw new Error(`티켓 fixture 회차 조회 실패: ${info.status}`);
  const openAt = Date.parse(info.json?.openAt ?? '');
  if (Number.isFinite(openAt) && Date.now() < openAt) {
    const waitMs = Math.min(openAt - Date.now() + 1_000, 150_000);
    log(`  회차 오픈을 ${Math.ceil(waitMs / 1000)}초 기다린다`);
    await sleep(waitMs);
  }

  // 대기열: 사전검증 → 진입 → 입장 승인
  const origin = origins.queue;
  const pre = await call('queue', 'POST', `/v1/queues/${eventId}/pre-verifications`, { deviceId: DEMO_DEVICE_ID }, { origin, 'content-type': 'application/json' });
  if (pre.status !== 201 || typeof pre.json?.preverifyToken !== 'string') throw new Error(`티켓 fixture 사전검증 실패: ${pre.status} ${tail(pre.text)}`);
  const entry = await call(
    'queue',
    'POST',
    `/v1/queues/${eventId}/entries`,
    { preverifyToken: pre.json.preverifyToken, deviceId: DEMO_DEVICE_ID, entryRequestId: randomUUID() },
    { origin, 'content-type': 'application/json' },
  );
  if (![200, 201, 202].includes(entry.status) || !entry.json) throw new Error(`티켓 fixture 대기열 진입 실패: ${entry.status} ${tail(entry.text)}`);
  const queueTicket = entry.json.queueTicket;
  if (!queueTicket) throw new Error(`티켓 fixture 대기열 응답에 queueTicket이 없습니다: ${tail(entry.text)}`);
  let admission;
  const deadline = Date.now() + 120_000;
  for (;;) {
    const res = await call(
      'queue',
      'POST',
      `/v1/queues/${eventId}/admission`,
      { queueTicket },
      { origin, 'content-type': 'application/json' },
    );
    const body = res.json ?? {};
    if (res.status === 200 && body.status === 'ADMITTED' && typeof body.admissionToken === 'string') {
      admission = body;
      break;
    }
    if (body.status === 'VERIFYING' || body.verification === 'REQUIRED') throw new Error('티켓 fixture 대기열이 사람 확인을 요구합니다.');
    if (Date.now() > deadline) throw new Error(`티켓 fixture 대기열 입장 시간 초과(status ${body.status ?? res.status})`);
    const wait = Number(body.retryAfterMs ?? (body.retryAfterSeconds ? body.retryAfterSeconds * 1000 : 1500));
    await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait, 5000) : 1500);
  }

  const signer = await makePurchaseSigner(admission);
  const holdPath = `/v1/events/${eventId}/holds`;
  let hold;
  let lastHold = '';
  for (const [a, b] of [['R1-9-9', 'R1-9-10'], ['R1-10-9', 'R1-10-10'], ['R1-11-9', 'R1-11-10'], ['R1-12-9', 'R1-12-10']]) {
    const seatIds = [demoUuid(`seat:${eventId}:${a}`), demoUuid(`seat:${eventId}:${b}`)];
    const holdBody = { seatIds, clientEphemeralPublicKey: signer.clientPublicKey };
    const holdSig = await signer.sign('POST', holdPath, holdBody);
    const res = await call('api', 'POST', holdPath, holdBody, { ...holdSig, 'idempotency-key': randomUUID(), 'content-type': 'application/json' });
    if (res.status === 201 && res.json?.holdId) {
      hold = res;
      break;
    }
    lastHold = `HTTP ${res.status} ${tail(res.text)}`;
  }
  if (!hold) throw new Error(`티켓 fixture 좌석 홀드 실패: ${lastHold}`);

  const orderPath = '/v1/orders';
  const orderBody = { holdId: hold.json.holdId, buyer: { name: '데모 지민', phone: '010-0000-0000' }, consents: { provisionToSeller: true, salesTerms: true, consentVersion: DEMO_CONSENT_VERSION } };
  const orderSig = await signer.sign('POST', orderPath, orderBody);
  const order = await call('api', 'POST', orderPath, orderBody, { ...orderSig, 'idempotency-key': randomUUID(), 'content-type': 'application/json' });
  if (order.status !== 201 || !order.json?.orderId) throw new Error(`티켓 fixture 주문 생성 실패: ${order.status} ${tail(order.text)}`);
  const orderId = order.json.orderId;

  const payPath = `/v1/orders/${orderId}/payments`;
  const payBody = { payMethod: 'CARD' };
  const paySig = await signer.sign('POST', payPath, payBody);
  const started = await call('api', 'POST', payPath, payBody, { ...paySig, 'idempotency-key': randomUUID(), 'content-type': 'application/json' });
  if (started.status !== 201) throw new Error(`티켓 fixture 결제 시작 실패: ${started.status} ${tail(started.text)}`);
  const attempt = started.json ?? {};
  const amount = attempt.checkout?.amount ?? order.json.amount;
  if (attempt.pg !== 'SIMULATOR' && attempt.pg !== 'PORTONE') throw new Error(`티켓 fixture가 모르는 PG를 받았습니다: ${attempt.pg}`);
  const auth =
    attempt.pg === 'PORTONE'
      ? simCall(kubectlRun, 'POST', '/sim/portone/authenticate', { orderId, amount, ...(attempt.checkout?.channelKey ? { channelKey: attempt.checkout.channelKey } : {}) })
      : simCall(kubectlRun, 'POST', '/sim/authenticate', { orderId, amount });
  const acceptPath = `/v1/orders/${orderId}/payment-acceptance`;
  const acceptBody =
    attempt.pg === 'PORTONE'
      ? { pg: 'PORTONE', paymentId: auth.paymentId, paymentToken: auth.paymentToken, txId: auth.txId, ...(attempt.attemptId ? { attemptId: attempt.attemptId } : {}) }
      : { pg: 'SIMULATOR', paymentKey: auth.paymentKey, amount, ...(attempt.attemptId ? { attemptId: attempt.attemptId } : {}) };
  const acceptSig = await signer.sign('POST', acceptPath, acceptBody);
  const accepted = await call('api', 'POST', acceptPath, acceptBody, { ...acceptSig, 'idempotency-key': randomUUID(), 'content-type': 'application/json' });
  if (accepted.status !== 202) throw new Error(`티켓 fixture 결제 승인 실패: ${accepted.status} ${tail(accepted.text)}`);

  const payDeadline = Date.now() + 90_000;
  for (;;) {
    const status = await call('api', 'GET', `/v1/orders/${orderId}/payment-status`);
    const s = status.json?.status;
    if (s === 'CONFIRMED' || s === 'APPROVED') break;
    if (s === 'FAILED') throw new Error(`티켓 fixture 결제 실패 상태: ${s}`);
    if (Date.now() > payDeadline) throw new Error(`티켓 fixture 결제 상태 대기 시간 초과(${s ?? status.status})`);
    await sleep(500);
  }

  const issueDeadline = Date.now() + 90_000;
  for (;;) {
    const list = await call('api', 'GET', '/v1/tickets?limit=100');
    if (list.status === 200 && Array.isArray(list.json?.items)) {
      const issued = list.json.items.filter((t) => t.eventId === eventId && t.status === 'ISSUED' && !walletIds.has(t.ticketId));
      if (issued.length > 0) return { ticketId: issued[0].ticketId, orderId, ticketCount: issued.length };
    }
    if (Date.now() > issueDeadline) throw new Error('티켓 fixture 발권 대기 시간 초과');
    await sleep(1000);
  }
}

async function makePurchaseSigner(admission) {
  const claims = admissionClaims(admission.admissionToken);
  if (!claims) throw new Error('티켓 fixture 입장 토큰에서 claims를 읽지 못했습니다.');
  if (!admission.serverEcdhPublicKey) throw new Error('티켓 fixture 입장 응답에 서버 ECDH 공개키가 없습니다.');
  const pair = await createClientKeyPair(globalThis.crypto.subtle);
  const secret = await sharedSecret(globalThis.crypto.subtle, pair.privateKey, admission.serverEcdhPublicKey);
  const key = await requestKey(globalThis.crypto.subtle, secret, claims.jti);
  let seq = 0;
  return {
    clientPublicKey: pair.publicKey,
    async sign(method, pathAndQuery, body) {
      seq += 1;
      const bytes = body === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(body));
      return {
        'x-admission-token': admission.admissionToken,
        'x-purchase-seq': String(seq),
        'x-purchase-mac': await purchaseMac(globalThis.crypto.subtle, key, method, pathAndQuery, seq, bytes),
      };
    },
  };
}

function simCall(kubectlRun, method, path, body) {
  const script = `const fs=require('fs');const env=Object.fromEntries(fs.readFileSync('/etc/peaket/bundle/payment-svc.env','utf8').split('\\n').filter(Boolean).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)]}));const auth='Basic '+Buffer.from(env.PEAKET_PG_SIM_SECRET_KEY+':').toString('base64');fetch('http://pg-simulator.purchase.svc.cluster.local:8790'+${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{authorization:auth${body === undefined ? '' : ",'content-type':'application/json'"}},${body === undefined ? '' : `body:${JSON.stringify(JSON.stringify(body))}`}}).then(async r=>{const t=await r.text();console.log(JSON.stringify({status:r.status,text:t}))}).catch(e=>{console.log(JSON.stringify({status:0,text:String(e)}));process.exit(1)})`;
  const out = kubectlRun(['-n', 'purchase', 'exec', 'deploy/bundle', '--', 'node', '-e', script]);
  let parsed;
  try {
    parsed = JSON.parse(out.trim());
  } catch {
    throw new Error(`티켓 fixture 모의 결제 응답을 읽지 못했습니다: ${tail(out, 400)}`);
  }
  if (parsed.status < 200 || parsed.status >= 300) throw new Error(`티켓 fixture 모의 결제 호출 실패(${method} ${path}): ${parsed.status} ${tail(parsed.text, 300)}`);
  try {
    return parsed.text ? JSON.parse(parsed.text) : undefined;
  } catch {
    return parsed.text;
  }
}
