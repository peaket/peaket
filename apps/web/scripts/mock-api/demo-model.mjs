// 시연 목록의 공연 모형(로컬 전용). demo-catalog.mjs의 글과 날수를 계약 모양(ProductionCard·EventPublicSummary·HomeFeed)으로 바꾼다.
// - 날짜는 가짜 API를 띄운 날(한국 시각)에서 센다. 판매 상태는 묻는 때의 시각으로 다시 정한다(켜 둔 채 오픈 시각이 지나면 판매 중이 된다).
// - ID는 이름에서 만든 고정 UUID(v4 모양)다. 다시 띄워도 같은 주소로 열린다. 회차 ID는 cards.json과 같은 법(대표 회차 ID의 끝 네 자리 가운데 앞 둘을 바꾼다)이다.
// - 이미지 주소의 {MOCK}은 답할 때 요청이 온 주소로 바꾼다(demo.mjs).
import { createHash } from 'node:crypto';
import { ARTIST_LIST, BANNER_KEYS, PRODUCTION_LIST, VENUES } from './demo-catalog.mjs';

export const KST = 9 * 60 * 60_000;
export const HOUR = 60 * 60_000;
export const DAY = 24 * HOUR;
const WEEKDAY = '일월화수목금토';

export const iso = (ms) => new Date(ms).toISOString();
/** 한국 날짜 'YYYY-MM-DD' */
export const kstDate = (ms) => iso(ms + KST).slice(0, 10);

/** '12/24(목)' */
export function dayText(ms) {
  const d = new Date(ms + KST);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAY[d.getUTCDay()]})`;
}

/** '12/24(목) 19:00' */
export function timeText(ms) {
  return `${dayText(ms)} ${iso(ms + KST).slice(11, 16)}`;
}

/** 이름 → 고정 UUID(v4 모양) */
export function uuidOf(name) {
  const h = createHash('sha256').update(`peaket-demo:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 대표 회차 ID. 다른 회차가 쓰는 자리(60~9b)와 겹치지 않게 그 자리를 0e로 둔다 */
function firstEventId(key) {
  const id = uuidOf(`event:${key}`);
  return `${id.slice(0, -4)}0e${id.slice(-2)}`;
}

const roundId = (firstId, i) => (i === 0 ? firstId : `${firstId.slice(0, -4)}${(0x60 + i).toString(16)}${firstId.slice(-2)}`);

/** 인기순(최근 7일 판매 매수 순위 흉내). 앞일수록 많이 팔렸다 */
const POPULAR = [
  'star-garden', 'countdown', 'lumen-fanmeet', 'redzone-tour', 'lumen-orbit', 'neon-parade', 'swan', 'window-play', 'jazz-night', 'fireworks', 'radio-starlight', 'balloon-land',
  'rain-serenade', 'handsup', 'candle-christmas', 'last-train', 'comedy-warning', 'new-year-gala', 'bampop-solo', 'room-of-light', 'hangang-acoustic', 'last-mask', 'miccheck',
  'winter-light', 'spring-fanmeet', 'opera-gala', 'flower-song', 'no-exit', 'quartet-moon', 'toe-shoes', 'piano-4am', 'needle-sound', 'blueroom-drum', 'ferris',
];

const THEMES = [
  { themeId: 'th-weekend', name: '이번 주말, 같이 갈 공연', keys: ['jazz-night', 'window-play', 'star-garden', 'miccheck', 'comedy-warning', 'room-of-light', 'radio-starlight'] },
  { themeId: 'th-kids', name: '아이와 함께 보기 좋은 공연', keys: ['balloon-land', 'flower-song', 'room-of-light', 'star-garden', 'toe-shoes', 'winter-light'] },
  { themeId: 'th-first', name: '처음 보는 사람에게 권하는 무대', keys: ['window-play', 'swan', 'hangang-acoustic', 'quartet-moon', 'radio-starlight', 'new-year-gala', 'opera-gala'] },
];
const GENRES = ['콘서트', '뮤지컬', '연극', '클래식', '페스티벌', '팬미팅', '기타'];

/** 장르마다 덧붙이는 관람 안내 한 줄 */
const GENRE_NOTE = {
  콘서트: '객석에서는 전문 촬영 장비를 쓸 수 없습니다. 휴대폰 촬영은 앙코르 때만 됩니다.',
  뮤지컬: '공연이 시작되면 장면이 바뀔 때까지 들어올 수 없습니다.',
  연극: '공연 중에는 휴대폰 화면 불빛도 보이지 않게 꺼 주세요.',
  클래식: '악장 사이에는 박수를 잠시 참아 주세요. 늦게 오시면 곡이 끝난 뒤 들어올 수 있습니다.',
  페스티벌: '유리병과 캔은 가지고 들어올 수 없습니다. 물은 안에서 나눠 드립니다.',
  팬미팅: '선물은 로비의 선물 상자에 넣어 주세요. 무대로 던지면 안 됩니다.',
  기타: '공연 중 촬영과 녹음은 할 수 없습니다.',
};

const text = (v, strong = false) => (strong ? { t: 'text', v, b: true } : { t: 'text', v });
const paragraph = (...c) => ({ t: 'p', c });
const heading = (v) => ({ t: 'h', level: 2, c: [text(v)] });
const bullets = (lines) => ({ t: 'ul', items: lines.map((v) => [text(v)]) });

/** 서식 있는 공연 설명(계약 description): 소개 → 프로그램 → 관람 안내 */
function descriptionOf(p) {
  const venue = VENUES[p.venue];
  const notes = [`관람 연령: ${p.age}`, `공연 시간: 약 ${p.run}분`, '공연 시작 1시간 전부터 들어올 수 있습니다.', `${venue.name}: ${venue.subway}`, GENRE_NOTE[p.genre]];
  return { v: 1, blocks: [heading('공연 소개'), paragraph(text(p.line, true)), ...p.about.map((v) => paragraph(text(v))), heading('프로그램'), bullets(p.setlist), heading('관람 안내'), bullets(notes)] };
}

const roundTo = (won) => Math.round(won / 1000) * 1000;
/** 등급 셋(좌석맵의 등급 ID와 같다). 가장 싼 등급이 목록의 price다 */
const tiersOf = (p) => [
  { tierId: 'tier-r', name: 'R석', price: roundTo(p.price * 1.5) },
  { tierId: 'tier-s', name: 'S석', price: roundTo(p.price * 1.25) },
  { tierId: 'tier-a', name: 'A석', price: p.price },
];

/** 공연 하나의 움직이지 않는 값(ID·회차·오픈) */
function buildProduction(raw, day0) {
  const firstId = firstEventId(raw.key);
  const openAt = day0 + raw.open * DAY + (raw.order === 'FIFO' ? 14 : 20) * HOUR;
  const rounds = Array.from({ length: raw.days }, (_, i) => {
    const startsAt = day0 + (raw.start + i) * DAY + raw.hour * HOUR;
    return { eventId: roundId(firstId, i), startsAt, openAt, saleEndsAt: startsAt - DAY };
  });
  return { ...raw, productionId: uuidOf(`production:${raw.key}`), rounds, openAt, tiers: tiersOf(raw), rank: POPULAR.indexOf(raw.key) };
}

/** 공연의 지금 판매 상태(계약 saleStatus) */
export function saleStatusAt(p, now) {
  if (p.rounds.at(-1).saleEndsAt <= now) return 'ENDED';
  if (p.sale === 'sold') return 'SOLD_OUT';
  return p.openAt > now ? 'UPCOMING' : 'ON_SALE';
}

/** 대표 회차: 판매 중이면 판매 종료가 가장 이른 회차, 끝났으면 가장 최근 회차(계약 ProductionCard.eventId) */
export function representative(p, now) {
  return p.rounds.find((r) => r.saleEndsAt > now) ?? p.rounds.at(-1);
}

/** 선예매 공연의 판매 단계: 오픈부터 하루 선예매, 그 뒤 일반 */
function salePhasesOf(p, round) {
  const middle = Math.min(round.openAt + DAY, round.saleEndsAt);
  return [
    { kind: 'PRESALE', startsAt: iso(round.openAt), endsAt: iso(middle), limitPerPerson: 2 },
    { kind: 'GENERAL', startsAt: iso(middle), endsAt: iso(round.saleEndsAt), limitPerPerson: 4 },
  ];
}

/**
 * 시연 공연 모형
 * @param {{ startedAt: number, seller: object }} o startedAt은 가짜 API를 띄운 시각
 */
export function createDemoModel({ startedAt, seller }) {
  const day0 = Math.floor((startedAt + KST) / DAY) * DAY - KST;
  const artists = new Map(ARTIST_LIST.map((a) => [a.key, { ...a, artistId: uuidOf(`artist:${a.key}`) }]));
  const places = new Map(Object.entries(VENUES).map(([key, v]) => [key, { ...v, key, placeId: uuidOf(`place:${key}`) }]));
  const productions = PRODUCTION_LIST.map((raw) => ({ ...buildProduction(raw, day0), place: places.get(raw.venue), cast: raw.artists.map((k) => artists.get(k)) }));
  const byKey = new Map(productions.map((p) => [p.key, p]));
  const byRound = new Map(productions.flatMap((p) => p.rounds.map((round) => [round.eventId, { p, round }])));

  /** 회차 ID → { p, round }. 모르는 회차면 undefined */
  const find = (eventId) => byRound.get(eventId);

  /** 공연 카드(계약 ProductionCard) */
  function card(p, now) {
    const status = saleStatusAt(p, now);
    const rep = representative(p, now);
    const upcoming = status === 'UPCOMING';
    return {
      productionId: p.productionId,
      eventId: rep.eventId,
      title: p.title,
      genre: p.genre,
      posterUrl: `{MOCK}/img/poster-${p.key}`,
      posterAlt: `${p.title} 포스터`,
      placeName: p.place.name,
      periodStart: kstDate(p.rounds[0].startsAt),
      periodEnd: kstDate(p.rounds.at(-1).startsAt),
      nextOpenAt: upcoming ? iso(p.openAt) : null,
      nextOpenEventId: upcoming ? rep.eventId : null,
      saleStatus: status,
      saleEndsAt: iso(p.rounds.at(-1).saleEndsAt),
      minPrice: p.price,
      badges: [p.order, ...p.badges],
    };
  }

  /** 공연 상세(계약 EventPublicSummary). openAtOverride는 상태 바꾸기 queueOpenIn이 옮긴 오픈 시각이다 */
  function eventDetail(eventId, now, openAtOverride) {
    const hit = find(eventId);
    if (!hit) return undefined;
    const { p } = hit;
    const round = openAtOverride === undefined ? hit.round : { ...hit.round, openAt: openAtOverride };
    const { eventId: id, startsAt, openAt, saleEndsAt } = round;
    return {
      eventId: id,
      productionId: p.productionId,
      title: p.title,
      startsAt: iso(startsAt),
      sellerName: seller.legalName,
      genre: p.genre,
      ageRating: p.age,
      runningMinutes: p.run,
      posterUrl: `{MOCK}/img/poster-${p.key}`,
      posterAlt: `${p.title} 포스터`,
      description: descriptionOf(p),
      detailImages: [{ url: `{MOCK}/img/detail-${p.key}`, alt: `${p.title} 상세 안내. ${p.line}` }],
      artists: p.cast.map((a) => ({ artistId: a.artistId, name: a.name })),
      placeId: p.place.placeId,
      placeName: p.place.name,
      placeAddress: p.place.address,
      placeImageUrl: `{MOCK}/img/${p.place.photo}`,
      placeLocation: { latitude: p.place.lat, longitude: p.place.lng },
      openAt: iso(openAt),
      lobbyOpensAt: p.order === 'FIFO' ? null : iso(openAt - 10 * 60_000),
      entryOpensAt: iso(startsAt - HOUR),
      endsAt: iso(startsAt + p.run * 60_000),
      saleEndsAt: iso(saleEndsAt),
      status: 'SCHEDULED',
      queueOrder: p.order,
      seatAssignment: p.badges.includes('AUTO_SEAT') ? 'AUTO' : 'PICK',
      perPersonLimit: 4,
      reentryAllowed: false,
      badges: [p.order, ...p.badges],
      rounds: p.rounds
        .map((r) => (r.eventId === id ? round : r))
        .filter((r) => r === round || r.saleEndsAt > now)
        .map((r) => ({ eventId: r.eventId, startsAt: iso(r.startsAt), openAt: iso(r.openAt), saleEndsAt: iso(r.saleEndsAt), status: 'SCHEDULED' })),
      priceTiers: p.tiers,
      seller,
      ...(p.badges.includes('PRESALE') ? { salePhases: salePhasesOf(p, round) } : {}),
    };
  }

  function bannerOf(key, now) {
    const p = byKey.get(key);
    const first = dayText(p.rounds[0].startsAt);
    const last = dayText(p.rounds.at(-1).startsAt);
    const period = first === last ? first : `${first}~${last}`;
    return {
      bannerId: `bn-${key}`,
      productionId: p.productionId,
      eventId: representative(p, now).eventId,
      title: p.title,
      subtitle: `${period} · ${p.place.name}`,
      imageUrl: `{MOCK}/img/banner-${key}`,
      alt: `${p.title}, ${period}, ${p.place.name}`,
      displayUntil: iso(p.rounds.at(-1).startsAt),
    };
  }

  /** 홈 피드(계약 HomeFeed) */
  function homeFeed(now) {
    const inStatus = (s) => productions.filter((p) => saleStatusAt(p, now) === s);
    const cardsOf = (list) => list.map((p) => card(p, now));
    return {
      banners: BANNER_KEYS.map((k) => bannerOf(k, now)),
      upcoming: cardsOf(inStatus('UPCOMING').sort((a, b) => a.openAt - b.openAt).slice(0, 10)),
      onSale: cardsOf(inStatus('ON_SALE').sort((a, b) => a.rounds.at(-1).saleEndsAt - b.rounds.at(-1).saleEndsAt).slice(0, 9)),
      themes: THEMES.map((t) => ({ themeId: t.themeId, name: t.name, productions: cardsOf(t.keys.map((k) => byKey.get(k)).filter((p) => saleStatusAt(p, now) !== 'ENDED')) })),
      places: [...places.values()].map((v) => ({ placeId: v.placeId, name: v.name, initial: v.initial, imageUrl: `{MOCK}/img/${v.photo}` })),
      rankingsPath: '/v1/home/rankings.json',
      generatedAt: iso(now),
    };
  }

  /** 랭킹 파일의 순위 두 칸(계약 RankingFile의 overall·genres). 팔린 적이 있는 공연(판매 중·매진)만 든다 */
  function rankings(now) {
    const sold = productions.filter((p) => ['ON_SALE', 'SOLD_OUT'].includes(saleStatusAt(p, now))).sort((a, b) => a.rank - b.rank);
    const ranked = (list) => list.slice(0, 10).map((p, i) => ({ ...card(p, now), rank: i + 1 }));
    return {
      overall: ranked(sold),
      genres: GENRES.map((genre) => ({ genre, items: ranked(sold.filter((p) => p.genre === genre)) })).filter((g) => g.items.length > 0),
    };
  }

  return { day0, productions, artists, places, byKey, find, card, eventDetail, homeFeed, rankings, at: (days, hour = 0, minute = 0) => day0 + days * DAY + hour * HOUR + minute * 60_000 };
}
