// 로컬 호스트 dev 스택용 콘텐츠 시드(2026-12-18).
// 공연 이미지·추가 공연(예정/판매 중/매진/종료)·홈 테마·굿즈 상품을 결정적 ID로 채운다.
// 같은 시드를 다시 적용해도 행이 늘지 않고, 이미지 파생본은 없을 때만 만든다.
import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoUuid, readSeed } from './demo-auth.mjs';
import { INVESTIGATION_EVENT_ID } from './dev-investigation.mjs';
import { soldOutNoticeCommands } from './queue-state.mjs';

const ROOT = resolveRoot();
const SRC_PRODUCTIONS = [
  {
    key: 'winter-chamber',
    productionId: 'b0000001-0000-4000-8000-000000000001',
    eventId: 'e0000001-0000-4000-8000-000000000001',
    title: '겨울 실내악의 밤',
    genre: '클래식',
    ageRating: '전체 관람가',
    runningMinutes: 100,
    placeName: '피켓 아레나',
    placeAddress: '서울특별시 예시구 아레나로 1',
    description: '현악 사중주와 피아노가 함께하는 겨울 실내악 무대. 따뜻한 조명 아래에서 익숙한 클래식 선율을 가까이에서 만나 보세요.',
    status: 'UPCOMING',
    openOffsetHours: 36,
    startOffsetHours: 288,
    durationMinutes: 100,
    poster: { id: 'c0000001-0000-4000-8000-000000000001', source: 'poster-winter-light.webp' },
    detail: { id: 'c0000001-0000-4000-8000-000000000002', source: 'detail-winter-light.webp', alt: '겨울 실내악 무대 전경' },
    interest: 34,
  },
  {
    key: 'midsummer-dream',
    productionId: 'b0000002-0000-4000-8000-000000000002',
    eventId: 'e0000002-0000-4000-8000-000000000002',
    title: '한여름 밤의 꿈',
    genre: '연극',
    ageRating: '만 12세 이상',
    runningMinutes: 120,
    placeName: '피켓 소극장',
    placeAddress: '서울특별시 예시구 극장로 3',
    description: '셰익스피어의 낭만 코미디를 현대적인 무대 언어로 다시 풀어낸 연극. 숲속에서 벌어지는 사랑과 장난의 밤을 유쾌하게 따라갑니다.',
    status: 'ON_SALE',
    openOffsetHours: -2,
    startOffsetHours: 120,
    durationMinutes: 120,
    poster: { id: 'c0000002-0000-4000-8000-000000000001', source: 'poster-window-play.webp' },
    detail: { id: 'c0000002-0000-4000-8000-000000000002', source: 'detail-window-play.webp', alt: '한여름 밤의 꿈 무대 전경' },
    interest: 52,
  },
  {
    key: 'bampop-solo',
    productionId: 'b0000003-0000-4000-8000-000000000003',
    eventId: 'e0000003-0000-4000-8000-000000000003',
    title: 'BAM POP 단독 콘서트',
    genre: '콘서트',
    ageRating: '만 7세 이상',
    runningMinutes: 150,
    placeName: '피켓 홀',
    placeAddress: '서울특별시 예시구 홀로 4',
    description: 'BAM POP이 준비한 연말 단독 콘서트. 라이브 밴드와 함께 밴드의 대표곡을 새로운 편곡으로 선보입니다.',
    status: 'SOLD_OUT',
    openOffsetHours: -1,
    startOffsetHours: 96,
    durationMinutes: 150,
    poster: { id: 'c0000003-0000-4000-8000-000000000001', source: 'poster-bampop-solo.webp' },
    detail: { id: 'c0000003-0000-4000-8000-000000000002', source: 'detail-bampop-solo.webp', alt: 'BAM POP 콘서트 무대 전경' },
    interest: 88,
  },
  {
    key: 'winter-indie',
    productionId: 'b0000004-0000-4000-8000-000000000004',
    eventId: 'e0000004-0000-4000-8000-000000000004',
    title: '겨울 인디 음악회',
    genre: '콘서트',
    ageRating: '전체 관람가',
    runningMinutes: 120,
    placeName: '피켓 야외무대',
    placeAddress: '서울특별시 예시구 공원로 2',
    description: '겨울밤 야외무대에서 열린 인디 밴드들의 합동 공연. 따뜻한 조명과 어쿠스틱 사운드가 어우러진 무대였습니다.',
    status: 'ENDED',
    openOffsetHours: -240,
    startOffsetHours: -48,
    durationMinutes: 120,
    poster: { id: 'c0000004-0000-4000-8000-000000000001', source: 'poster-candle-christmas.webp' },
    detail: { id: 'c0000004-0000-4000-8000-000000000002', source: 'detail-candle-christmas.webp', alt: '겨울 인디 음악회 무대 전경' },
    interest: 27,
  },
  {
    key: 'standup-night',
    productionId: 'b0000005-0000-4000-8000-000000000005',
    eventId: 'e0000005-0000-4000-8000-000000000005',
    title: '스탠드업 코미디 나이트',
    genre: '기타',
    ageRating: '만 15세 이상',
    runningMinutes: 90,
    placeName: '피켓 아레나',
    placeAddress: '서울특별시 예시구 아레나로 1',
    description: '개성 있는 코미디언 다섯 팀이 한자리에 모이는 스탠드업 코미디 쇼. 오늘 밤 가장 웃음이 많은 자리를 예약해 보세요.',
    status: 'UPCOMING',
    openOffsetHours: 72,
    startOffsetHours: 432,
    durationMinutes: 90,
    poster: { id: 'c0000005-0000-4000-8000-000000000001', source: 'poster-no-exit.webp' },
    detail: { id: 'c0000005-0000-4000-8000-000000000002', source: 'detail-no-exit.webp', alt: '스탠드업 코미디 나이트 무대 전경' },
    interest: 41,
  },
  {
    // 부정 거래 조사를 볼 회차(dev-investigation.mjs). 시험 자료의 시각이 오픈 시각에 묶여 있어, 처음 정한 일정을 다시 켜도 그대로 둔다
    key: 'jazz-night',
    keepsSchedule: true,
    productionId: 'b0000006-0000-4000-8000-000000000006',
    eventId: INVESTIGATION_EVENT_ID,
    title: '겨울밤 재즈 클럽',
    genre: '콘서트',
    ageRating: '만 12세 이상',
    runningMinutes: 110,
    placeName: '피켓 아레나',
    placeAddress: '서울특별시 예시구 아레나로 1',
    description: '재즈 쿼텟과 보컬이 함께하는 겨울밤 무대. 스탠더드 명곡과 자작곡을 가까운 자리에서 만나 보세요.',
    status: 'ON_SALE',
    openOffsetHours: -3,
    startOffsetHours: 24 * 60,
    durationMinutes: 110,
    poster: { id: 'c0000006-0000-4000-8000-000000000001', source: 'poster-jazz-night.webp' },
    detail: { id: 'c0000006-0000-4000-8000-000000000002', source: 'detail-jazz-night.webp', alt: '겨울밤 재즈 클럽 무대 전경' },
    interest: 22,
  },
];

const PRODUCTS = [
  {
    id: 'd0000001-0000-4000-8000-000000000001',
    slug: 'lumen-lightstick',
    name: 'LUMEN 공식 응원봉',
    source: 'goods-lumen-lightstick.webp',
    price: 35000,
    shippingFee: 3000,
    limitedQty: 500,
    stock: 184,
    sale: 'ON_SALE',
    fulfillments: ['DELIVERY', 'PICKUP'],
    perAccountLimit: 2,
    options: [{ name: '색상', values: ['화이트', '블랙'] }],
    descriptionText: 'LUMEN 콘서트 2026 서울 공연에서 사용할 수 있는 공식 응원봉입니다. 공연장 현장 수령과 택배 배송을 모두 선택할 수 있습니다.',
    pickup: true,
  },
  {
    id: 'd0000002-0000-4000-8000-000000000002',
    slug: 'lumen-hoodie',
    name: 'LUMEN 응원 후드',
    source: 'goods-lumen-hoodie.webp',
    price: 69000,
    shippingFee: 3000,
    limitedQty: 220,
    stock: 73,
    sale: 'ON_SALE',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 2,
    options: [{ name: '사이즈', values: ['M', 'L', 'XL'] }],
    descriptionText: '따뜻한 기모 안감의 LUMEN 공식 후드입니다. 공연 당일뿐 아니라 일상에서도 편하게 입을 수 있습니다.',
  },
  {
    id: 'd0000003-0000-4000-8000-000000000003',
    slug: 'lumen-photocard',
    name: 'LUMEN 공식 포토카드 세트',
    source: 'goods-lumen-photocard.webp',
    price: 12000,
    shippingFee: 3000,
    limitedQty: 300,
    stock: 0,
    sale: 'SOLD_OUT',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 3,
    descriptionText: 'LUMEN 콘서트 2026 서울 공식 포토카드 8종 세트. 한정 수량으로 준비되어 현재 품절되었습니다.',
  },
  {
    id: 'd0000004-0000-4000-8000-000000000004',
    slug: 'lumen-photobook',
    name: 'LUMEN 투어 포토북',
    source: 'goods-lumen-photobook.webp',
    price: 28000,
    shippingFee: 3000,
    limitedQty: 150,
    stock: 46,
    sale: 'ON_SALE',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 2,
    descriptionText: '투어 리허설과 무대 뒤 순간을 담은 120페이지 포토북입니다.',
  },
  {
    id: 'd0000005-0000-4000-8000-000000000005',
    slug: 'lumen-seat-cushion',
    name: 'LUMEN 좌석 쿠션',
    source: 'goods-lumen-seatcushion.webp',
    price: 22000,
    shippingFee: 3000,
    limitedQty: 400,
    stock: 211,
    sale: 'ON_SALE',
    fulfillments: ['DELIVERY', 'PICKUP'],
    perAccountLimit: 2,
    descriptionText: '공연 관람을 더 편안하게 해 주는 접이식 좌석 쿠션입니다.',
    pickup: true,
  },
  {
    id: 'd0000006-0000-4000-8000-000000000006',
    slug: 'festival-tshirt',
    name: '가을 야외 페스티벌 티셔츠',
    source: 'goods-redzone-tshirt.webp',
    price: 42000,
    shippingFee: 3500,
    limitedQty: 260,
    stock: 97,
    sale: 'ON_SALE',
    fulfillments: ['DELIVERY', 'PICKUP'],
    perAccountLimit: 2,
    options: [{ name: '사이즈', values: ['S', 'M', 'L'] }],
    descriptionText: '가을 야외 페스티벌 공식 티셔츠. 부드러운 면 소재로 제작했습니다.',
    pickup: true,
  },
  {
    id: 'd0000007-0000-4000-8000-000000000007',
    slug: 'bampop-lp',
    name: 'BAM POP 정규 LP',
    source: 'goods-bampop-lp.webp',
    price: 48000,
    shippingFee: 4000,
    limitedQty: 180,
    stock: 180,
    sale: 'UPCOMING',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 1,
    descriptionText: 'BAM POP 단독 콘서트에 맞춰 공개되는 정규 앨범 한정반 LP입니다.',
  },
  {
    id: 'd0000008-0000-4000-8000-000000000008',
    slug: 'bampop-mug',
    name: 'BAM POP 머그컵',
    source: 'goods-bampop-mug.webp',
    price: 19000,
    shippingFee: 3000,
    limitedQty: 250,
    stock: 250,
    sale: 'UPCOMING',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 2,
    descriptionText: 'BAM POP 로고를 담은 세라믹 머그컵입니다.',
  },
  {
    id: 'd0000009-0000-4000-8000-000000000009',
    slug: 'winter-blanket',
    name: '겨울 한정 블랭킷',
    source: 'goods-winter-blanket.webp',
    price: 39000,
    shippingFee: 3000,
    limitedQty: 140,
    stock: 0,
    sale: 'SOLD_OUT',
    fulfillments: ['DELIVERY', 'PICKUP'],
    perAccountLimit: 2,
    descriptionText: '겨울 공연 시즌 한정으로 제작된 포근한 담요입니다.',
    pickup: true,
  },
  {
    id: 'd0000010-0000-4000-8000-000000000010',
    slug: 'rain-umbrella',
    name: 'RAIN 시그니처 우산',
    source: 'goods-rain-umbrella.webp',
    price: 26000,
    shippingFee: 3000,
    limitedQty: 320,
    stock: 128,
    sale: 'ON_SALE',
    fulfillments: ['DELIVERY', 'PICKUP'],
    perAccountLimit: 2,
    descriptionText: 'RAIN 콘서트 공식 우산. 가볍고 튼튼한 자동 개폐식 우산입니다.',
    pickup: true,
  },
  {
    id: 'd0000011-0000-4000-8000-000000000011',
    slug: 'swan-musicbox',
    name: 'SWAN 오르골',
    source: 'goods-swan-musicbox.webp',
    price: 32000,
    shippingFee: 3000,
    limitedQty: 100,
    stock: 12,
    sale: 'ENDED',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 2,
    descriptionText: 'SWAN 공연의 대표 선율을 담은 목재 오르골입니다.',
  },
  {
    id: 'd0000012-0000-4000-8000-000000000012',
    slug: 'swan-tote',
    name: 'SWAN 에코 토트백',
    source: 'goods-swan-tote.webp',
    price: 24000,
    shippingFee: 3000,
    limitedQty: 200,
    stock: 0,
    sale: 'SOLD_OUT',
    fulfillments: ['DELIVERY'],
    perAccountLimit: 3,
    descriptionText: '재생 면 원단으로 만든 SWAN 공식 에코 토트백입니다.',
  },
];

const THEMES = [
  {
    id: 'f0000001-0000-4000-8000-000000000001',
    name: '겨울에 만나요',
    sortOrder: 0,
    productionIds: [
      '01a28a76-40fe-73d6-83e3-5692938a4b25',
      '01a28a76-4133-79c8-907b-a2ea4fdb655d',
      'b0000001-0000-4000-8000-000000000001',
      'b0000002-0000-4000-8000-000000000002',
    ],
  },
  {
    id: 'f0000002-0000-4000-8000-000000000002',
    name: '지금 가장 뜨거운 무대',
    sortOrder: 1,
    productionIds: [
      '01a28a76-4121-74f4-b23b-e1597e814e88',
      '01a28a76-4145-76fa-935d-af01f01e0ea0',
      'b0000003-0000-4000-8000-000000000003',
      'b0000005-0000-4000-8000-000000000005',
    ],
  },
];

function resolveRoot() {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

const lit = (v) => `'${String(v).replaceAll("'", "''")}'`;
const sqlTextArray = (values) => (values.length === 0 ? "'{}'::text[]" : `array[${values.map((v) => `${lit(v)}::text`).join(', ')}]::text[]`);

/** @param {ReadonlyMap<string, Date>} [firstOpens] 일정을 지키는 회차(keepsSchedule)가 이미 있으면 그 오픈 시각 */
export function devContentPlan(now = new Date(), firstOpens = new Map()) {
  const at = (hours) => new Date(now.getTime() + hours * 3_600_000);
  const kstDate = (d) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const productions = SRC_PRODUCTIONS.map((spec) => {
    const openAt = (spec.keepsSchedule && firstOpens.get(spec.eventId)) || at(spec.openOffsetHours);
    const startsAt = new Date(openAt.getTime() + (spec.startOffsetHours - spec.openOffsetHours) * 3_600_000);
    const endsAt = new Date(startsAt.getTime() + spec.runningMinutes * 60_000);
    const entryOpensAt = new Date(startsAt.getTime() - 60 * 60_000);
    const saleEndsAt = new Date(startsAt.getTime() - 24 * 60 * 60_000);
    return {
      ...spec,
      openAt,
      startsAt,
      endsAt,
      entryOpensAt,
      saleEndsAt,
      periodStart: kstDate(startsAt),
      periodEnd: kstDate(endsAt),
      posterAlt: `${spec.title} 포스터`,
    };
  });
  const products = PRODUCTS.map((spec) => {
    let saleStartsAt;
    let saleEndsAt;
    if (spec.sale === 'UPCOMING') {
      saleStartsAt = at(48);
      saleEndsAt = at(24 * 30);
    } else if (spec.sale === 'ENDED') {
      saleStartsAt = at(-24 * 30);
      saleEndsAt = at(-24);
    } else {
      saleStartsAt = at(-24 * 5);
      saleEndsAt = at(24 * 20);
    }
    return { ...spec, saleStartsAt, saleEndsAt };
  });
  return { productions, products, themes: THEMES };
}

async function ensureDerivatives(sourcePath, outDir, sharp) {
  if (!existsSync(sourcePath)) return;
  const widths = [320, 640, 960, 1280];
  const missing = [];
  for (const width of widths) for (const format of ['webp', 'avif']) if (!existsSync(join(outDir, `${width}.${format}`))) missing.push({ width, format });
  if (missing.length === 0) return;
  mkdirSync(outDir, { recursive: true });
  for (const { width, format } of missing) {
    const out = join(outDir, `${width}.${format}`);
    const pipeline = sharp(sourcePath).resize({ width, withoutEnlargement: false });
    if (format === 'avif') await pipeline.avif({ quality: 45, effort: 0 }).toFile(out);
    else await pipeline.webp({ quality: 68, effort: 1 }).toFile(out);
  }
}

/**
 * 스냅샷의 스태프 배정을 팬 계정에서 스태프 전용 계정으로 옮긴다(ADR-0490). 스태프 계정은 같은 로그인 수단으로 만든다.
 * 스냅샷이 계정을 나누기 전에 떠져, 옮기지 않으면 휴대폰 승인이 403 staff-assignment-missing이다. 옮긴 뒤에는 할 일이 없다.
 */
export const STAFF_ACCOUNT_SQL = `
do $$
declare
  fan record;
  staff uuid;
begin
  for fan in
    select distinct a.id, a.email, a.nickname, p.provider, p.provider_user_id
      from staff_assignment s
      join account a on a.id = s.account_id and a.kind = 'fan'
      join account_provider p on p.account_id = a.id
     where s.status = 'ASSIGNED'
  loop
    select account_id into staff from staff_login_provider where provider = fan.provider and provider_user_id = fan.provider_user_id;
    if staff is null then
      staff := gen_random_uuid();
      insert into account (id, kind, status, nickname, email, email_verified, created_at) values (staff, 'staff', 'ACTIVE', fan.nickname, fan.email, true, now());
      insert into staff_login_provider (account_id, provider, provider_user_id, linked_at) values (staff, fan.provider, fan.provider_user_id, now());
    end if;
    update staff_assignment s set account_id = staff
     where s.account_id = fan.id and s.status = 'ASSIGNED'
       and not exists (select 1 from staff_assignment o where o.event_id = s.event_id and o.account_id = staff);
  end loop;
end $$`;

/** 게이트 구역 없이 발권된 스냅샷 티켓에 좌석 값(없으면 구역 값)을 채운다. 비어 있으면 스캐너가 모두 거절한다(ADR-0524) */
export async function fillTicketGateZones({ psql, psqlValue }) {
  const ticket = 'peaket_demo_ticket';
  const seats = JSON.parse((await psqlValue(ticket, `select coalesce(json_agg(distinct jsonb_build_object('event', event_id, 'seat', seat_id)), '[]') from ticket where gate_zone = ''`)) || '[]');
  if (seats.length === 0) return;
  const zones = await psqlValue(
    'peaket_demo_core',
    `select coalesce(json_agg(json_build_object('event', e.id, 'seat', s.seat_key, 'zone', coalesce(s.gate_zone, c.gate_zone))), '[]')
       from jsonb_to_recordset(${lit(JSON.stringify(seats))}::jsonb) as t(event uuid, seat uuid)
       join event e on e.id = t.event
       join seat s on s.venue_id = e.venue_id and s.seat_key = t.seat
       join section c on c.venue_id = s.venue_id and c.section_key = s.section_key
      where coalesce(s.gate_zone, c.gate_zone) is not null`,
  );
  await psql(
    ticket,
    `update ticket set gate_zone = z.zone
       from jsonb_to_recordset(${lit(zones)}::jsonb) as z(event uuid, seat uuid, zone text)
      where ticket.event_id = z.event and ticket.seat_id = z.seat and ticket.gate_zone = ''`,
  );
}

/** 회차 ID로 파티션을 나누는 표. 파티션은 UUIDv7에 든 달마다 있어, 손으로 정한 시드 회차 ID(e0000001-…)는 들어갈 곳이 없다 */
const SEED_EVENT_PARTITIONS = Object.freeze([
  { db: 'peaket_demo_purchase', table: 'seat_hold' },
  { db: 'peaket_demo_ticket', table: 'scan_event' },
  { db: 'peaket_demo_ticket', table: 'scanner_change' },
]);

/** 시드 회차 ID 범위의 파티션을 만든다. 주인은 부모 표와 같게 둔다(서비스 역할이 정비할 수 있게) */
function seedEventPartitionSql(table) {
  const partition = `${table}_dev_seed`;
  return `do $$
begin
  if to_regclass('${partition}') is null then
    create table ${partition} partition of ${table} for values from ('e0000000-0000-0000-0000-000000000000') to ('e0000100-0000-0000-0000-000000000000');
    execute format('alter table ${partition} owner to %I', (select tableowner from pg_tables where schemaname = current_schema() and tablename = '${table}'));
  end if;
end $$`;
}

/** 콘텐츠 시드의 주인. 관제용 더미 공연처럼 날짜가 더 이른 다른 기획사 공연이 있어도 늘 시드의 첫 기획사다 */
export function seedPromoterId() {
  return demoUuid(`promoter:${readSeed().promoters[0].key}`);
}

/** 시드가 본으로 삼을 공연·회차를 찾는 질의. 모두 그 기획사 것만 본다(남의 회차에 공연·굿즈가 묶이지 않게) */
export function seedSourceQueries(promoterId) {
  const isOwn = `promoter_id = ${lit(promoterId)}::uuid`;
  return {
    templateProduction: `select id from production where sale_review = 'APPROVED' and ${isOwn} order by created_at limit 1`,
    venueOfPlace: (placeName) => `select e.venue_id from event e join production p on p.id = e.production_id join place pl on pl.id = p.place_id where pl.name = ${lit(placeName)} and e.${isOwn} order by e.starts_at limit 1`,
    seatmapSourceEvent: (venueId, eventId) => `select id from event where venue_id = ${lit(venueId)}::uuid and id <> ${lit(eventId)}::uuid and ${isOwn} order by starts_at limit 1`,
    pickupEvent: `select id from event where starts_at > now() + interval '1 hour' and ${isOwn} order by starts_at limit 1`,
  };
}

export async function applyDevContent({ root = ROOT, dev, psql, psqlValue, valkey, log = console.log }) {
  const now = new Date();
  const core = 'peaket_demo_core';
  const kept = SRC_PRODUCTIONS.filter((p) => p.keepsSchedule).map((p) => lit(p.eventId));
  const { rows: opened } = await psql(core, `select id::text as id, open_at from event where id in (${kept.join(', ')})`);
  const plan = devContentPlan(now, new Map(opened.map((e) => [e.id, new Date(e.open_at)])));
  /** dev-stack이 서비스를 띄운 뒤 판매 열기(POST sale-open)를 불러 좌석 저장소를 준비할 회차들 */
  const saleOpens = [];
  const publicDir = join(root, 'apps', 'web', 'public');
  const mockAssets = join(root, 'apps', 'web', 'scripts', 'mock-api', 'assets');
  const require = createRequire(new URL('../../services/core-svc/package.json', import.meta.url));
  const sharp = require('sharp');

  const promoterId = seedPromoterId();
  const sources = seedSourceQueries(promoterId);
  const templateProductionId = await psqlValue(core, sources.templateProduction);
  const actorId = await psqlValue(core, 'select created_by from home_banner limit 1');
  if (!templateProductionId) throw new Error('dev-content: 기본 공연 시드가 없다. 먼저 dev-stack의 스냅샷을 복원하라');

  // 추가 공연: 이미지 파생본 → DB 행 → 가격·검색 문서 → 홈 테마 → 대기열 사본 순서
  for (const spec of plan.productions) {
    await ensureDerivatives(join(mockAssets, spec.poster.source), join(publicDir, 'production', spec.poster.id), sharp);
    await ensureDerivatives(join(mockAssets, spec.detail.source), join(publicDir, 'production', spec.detail.id), sharp);

    await psql(
      core,
      `insert into production (id, promoter_id, place_id, title, genre, age_rating, running_minutes, description, sale_review, sale_approved_at, created_at, sale_policy, sale_policy_version, accessible_seating_check, version)
       select ${lit(spec.productionId)}::uuid, ${lit(promoterId)}::uuid, p.id, ${lit(spec.title)}, ${lit(spec.genre)}, ${lit(spec.ageRating)}, ${spec.runningMinutes},
              ${lit(spec.description)}, 'APPROVED', now(), now(), '[]'::jsonb, 1,
              coalesce((select accessible_seating_check from production where id = ${lit(templateProductionId)}::uuid), '{"confirmed": true}'::jsonb), 1
         from place p where p.name = ${lit(spec.placeName)}
       on conflict (id) do update set
         place_id = excluded.place_id, title = excluded.title, genre = excluded.genre, age_rating = excluded.age_rating,
         running_minutes = excluded.running_minutes, description = excluded.description, sale_review = 'APPROVED',
         sale_approved_at = coalesce(production.sale_approved_at, excluded.sale_approved_at)`,
    );
    await psql(
      core,
      `insert into production_image (id, production_id, promoter_id, kind, alt, display_order, width, height, version, created_at, updated_at)
       values
         (${lit(spec.poster.id)}::uuid, ${lit(spec.productionId)}::uuid, ${lit(promoterId)}::uuid, 'POSTER', ${lit(spec.posterAlt)}, 0, 1280, 1706, 1, now(), now()),
         (${lit(spec.detail.id)}::uuid, ${lit(spec.productionId)}::uuid, ${lit(promoterId)}::uuid, 'DETAIL', ${lit(spec.detail.alt)}, 0, 1600, 900, 1, now(), now())
       on conflict (id) do update set alt = excluded.alt, production_id = excluded.production_id, promoter_id = excluded.promoter_id, updated_at = now()`,
    );

    const venueId = await psqlValue(core, sources.venueOfPlace(spec.placeName));
    const placeId = await psqlValue(core, `select id from place where name = ${lit(spec.placeName)} limit 1`);
    if (!venueId || !placeId) throw new Error(`dev-content: 공연장 ${spec.placeName}을 찾지 못했다`);

    await psql(
      core,
      `insert into event (id, production_id, promoter_id, venue_id, open_at, entry_opens_at, starts_at, ends_at, status, reentry_allowed, lobby_minutes, lobby_shuffle, open_batch, seat_assignment, per_person_limit, version, scale, commission_rate_bp, pg_primary, pg_fallback)
       values (${lit(spec.eventId)}::uuid, ${lit(spec.productionId)}::uuid, ${lit(promoterId)}::uuid, ${lit(venueId)}::uuid,
         ${lit(spec.openAt.toISOString())}::timestamptz, ${lit(spec.entryOpensAt.toISOString())}::timestamptz, ${lit(spec.startsAt.toISOString())}::timestamptz, ${lit(spec.endsAt.toISOString())}::timestamptz,
         'SCHEDULED', false, 10, true, true, 'PICK', 4, 1, 'SMALL', 1000, 'PORTONE', null)
       on conflict (id) do update set
         production_id = excluded.production_id, venue_id = excluded.venue_id, open_at = excluded.open_at, entry_opens_at = excluded.entry_opens_at,
         starts_at = excluded.starts_at, ends_at = excluded.ends_at, status = excluded.status, seat_assignment = excluded.seat_assignment,
         per_person_limit = excluded.per_person_limit, version = excluded.version`,
    );

    const opensAtMs = spec.openAt.getTime();
    const startsAtMs = spec.startsAt.getTime();
    const endsAtMs = spec.endsAt.getTime();
    const entryOpensAtMs = spec.entryOpensAt.getTime();
    const saleEndsAtMs = spec.saleEndsAt.getTime();
    const config = {
      rev: 1,
      scale: 'SMALL',
      title: spec.title,
      eventId: spec.eventId,
      endsAtMs,
      eligGates: [],
      eligLists: [],
      openBatch: true,
      opensAtMs,
      promoterId,
      salePolicy: [],
      startsAtMs,
      lobbyMinutes: 10,
      lobbyShuffle: true,
      productionId: spec.productionId,
      saleEndsAtMs,
      layoutVersion: 1,
      entryOpensAtMs,
      perPersonLimit: 4,
      reentryAllowed: false,
      entryClosedAtMs: null,
      commissionRateBp: 1000,
    };
    await psql(
      core,
      `insert into event_sale_config (event_id, production_id, promoter_id, rev, payload, updated_at)
       values (${lit(spec.eventId)}::uuid, ${lit(spec.productionId)}::uuid, ${lit(promoterId)}::uuid, 1, ${lit(JSON.stringify(config))}::jsonb, now())
       on conflict (event_id) do update set rev = excluded.rev, payload = excluded.payload, updated_at = now()`,
    );
    await psql(
      core,
      `insert into event_sale_state (event_id, production_id, status, version, changed_at, updated_at)
       values (${lit(spec.eventId)}::uuid, ${lit(spec.productionId)}::uuid, ${lit(spec.status)}, 1, now(), now())
       on conflict (event_id) do update set production_id = excluded.production_id, status = excluded.status, version = excluded.version, updated_at = now()`,
    );
    if (saleEndsAtMs > now.getTime()) saleOpens.push({ eventId: spec.eventId, openAtMs: opensAtMs, startsAtMs });

    const minPrice = await psqlValue(core, `select coalesce(min(price), 0) from price_tier where venue_id = ${lit(venueId)}::uuid`);
    const nextOpenAt = spec.status === 'UPCOMING' ? `${lit(spec.openAt.toISOString())}::timestamptz` : 'null';
    const nextOpenEventId = spec.status === 'UPCOMING' ? `${lit(spec.eventId)}::uuid` : 'null';
    const docSql = `
      insert into search_document (production_id, representative_event_id, title, genre, place_id, place_name, artist_ids, artists, aliases, period_start, period_end, next_open_at, next_open_event_id, sale_status, sale_ends_at, min_price, interest, poster_image_id, poster_alt, updated_version)
      values (${lit(spec.productionId)}::uuid, ${lit(spec.eventId)}::uuid, ${lit(spec.title)}, ${lit(spec.genre)}, ${lit(placeId)}::uuid, ${lit(spec.placeName)},
        '[]'::jsonb, '[]'::jsonb, ${sqlTextArray([])}, ${lit(spec.periodStart)}::date, ${lit(spec.periodEnd)}::date,
        ${nextOpenAt}, ${nextOpenEventId}, ${lit(spec.status)}, ${lit(spec.saleEndsAt.toISOString())}::timestamptz,
        ${Number(minPrice) || 0}, ${spec.interest}, ${lit(spec.poster.id)}::uuid, ${lit(spec.posterAlt)},
        coalesce((select max(updated_version) from search_document), 0) + 1)
      on conflict (production_id) do update set
        representative_event_id = excluded.representative_event_id, title = excluded.title, genre = excluded.genre,
        place_id = excluded.place_id, place_name = excluded.place_name, period_start = excluded.period_start,
        period_end = excluded.period_end, next_open_at = excluded.next_open_at, next_open_event_id = excluded.next_open_event_id,
        sale_status = excluded.sale_status, sale_ends_at = excluded.sale_ends_at, min_price = excluded.min_price,
        interest = excluded.interest, poster_image_id = excluded.poster_image_id, poster_alt = excluded.poster_alt,
        updated_version = excluded.updated_version`;
    await psql(core, docSql);

    // 좌석맵 파일(웹 공개 배치본·구매 서비스 좌석맵)은 같은 공연장의 기존 회차에서 복사한다
    const sourceEventId = await psqlValue(core, sources.seatmapSourceEvent(venueId, spec.eventId));
    if (sourceEventId) {
      const pubSrc = join(dev, 'core-public', 'public', 'v1', 'events', sourceEventId, 'seatmap-layouts', '1.json');
      const pubDest = join(dev, 'core-public', 'public', 'v1', 'events', spec.eventId, 'seatmap-layouts');
      if (existsSync(pubSrc)) {
        mkdirSync(pubDest, { recursive: true });
        copyFileSync(pubSrc, join(pubDest, '1.json'));
      }
      const seatSrc = join(dev, 'seatmaps', `${sourceEventId}.json`);
      const seatDest = join(dev, 'seatmaps', `${spec.eventId}.json`);
      if (existsSync(seatSrc)) {
        mkdirSync(dirname(seatDest), { recursive: true });
        copyFileSync(seatSrc, seatDest);
      }
    }

    // 대기열 일정 사본: 종료 회차를 뺀 나머지는 체험할 수 있게 cfg를 넣는다. 매진은 notice로 알린다.
    if (valkey && spec.status !== 'ENDED') {
      const key = `q:{event:${spec.eventId}}:cfg`;
      await valkey([
        'HSET', key,
        'eligGates', '[]',
        'salePolicy', '[]',
        'rev', '1',
        'eligLists', '[]',
        'opensAtMs', String(opensAtMs),
        'startsAtMs', String(startsAtMs),
        'config', JSON.stringify(config),
        'layoutVersion', '1',
        'lobbyShuffle', '1',
        'openBatch', '1',
        'lobbyMinutes', '10',
      ]);
      await valkey(['PEXPIREAT', key, String(startsAtMs)]);
      if (spec.status === 'SOLD_OUT') {
        for (const command of soldOutNoticeCommands(spec.eventId, startsAtMs)) await valkey(command);
      }
    }
  }

  // 홈 테마
  for (const theme of plan.themes) {
    await psql(
      core,
      `insert into home_theme (id, name, sort_order, display_from, display_until, created_by, updated_by, updated_at)
       values (${lit(theme.id)}::uuid, ${lit(theme.name)}, ${theme.sortOrder}, now() - interval '1 day', now() + interval '30 days',
         ${lit(actorId)}::uuid, ${lit(actorId)}::uuid, now())
       on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order, display_from = excluded.display_from,
         display_until = excluded.display_until, updated_by = excluded.updated_by, updated_at = now()`,
    );
    await psql(core, `delete from home_theme_item where theme_id = ${lit(theme.id)}::uuid`);
    for (const [i, productionId] of theme.productionIds.entries()) {
      await psql(
        core,
        `insert into home_theme_item (theme_id, production_id, sort_order)
         select ${lit(theme.id)}::uuid, ${lit(productionId)}::uuid, ${i} where exists (select 1 from search_document where production_id = ${lit(productionId)}::uuid)
         on conflict (theme_id, production_id) do update set sort_order = excluded.sort_order`,
      );
    }
  }

  // 굿즈 상품·재고·현장 수령 시간대
  const pickupEventId = await psqlValue(core, sources.pickupEvent);
  for (const [index, spec] of plan.products.entries()) {
    await ensureDerivatives(join(mockAssets, spec.source), join(publicDir, 'demo', 'goods', spec.slug), sharp);
    const attributes = {
      imageUrl: `http://localhost:3000/demo/goods/${spec.slug}`,
      imageAlt: `${spec.name} 상품 사진`,
      descriptionText: spec.descriptionText,
      perAccountLimit: spec.perAccountLimit,
      ...(spec.options ? { options: spec.options } : {}),
    };
    const updatedAt = new Date(now.getTime() - index * 1000).toISOString();
    await psql(
      core,
      `insert into product (id, promoter_id, type, schema_version, name, status, price, shipping_fee, return_shipping_fee, return_address, limited_qty, transferable, ticket_linked, linked_event_id, fulfillments, sale_starts_at, sale_ends_at, commission_rate_bp, attributes, version, published_at, updated_at)
       values (${lit(spec.id)}::uuid, ${lit(promoterId)}::uuid, 'MERCH', 1, ${lit(spec.name)}, 'PUBLISHED', ${spec.price}, ${spec.shippingFee ?? 'null'}, ${spec.fulfillments.includes('DELIVERY') ? 5000 : 'null'},
         ${spec.fulfillments.includes('DELIVERY') ? lit('서울특별시 예시구 반품로 1') : 'null'}, ${spec.limitedQty ?? 'null'}, false, false, null,
         ${sqlTextArray(spec.fulfillments)}, ${lit(spec.saleStartsAt.toISOString())}::timestamptz, ${lit(spec.saleEndsAt.toISOString())}::timestamptz, 1000,
         ${lit(JSON.stringify(attributes))}::jsonb, 1, now(), ${lit(updatedAt)}::timestamptz)
       on conflict (id) do update set
         name = excluded.name, status = excluded.status, price = excluded.price, shipping_fee = excluded.shipping_fee,
         return_shipping_fee = excluded.return_shipping_fee, return_address = excluded.return_address, limited_qty = excluded.limited_qty,
         fulfillments = excluded.fulfillments, sale_starts_at = excluded.sale_starts_at, sale_ends_at = excluded.sale_ends_at,
         attributes = excluded.attributes, version = excluded.version, published_at = coalesce(product.published_at, excluded.published_at),
         updated_at = excluded.updated_at`,
    );
    if (spec.limitedQty !== null) {
      await psql(
        core,
        `insert into product_stock (product_id, stock, updated_at) values (${lit(spec.id)}::uuid, ${spec.stock}, ${lit(updatedAt)}::timestamptz)
         on conflict (product_id) do update set stock = excluded.stock, updated_at = excluded.updated_at`,
      );
    }
    if (spec.pickup && pickupEventId) {
      const slotId = `e1000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
      await psql(
        core,
        `insert into pickup_slot (id, product_id, event_id, starts_at, ends_at, ticket_holders_only)
         select ${lit(slotId)}::uuid, ${lit(spec.id)}::uuid, e.id, e.starts_at - interval '2 hours', e.starts_at + interval '30 minutes', false
           from event e where e.id = ${lit(pickupEventId)}::uuid
         on conflict (id) do update set product_id = excluded.product_id, event_id = excluded.event_id, starts_at = excluded.starts_at,
           ends_at = excluded.ends_at, ticket_holders_only = excluded.ticket_holders_only`,
      );
    }
  }

  await psql('peaket_demo_identity', STAFF_ACCOUNT_SQL);
  await fillTicketGateZones({ psql, psqlValue });

  // 스캐너 시험용 기기·배치: LUMEN 회차(스태프 배정이 있는 회차)에 동문-01을 둔다. 기기 등록 코드는 관제 콘솔에서 새로 만든다
  const scannerEventId = await psqlValue(
    core,
    `select e.id from event e join production p on p.id = e.production_id where p.title = 'LUMEN 콘서트 2026 서울' order by e.starts_at limit 1`,
  );
  const opsActorId = await psqlValue('peaket_demo_identity', `select id from admin_account where email = 'sujin@peaket.test' limit 1`);
  if (scannerEventId && opsActorId) {
    const ticket = 'peaket_demo_ticket';
    const scannerDeviceId = 'd0000001-0000-4000-8000-000000000001';
    const at = now.toISOString();
    await psql(
      ticket,
      `insert into scanner_device (id, promoter_id, name, status, credential_type, enrolled_by, enrolled_at)
       values (${lit(scannerDeviceId)}::uuid, ${lit(promoterId)}::uuid, '동문-01', 'ACTIVE', 'DEVICE_KEY', ${lit(opsActorId)}::uuid, ${lit(at)}::timestamptz)
       on conflict (id) do nothing`,
    );
    await psql(
      ticket,
      `insert into scanner_placement (event_id, scanner_device_id, gate_zone, mode, set_by, set_at, version)
       values (${lit(scannerEventId)}::uuid, ${lit(scannerDeviceId)}::uuid, '동문', 'IN', ${lit(opsActorId)}::uuid, ${lit(at)}::timestamptz, 1)
       on conflict (event_id, scanner_device_id) do nothing`,
    );
    await psql(ticket, `insert into scanner_seq (event_id, last_seq) values (${lit(scannerEventId)}::uuid, 1) on conflict (event_id) do nothing`);
    await psql(
      ticket,
      `insert into scanner_change (event_id, seq, kind, payload, created_at)
       values (${lit(scannerEventId)}::uuid, 1, 'PLACEMENT', jsonb_build_object('v', 1, 'deviceId', ${lit(scannerDeviceId)}, 'gateZone', '동문', 'mode', 'IN', 'version', 1), ${lit(at)}::timestamptz)
       on conflict (event_id, seq) do nothing`,
    );
  }

  for (const p of SEED_EVENT_PARTITIONS) await psql(p.db, seedEventPartitionSql(p.table));

  log(`로컬 콘텐츠 시드 반영: 추가 공연 ${plan.productions.length}개, 홈 테마 ${plan.themes.length}개, 굿즈 상품 ${plan.products.length}개`);
  return { saleOpens };
}
