// 관제 콘솔 더미 데이터의 등장인물과 공연. 여섯 DB의 행이 같은 ID를 쓰도록 여기서 한 번만 만든다.
// 이름·전화·이메일은 모두 지어낸 것이다(전화 010-0000-xxxx, 이메일 example.test).
import { DAY, HOUR, MIN, atKst, between, eventIdOf, kstDate, pick, rand, sha256Hex, uid } from './lib.mjs';

const PROMOTERS = [
  { key: 'byeolmuri', name: '(주)별무리기획', rep: '한서준', city: '서울특별시 예시구 별무리로 11', rate: 1000, guarantee: 1000, verified: true },
  { key: 'hanbit', name: '한빛스테이지', rep: '오채린', city: '서울특별시 예시구 한빛로 22', rate: 900, guarantee: 1000, verified: true },
  { key: 'dodam', name: '(주)도담문화', rep: '문가온', city: '경기도 예시시 도담길 5', rate: 1100, guarantee: 1500, verified: true },
  { key: 'sorimaru', name: '소리마루 엔터테인먼트', rep: '백지호', city: '부산광역시 예시구 소리마루길 8', rate: 1000, guarantee: 1000, verified: true },
  { key: 'onnuri', name: '온누리아트컴퍼니', rep: '신예담', city: '대구광역시 예시구 온누리로 40', rate: 1200, guarantee: 2000, verified: true },
  { key: 'saebyeok', name: '(주)새벽공연기획', rep: '차은결', city: '서울특별시 예시구 새벽로 3', rate: 1000, guarantee: 1000, verified: false },
  { key: 'motungi', name: '모퉁이극장', rep: '구해솔', city: null, rate: 800, guarantee: 0, verified: false, exempt: '간이과세자(직전 연도 거래 50회 미만)' },
  { key: 'dalbit', name: '달빛레코드 협동조합', rep: null, city: null, rate: 1000, guarantee: 1000, verified: false },
];

const ARTISTS = ['달무리', '새벽 세 시', '한빛 재즈 앙상블', '소리마루 챔버', '도담 어린이 극단', '온누리 필하모닉', '모퉁이 낭독회', '달빛 포크 듀오', '유성우', '파란 우산'];

/**
 * 더미 공연. startsDay·opensDay는 오늘에서 며칠 떨어졌는가, cancellation은 회차 취소 요청 화면에서 볼 단계다.
 * 승인된 공연은 팬 웹에도 보이므로 열 개까지만 두고, 살 수 있는 상태(ON_SALE)로는 두지 않는다(좌석 저장소를 만들지 않아 사려고 하면 실패한다).
 */
const PRODUCTIONS = [
  { n: 0x81, key: 'dalmuri', promoter: 'byeolmuri', title: '달무리 첫 단독 콘서트', genre: '콘서트', place: '피켓 홀', artists: ['달무리'], startsDay: -9, opensDay: -40, sale: 'ENDED', review: 'APPROVED', price: 99000, minutes: 130, orders: 24, scanned: true, poster: ['#1b2a5c', '#e8b04a'] },
  { n: 0x82, key: 'dawn-three', promoter: 'hanbit', title: '새벽 세 시의 고백', genre: '뮤지컬', place: '피켓 소극장', artists: ['새벽 세 시'], startsDay: -20, opensDay: -60, sale: 'ENDED', review: 'APPROVED', price: 66000, minutes: 110, orders: 9 },
  { n: 0x83, key: 'hanbit-jazz', promoter: 'dodam', title: '한빛 재즈 나이트', genre: '콘서트', place: '피켓 소극장', artists: ['한빛 재즈 앙상블'], startsDay: -34, opensDay: -80, sale: 'ENDED', review: 'APPROVED', price: 55000, minutes: 100, orders: 9 },
  { n: 0x84, key: 'byeolmuri-fest', promoter: 'byeolmuri', title: '별무리 페스티벌 2027', genre: '페스티벌', place: '피켓 야외무대', artists: ['달무리', '유성우', '파란 우산'], startsDay: 24, opensDay: -12, sale: 'SOLD_OUT', review: 'APPROVED', price: 121000, minutes: 240, orders: 22, cancellation: 'REJECTED', poster: ['#0f5c4a', '#f2f0d8'] },
  { n: 0x85, key: 'dodam-kids', promoter: 'dodam', title: '도담 어린이 뮤지컬 〈숲속 우체통〉', genre: '뮤지컬', place: '피켓 소극장', artists: ['도담 어린이 극단'], startsDay: 33, opensDay: -10, sale: 'SOLD_OUT', review: 'APPROVED', price: 44000, minutes: 70, orders: 8, cancellation: 'REQUESTED' },
  { n: 0x86, key: 'sorimaru-newyear', promoter: 'sorimaru', title: '소리마루 신년 음악회', genre: '클래식', place: '피켓 아레나', artists: ['소리마루 챔버'], startsDay: 18, opensDay: -21, sale: 'SOLD_OUT', review: 'APPROVED', price: 88000, minutes: 100, orders: 12, status: 'CANCELLED', cancellation: 'RUNNING' },
  { n: 0x87, key: 'onnuri-gala', promoter: 'onnuri', title: '온누리 클래식 갈라', genre: '클래식', place: '피켓 아레나', artists: ['온누리 필하모닉'], startsDay: 30, opensDay: -30, sale: 'SOLD_OUT', review: 'APPROVED', price: 77000, minutes: 120, orders: 8, status: 'CANCELLED', cancellation: 'COMPLETED' },
  { n: 0x88, key: 'motungi-reading', promoter: 'motungi', title: '모퉁이 낭독극 〈편지들〉', genre: '연극', place: '피켓 소극장', artists: ['모퉁이 낭독회'], startsDay: 75, opensDay: 40, sale: 'UPCOMING', review: 'APPROVED', price: 33000, minutes: 80, orders: 0, poster: ['#7a3b2e', '#f6e3c5'] },
  { n: 0x89, key: 'dalbit-folk', promoter: 'dalbit', title: '달빛 포크 콘서트', genre: '콘서트', place: '피켓 홀', artists: ['달빛 포크 듀오'], startsDay: 27, opensDay: -8, sale: 'SOLD_OUT', review: 'APPROVED', price: 55000, minutes: 90, orders: 8, cancellation: 'PENDING_APPROVAL' },
  { n: 0x8a, key: 'saebyeok-postpone', promoter: 'saebyeok', title: '유성우 쇼케이스', genre: '콘서트', place: '피켓 홀', artists: ['유성우'], startsDay: 55, opensDay: -25, sale: 'SOLD_OUT', review: 'APPROVED', price: 66000, minutes: 90, orders: 6, status: 'POSTPONED', cancellation: 'REFUND_WINDOW' },
  // 판매 승인 대기 다섯
  { n: 0x90, key: 'review-1', promoter: 'byeolmuri', title: '달무리 앙코르 콘서트', genre: '콘서트', place: '피켓 홀', artists: ['달무리'], startsDay: 62, opensDay: 21, review: 'SUBMITTED', submittedHours: 3, price: 99000, minutes: 130, poster: ['#3b1c55', '#f4a6c0'] },
  { n: 0x91, key: 'review-2', promoter: 'hanbit', title: '파란 우산 팬미팅 〈비 오는 날〉', genre: '팬미팅', place: '피켓 소극장', artists: ['파란 우산'], startsDay: 48, opensDay: 14, review: 'SUBMITTED', submittedHours: 9, price: 44000, minutes: 100, poster: ['#0a3d62', '#b8e0f0'] },
  { n: 0x92, key: 'review-3', promoter: 'sorimaru', title: '소리마루 실내악 시리즈 Ⅱ', genre: '클래식', place: '피켓 아레나', artists: ['소리마루 챔버'], startsDay: 80, opensDay: 30, review: 'SUBMITTED', submittedHours: 26, price: 55000, minutes: 110 },
  { n: 0x93, key: 'review-4', promoter: 'saebyeok', title: '새벽 버스킹 페스타', genre: '페스티벌', place: null, requestedPlace: { name: '예시 시민광장', address: '서울특별시 예시구 광장로 1', region: '서울' }, artists: ['새벽 세 시', '유성우'], startsDay: 90, opensDay: 45, review: 'SUBMITTED', submittedHours: 50, price: 33000, minutes: 300 },
  { n: 0x94, key: 'review-5', promoter: 'motungi', title: '모퉁이 1인극 〈기다리는 사람〉', genre: '연극', place: '피켓 소극장', artists: ['모퉁이 낭독회'], startsDay: 70, opensDay: 28, review: 'SUBMITTED', submittedHours: 74, price: 30000, minutes: 75 },
  { n: 0x95, key: 'rejected-1', promoter: 'dalbit', title: '달빛 심야 공연', genre: '콘서트', place: '피켓 홀', artists: ['달빛 포크 듀오'], startsDay: 38, opensDay: 10, review: 'REJECTED', submittedHours: 120, price: 55000, minutes: 90, rejection: '관람 등급이 비어 있고, 22시 이후 공연의 보호자 동반 안내가 없습니다. 두 가지를 채워 다시 신청해 주세요.' },
  { n: 0x96, key: 'rejected-2', promoter: 'onnuri', title: '온누리 송년 합창', genre: '클래식', place: '피켓 아레나', artists: ['온누리 필하모닉'], startsDay: 44, opensDay: 12, review: 'REJECTED', submittedHours: 170, price: 44000, minutes: 90, rejection: '휠체어석이 의무 수보다 적습니다(필요 4석, 등록 1석). 좌석 배치를 고친 뒤 다시 신청해 주세요.' },
  { n: 0x97, key: 'suspended', promoter: 'saebyeok', title: '새벽 자선 콘서트', genre: '콘서트', place: '피켓 홀', artists: ['새벽 세 시'], startsDay: 36, opensDay: -6, review: 'SUSPENDED', price: 50000, minutes: 100, suspension: { code: 'SELLER_IDENTITY', reason: '사업자등록번호와 대표자 이름이 국세청 조회 결과와 달라 확인될 때까지 판매를 멈춥니다.' } },
  { n: 0x98, key: 'draft-1', promoter: 'byeolmuri', title: '별무리 스탠드업 데이', genre: '기타', place: '피켓 소극장', artists: [], startsDay: 100, opensDay: 60, review: 'DRAFT', price: 28000, minutes: 90 },
];

const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'];
const GIVEN = ['도윤', '하린', '지후', '서아', '이준', '채원', '시우', '예린', '건우', '다은', '현서', '유나', '주원', '소율', '태민', '가은', '민재', '아린', '준서', '나연'];
const NICKNAMES = ['달토끼', '파란돌고래', '첫줄사수', '앵콜요정', '별보러간다', '느린걸음', '자몽에이드', '심야버스', '포토존지킴이', '연차요정', '구름빵', '초록우체통', '막차탄사람', '노래하는곰', '레몬사탕', '오늘도공연장', '비오는날', '겨울나무', '반짝이는별', '커튼콜'];
const MEMBER_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PROVIDERS = ['kakao', 'naver', 'google'];

const memberCodeOf = (key) => {
  const h = sha256Hex(`member:${key}`);
  const c = Array.from({ length: 6 }, (_, i) => MEMBER_CHARS[Number.parseInt(h.slice(i * 2, i * 2 + 2), 16) % MEMBER_CHARS.length]).join('');
  // 가운데 네 글자를 D로 시작하게 해 실제로 만든 계정 코드와 눈으로 갈린다
  return `${c.slice(0, 3)}-D${c.slice(3)}`;
};

function buildFans(now) {
  return Array.from({ length: 40 }, (_, i) => {
    const key = `fan-${i + 1}`;
    // 동명이인 두 쌍: 1·21번은 김도윤, 2·22번은 이하린
    const base = i === 20 ? 0 : i === 21 ? 1 : i;
    const name = `${SURNAMES[base % SURNAMES.length]}${GIVEN[(base + Math.floor(base / GIVEN.length) * 7) % GIVEN.length]}`;
    const status = i === 34 || i === 35 ? 'WITHDRAWAL_PENDING' : i === 36 || i === 37 ? 'MERGED' : i === 38 ? 'DELETED' : 'ACTIVE';
    const gone = status === 'MERGED' || status === 'DELETED';
    const verified = !gone && i !== 33 && i !== 39;
    return {
      n: i + 1,
      key,
      id: uid('fan', key),
      name,
      status,
      nickname: gone ? null : `${NICKNAMES[i % NICKNAMES.length]}${i >= NICKNAMES.length ? i + 1 : ''}`,
      email: gone ? null : `fan${String(i + 1).padStart(2, '0')}@example.test`,
      phone: verified ? `0100000${String(2001 + i)}` : null,
      memberCode: memberCodeOf(key),
      saved: verified && i % 5 !== 4,
      verified,
      providers: [PROVIDERS[i % 3], ...(i % 7 === 0 ? [PROVIDERS[(i + 1) % 3]] : [])],
      mergedInto: i === 36 ? uid('fan', 'fan-3') : i === 37 ? uid('fan', 'fan-3') : null,
      createdAt: now - between(`fan-age-${key}`, 20, 400) * DAY,
    };
  });
}

const ORDER_STATUS_OF = (event, i) => {
  if (event.key === 'onnuri-gala') return 'REFUNDED';
  if (event.key === 'sorimaru-newyear') return i < 7 ? 'REFUNDED' : 'CONFIRMED';
  if (event.key === 'dalmuri') return i === 3 || i === 9 ? 'REFUNDED' : i === 6 ? 'PARTIALLY_REFUNDED' : i === 14 || i === 19 ? 'EXPIRED' : i === 17 ? 'FAILED' : 'CONFIRMED';
  if (event.key === 'byeolmuri-fest') return i === 4 ? 'PARTIALLY_REFUNDED' : i === 11 ? 'REFUNDED' : i === 16 ? 'EXPIRED' : 'CONFIRMED';
  return i % 8 === 5 ? 'REFUNDED' : 'CONFIRMED';
};
const SOLD = new Set(['CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED']);

function buildOrders(events, fans, now) {
  const buyers = fans.filter((f) => f.verified && f.status !== 'WITHDRAWAL_PENDING');
  const orders = [];
  for (const event of events) {
    let seat = 0;
    for (let i = 0; i < event.orders; i += 1) {
      const key = `${event.key}-${i + 1}`;
      const fan = i < 2 && event.key === 'byeolmuri-fest' ? buyers[0] : buyers[(i * 3 + event.n) % buyers.length];
      const status = ORDER_STATUS_OF(event, i);
      const qty = status === 'PARTIALLY_REFUNDED' ? 2 : 1 + (i % 3 === 1 ? 1 : 0) + (i % 7 === 4 ? 1 : 0);
      const lastSaleAt = Math.min(now - 6 * HOUR, event.startsAt - 2 * DAY);
      const createdAt = Math.floor((event.openAt + (lastSaleAt - event.openAt) * rand(`order-at-${key}`)) / MIN) * MIN;
      const id = uid('order', key);
      const items = Array.from({ length: qty }, (_, line) => {
        const index = seat++;
        const section = index % 2 === 0 ? 'A' : 'B';
        const row = Math.floor(index / 20) + 1;
        const no = Math.floor((index % 20) / 2) + 1;
        const vip = section === 'A' && row === 1;
        return {
          line: line + 1,
          seatId: uid('seat', `${event.key}-${section}-${row}-${no}`),
          tier: vip ? 'VIP' : 'R',
          section,
          price: vip ? event.price + 22000 : event.price,
          label: `${section}-${row}-${no}`,
          gate: section === 'A' ? '동문' : '서문',
          ticketId: uid('ticket', `${key}-${line + 1}`),
          cancelled: status === 'REFUNDED' || (status === 'PARTIALLY_REFUNDED' && line === 1),
        };
      });
      orders.push({
        key,
        id,
        n: orders.length + 1,
        event,
        fan,
        status,
        sold: SOLD.has(status),
        items,
        amount: items.reduce((sum, x) => sum + x.price, 0),
        createdAt,
        // 실제 예매 번호(그날 00001부터)와 겹치지 않게 9만 번대를 쓴다
        bookingNo: `${kstDate(createdAt).replaceAll('-', '')}${String(90_001 + orders.length)}`,
      });
    }
  }
  return orders;
}

/**
 * @param {number} nowMs
 * @param {Record<string, string>} staff 관제 계정(민호·수진·준·다은 …)의 ID
 * @param {number} [anchorMs] 감사 사슬에 든 기록의 기준 시각. 지운 뒤 다시 넣으면 사슬의 명령은 예전 시각으로 남아 있으므로,
 *   명령과 이야기가 이어지는 경보·공지·명단 내려받기는 그 시각에 맞춘다
 */
export function buildWorld(nowMs, staff, anchorMs = nowMs) {
  const now = Math.floor(nowMs / MIN) * MIN;
  const anchor = Math.floor(anchorMs / MIN) * MIN;
  const today = kstDate(now);
  const promoters = PROMOTERS.map((p, i) => ({ ...p, n: i + 1, id: uid('promoter', p.key), adminId: uid('partner-admin', p.key), adminName: `${p.rep ?? '담당자'}`, adminEmail: `${p.key}-admin@example.test` }));
  const promoterOf = new Map(promoters.map((p) => [p.key, p]));
  const artists = ARTISTS.map((name) => ({ name, id: uid('artist', name) }));
  const artistOf = new Map(artists.map((a) => [a.name, a]));
  const events = PRODUCTIONS.map((p) => {
    const startsAt = atKst(kstDate(Date.parse(`${today}T12:00:00+09:00`) + p.startsDay * DAY), 19, 30);
    const openAt = atKst(kstDate(Date.parse(`${today}T12:00:00+09:00`) + p.opensDay * DAY), 20);
    const postponed = p.status === 'POSTPONED';
    return {
      orders: 0,
      status: 'SCHEDULED',
      ...p,
      id: eventIdOf(p.n),
      productionId: uid('production', p.key),
      promoter: promoterOf.get(p.promoter),
      artists: p.artists.map((name) => artistOf.get(name)),
      openAt,
      startsAt,
      // 연기한 회차의 원래 시작 시각
      originalStartsAt: postponed ? startsAt - 20 * DAY : startsAt,
      entryOpensAt: startsAt - HOUR,
      endsAt: startsAt + p.minutes * MIN,
      saleEndsAt: startsAt - DAY,
    };
  });
  const eventOf = new Map(events.map((e) => [e.key, e]));
  const fans = buildFans(now);
  const orders = buildOrders(events, fans, now);
  return { now, anchor, today, staff, promoters, promoterOf, artists, events, eventOf, fans, orders, pick };
}
