// 시험 회차를 진짜 길로 만든다: 파트너 공연 등록 → 좌석맵 → 이미지 → 판매 승인 요청 → 관제 승인 → 오픈까지 기다리기.
// 일정은 규칙(오픈 < 판매 종료 = 시작 − 24시간 ≤ 입장 시작) 안에서 가장 촘촘하게 잡는다. 현장 스태프는 입장 3시간 전부터
// 로그인할 수 있어, 오픈 한 시간 뒤를 입장 시작으로 두면 시각을 고치지 않고도 판매와 입장을 이어서 볼 수 있다.
import { randomUUID } from 'node:crypto';
import { deflateSync, crc32 } from 'node:zlib';
import { FlowHttpError } from './http.mjs';
import { lit } from './stage.mjs';
import { waitFor, waitUntilTime } from './wait.mjs';

export const TITLE_PREFIX = '[흐름 시험]';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 등록부터 승인까지(이미지 처리 포함) 걸리는 시간보다 넉넉히 */
const OPEN_IN_MS = 90_000;
/** 다른 공연과 오픈이 5분 안으로 겹치면 서버가 뒤 시각을 권한다. 그 시각이 이보다 멀면 기다리지 않고 멈춘다 */
const LONGEST_OPEN_WAIT_MS = 20 * MINUTE;
const PRODUCER = '(주)스텔라엔터테인먼트';

const iso = (ms) => new Date(ms).toISOString();

/**
 * 회차 일정. 판매는 한 시간 동안 열리고, 판매가 끝나는 때가 입장 시작이다
 * @param {{ saleMs?: number, entryAfterSaleMs?: number }} [o] 매표소처럼 판매가 끝난 뒤를 볼 때만 줄인다. 공연 시작은 늘 판매 종료 + 24시간이다
 */
export function scheduleOf(openAtMs, { saleMs = HOUR, entryAfterSaleMs = 0 } = {}) {
  const saleEndsAt = openAtMs + saleMs;
  const entryOpensAt = saleEndsAt + entryAfterSaleMs;
  const startsAt = saleEndsAt + 24 * HOUR;
  return { openAt: iso(openAtMs), entryOpensAt: iso(entryOpensAt), startsAt: iso(startsAt), endsAt: iso(startsAt + 2 * HOUR) };
}

/**
 * 등급마다 네모난 구역 하나를 두는 작은 좌석맵
 * @param {readonly { tierId: string, name: string, price: number, rows: number, seatsPerRow: number, gateZone: string, marks?: Record<number, object> }[]} tiers
 *   marks는 몇 번째 좌석에 덧붙일 칸이다(예: { 0: { restrictedView: true }, 1: { wheelchair: true } })
 */
export function seatmapOf(tiers) {
  let index = 0;
  const sections = tiers.map((tier, at) => {
    const top = 40 + at * 260;
    const from = index;
    const seats = [];
    for (let row = 1; row <= tier.rows; row += 1) {
      for (let number = 1; number <= tier.seatsPerRow; number += 1) {
        seats.push({ seatId: `${tier.tierId}-${row}-${number}`, index, row: String(row), number, x: 40 + number * 30, y: top + 20 + row * 30, tierId: tier.tierId, ...tier.marks?.[index - from] });
        index += 1;
      }
    }
    const right = 80 + tier.seatsPerRow * 30;
    const bottom = top + 60 + tier.rows * 30;
    return {
      sectionId: `${tier.tierId}1`,
      name: `${tier.name}구역`,
      level: '1',
      shape: { kind: 'RECT', points: [[20, top], [right, top], [right, bottom], [20, bottom]] },
      label: { x: 40, y: top + 10 },
      tierId: tier.tierId,
      gateZone: tier.gateZone,
      seatIndexRange: { from, to: index - 1 },
      fillRule: { method: 'GRID', rows: tier.rows, seatsPerRow: tier.seatsPerRow },
      seats,
    };
  });
  return { layoutVersion: 0, canvas: { width: 1200, height: 60 + tiers.length * 260 }, priceTiers: tiers.map(({ tierId, name, price }) => ({ tierId, name, price })), sections };
}

export const DEFAULT_TIERS = Object.freeze([
  { tierId: 'R', name: 'R석', price: 66_000, rows: 3, seatsPerRow: 8, gateZone: '동문' },
  { tierId: 'S', name: 'S석', price: 44_000, rows: 2, seatsPerRow: 8, gateZone: '서문' },
]);

/** 한 가지 색으로 채운 PNG. 심사에는 포스터와 상세 이미지가 있어야 한다 */
export function solidPng(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [size, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([r, g, b]))]);
  const pixels = Buffer.alloc(row.length * height, row);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

async function registerProduction(stage, partner, { title, openInMs, perPersonLimit, eventOptions, schedule, artists }) {
  const [place] = stage.rows('core', `select id from place where name = '피켓 아레나' limit 1`);
  if (place === undefined) throw new Error("공연장 '피켓 아레나'가 없습니다");
  const register = (openAtMs) =>
    partner.client.call('공연 등록', 'POST /v1/partner/productions', {
      headers: { 'idempotency-key': randomUUID() },
      body: {
        title,
        genre: '콘서트',
        ageRating: '전체 관람가',
        runningMinutes: 120,
        placeId: place.id,
        artists,
        kopisFields: { producer: PRODUCER },
        // 오픈 직후 묶음은 끈다. 켜면 오픈하고 몇 초 동안 진입이 미뤄져 흐름이 그만큼 길어진다
        events: [{ ...scheduleOf(openAtMs, schedule), perPersonLimit, seatAssignment: 'PICK', lobbyShuffle: true, openBatch: false, ...eventOptions }],
      },
    });
  const wanted = Date.now() + openInMs;
  try {
    return { openAtMs: wanted, ...(await register(wanted)).body };
  } catch (e) {
    const suggested = e instanceof FlowHttpError ? Date.parse(e.body?.suggestedOpenAt ?? '') : NaN;
    if (Number.isNaN(suggested) || suggested - Date.now() > LONGEST_OPEN_WAIT_MS) throw e;
    return { openAtMs: suggested, ...(await register(suggested)).body };
  }
}

async function uploadImages(partner, productionId) {
  for (const [kind, width, height, color] of [['POSTER', 800, 1_120, [38, 70, 83]], ['DETAIL', 800, 600, [42, 157, 143]]]) {
    const form = new FormData();
    form.set('kind', kind);
    form.set('alt', `흐름 시험 ${kind === 'POSTER' ? '포스터' : '상세 이미지'}`);
    form.set('file', new Blob([solidPng(width, height, color)], { type: 'image/png' }), `${kind.toLowerCase()}.png`);
    await partner.client.call('공연 이미지 올리기', `POST /v1/partner/productions/${productionId}/images`, { form, headers: { 'x-requested-with': 'peaket-partner', 'idempotency-key': randomUUID() } });
  }
}

/** 저장된 판매자 정보를 그대로 보낸다. 다른 값을 보내면 소유자의 파트너사에 변경 검토가 생긴다 */
function sellerOf(stage, productionId) {
  const [seller] = stage.rows(
    'core',
    `select p.legal_name as "legalName", p.representative, p.address, p.phone, p.email, p.business_reg_no as "businessRegNo", p.mail_order_report_no as "mailOrderReportNo"
       from promoter p join production d on d.promoter_id = p.id where d.id = ${lit(productionId)}`,
  );
  return seller;
}

/**
 * 판매 승인까지 끝난 새 회차. 오픈은 아직이다(waitForOpen).
 * @param {{ stage: any, partner: any, ops: any, title: string, tiers?: typeof DEFAULT_TIERS, openInMs?: number, perPersonLimit?: number, eventOptions?: object, schedule?: { saleMs?: number, entryAfterSaleMs?: number } }} o
 *   partner는 stella-admin, ops는 operator 이상(minho)의 로그인. eventOptions는 회차 등록 본문에 덮어쓸 칸이고, schedule은 scheduleOf의 선택지다
 */
export async function createSellableEvent({ ops, ...options }) {
  const event = await submitEvent(options);
  await ops.client.call('판매 승인', `POST /v1/ops/sale-reviews/${event.productionId}/approvals`, { body: { scales: [{ eventId: event.eventId, scale: 'SMALL' }] } });
  return event;
}

/** 판매 승인을 요청하고 기다리는 새 공연. artists에 없는 이름을 적으면 운영자가 이어야 승인된다 */
export async function submitEvent({ stage, partner, title, tiers = DEFAULT_TIERS, openInMs = OPEN_IN_MS, perPersonLimit = 4, eventOptions = {}, schedule = {}, artists = [] }) {
  const fullTitle = `${TITLE_PREFIX} ${title}`;
  const { productionId, eventIds, openAtMs } = await registerProduction(stage, partner, { title: fullTitle, openInMs, perPersonLimit, eventOptions, schedule, artists });
  await partner.client.call('좌석맵 저장', `PUT /v1/partner/productions/${productionId}/seatmap`, { headers: { 'if-match': '"0"' }, body: seatmapOf(tiers) });
  await uploadImages(partner, productionId);
  await partner.client.call('판매 승인 요청', `POST /v1/partner/productions/${productionId}/sale-review`, {
    headers: { 'idempotency-key': randomUUID() },
    // 정산 계좌는 보내지 않는다. 이미 등록된 파트너사의 계좌를 바꾸지 않으려는 것이다
    body: { seller: sellerOf(stage, productionId), accessibleSeating: { confirmed: true, shortfallReason: 'OTHER', note: '흐름 시험용 좌석맵' } },
  });
  const eventId = eventIds[0];
  return { productionId, eventId, promoterId: promoterOf(stage, eventId), title: fullTitle, tiers, ...scheduleOf(openAtMs, schedule), openAtMs };
}

const promoterOf = (stage, eventId) => stage.rows('core', `select promoter_id as id from event where id = ${lit(eventId)}`)[0].id;

/**
 * 오픈 시각이 지나고 팬이 보는 대기 상태도 '판매 중'이 될 때까지 기다린다(상태는 오픈 전에도 '판매 중'이라 시각을 함께 본다)
 * @param {import('./http.mjs').Client} client 아무 팬
 */
export async function waitForOpen(client, event) {
  await waitUntilTime(event.openAtMs + 1_000);
  let seen;
  return waitFor(
    '판매 시작',
    async () => {
      const { status, body } = await client.call('판매 상태', `GET /v1/queues/${event.eventId}/segment-states/0.json`, { expected: [200, 404, 503] });
      seen = body?.saleStatus ?? status;
      return seen === 'ON_SALE' ? body : undefined;
    },
    { timeoutMs: 2 * MINUTE, detail: () => seen },
  );
}

/**
 * 팬에게 공개된 좌석맵의 좌석. 서버가 새로 매긴 좌석 ID를 쓴다
 * @returns {Promise<{ seatId: string, tierId: string, sectionId: string }[]>}
 */
export async function publishedSeats(client, eventId) {
  // 서버가 바쁘면 잠깐 503을 준다. 화면처럼 조금 쉬고 다시 묻는다
  const state = await waitFor('공개된 판매 상태', async () => {
    const { status, body } = await client.call('판매 상태', `GET /v1/queues/${eventId}/segment-states/0.json`, { expected: [200, 503] });
    return status === 200 ? body : undefined;
  }, { timeoutMs: MINUTE, everyMs: 2_000 });
  const { body: layout } = await client.call('공개 좌석맵', `GET ${state.seatmapLayoutPath}`);
  return layout.sections.flatMap((section) => section.seats.seatId.map((seatId, i) => ({ seatId, sectionId: section.sectionId, tierId: layout.tiers[section.seats.tier[i]] })));
}
