// 공연 상세와 후기 요약
import { type Card, CARDS, cardArtists, latestPastOpen, PLACES, SELLER, withOrigin } from '../fixtures/cards.ts';
import { DAY, iso, KST } from '../shared/time.ts';

const QUEUE_ORDERS = ['HYBRID', 'PREQUEUE_SHUFFLE', 'FIFO'];
const LOBBY_MINUTES = 10;

/**
 * 카드 하나의 회차들(시작 순). 기간 첫날~끝날 하루 한 회차이고, 시작 시각은 마지막 회차(카드 saleEndsAt + 24시간)의 시각이다.
 * 첫 회차가 카드의 대표 회차(eventId)다. 다른 회차 ID는 대표 회차 ID의 끝 12자리 가운데 둘을 차례로 바꾼다.
 * 오픈 예정 카드는 모든 회차가 nextOpenAt에 연다(같은 공연의 회차끼리는 오픈 간격을 보지 않는다, ADR-0198 결정 2).
 */
function cardRounds(c: Card) {
  const last = Date.parse(c.saleEndsAt) + DAY;
  const timeOfDay = (last + KST) % DAY;
  const first = Date.parse(`${c.periodStart}T00:00:00Z`) - KST + timeOfDay;
  const count = Math.min(Math.round((last - first) / DAY) + 1, 60);
  const open = c.nextOpenAt ? Date.parse(c.nextOpenAt) : Math.min(first - 30 * DAY, latestPastOpen()); // 판매 중·매진 카드: 첫 회차 30일 전, 늦어도 2026-11-01 20:00 KST(옮기기 전)
  return Array.from({ length: count }, (_, i) => {
    const startsAt = first + i * DAY;
    const eventId = i === 0 ? c.eventId : `${c.eventId.slice(0, -4)}${(0x60 + i).toString(16)}${c.eventId.slice(-2)}`;
    return { eventId, startsAt, openAt: open, saleEndsAt: startsAt - DAY };
  });
}

/**
 * 공연 상세(openapi getEvent 200, EventPublicSummary + ADR-0200 칸). 고정 자료 카드의 모든 회차가 있고 그 밖은 없음(404).
 * 회차 목록은 판매 종료가 지난 회차를 빼되 이 회차는 늘 넣는다(ADR-0200 결정 1).
 */
export function eventDetail(origin: string, eventId: string, now = new Date(), openAtOverride: number | undefined = undefined) {
  for (const [key, c] of Object.entries(CARDS)) {
    const rounds = cardRounds(c);
    const r = rounds.find((x) => x.eventId === eventId);
    if (!r) continue;
    // 상태 바꾸기 queueOpenIn: 이 회차의 오픈을 정한 시각으로 옮긴다(로비·오픈 전 화면을 보려고, ADR-0208)
    if (openAtOverride !== undefined) r.openAt = openAtOverride;
    const order = (c.badges ?? []).find((b) => QUEUE_ORDERS.includes(b)) ?? 'HYBRID';
    const place = PLACES[c.placeName] ?? { placeId: 'a1d2c3b4-0000-4000-8000-000000000009', placeAddress: '서울 어딘가' };
    const tierBase = c.minPrice ?? 0;
    return withOrigin(
      {
        eventId: r.eventId,
        productionId: c.productionId,
        title: c.title,
        startsAt: iso(r.startsAt),
        sellerName: SELLER.legalName,
        genre: c.genre,
        ageRating: '만 7세 이상',
        runningMinutes: 120,
        posterUrl: c.posterUrl,
        posterAlt: c.posterAlt,
        descriptionText: `${c.title} 공연 안내입니다.\n출연진과 관람 유의사항은 이 글에 함께 적습니다.`,
        detailImages: [{ url: c.posterUrl, alt: `${c.title} 상세 안내 이미지` }],
        artists: cardArtists(key).map((a) => ({ artistId: a.artistId, name: a.name })),
        placeId: place.placeId,
        placeName: c.placeName,
        placeAddress: place.placeAddress,
        openAt: iso(r.openAt),
        lobbyOpensAt: order === 'FIFO' ? null : iso(r.openAt - LOBBY_MINUTES * 60_000),
        entryOpensAt: iso(r.startsAt - 60 * 60_000),
        endsAt: iso(r.startsAt + 2 * 60 * 60_000),
        saleEndsAt: iso(r.saleEndsAt),
        status: 'SCHEDULED',
        queueOrder: order,
        seatAssignment: (c.badges ?? []).includes('AUTO_SEAT') ? 'AUTO' : 'PICK',
        perPersonLimit: 4,
        reentryAllowed: false,
        badges: c.badges ?? [],
        rounds: rounds
          .filter((x) => x === r || x.saleEndsAt > now.getTime())
          .map((x) => ({ eventId: x.eventId, startsAt: iso(x.startsAt), openAt: iso(x.openAt), saleEndsAt: iso(x.saleEndsAt), status: 'SCHEDULED' })),
        priceTiers: [
          { tierId: 'tier-r', name: 'R석', price: tierBase + 44000 },
          { tierId: 'tier-s', name: 'S석', price: tierBase + 22000 },
          { tierId: 'tier-a', name: 'A석', price: tierBase },
        ],
        seller: SELLER,
      },
      origin,
    );
  }
  return undefined;
}

/** 후기 요약(openapi getEventReviewSummary 200, 공연의 모든 회차 후기를 모은 값). 고정 자료 카드의 회차만, 오케스트라는 후기 없음 */
export function reviewSummary(eventId: string) {
  const card = Object.values(CARDS).find((c) => eventDetail('', eventId, new Date(0))?.productionId === c.productionId);
  if (!card) return undefined;
  if (card.title === '겨울 오케스트라') return { averageRating: null, count: 0, recent: [] };
  const recent = [
    { reviewId: 'c1d2c3b4-0000-4000-8000-000000000001', eventId, authorDisplay: '김**', attendedStartsAt: '2026-10-25T09:00:00Z', rating: 4, body: '무대 연출과 음향이 좋았습니다. 입장 줄이 길었지만 안내가 잘 되어 있었습니다.', createdAt: '2026-10-25T13:00:00Z', edited: false, mine: false, reportedByMe: false, images: [], status: 'VISIBLE' },
    { reviewId: 'c1d2c3b4-0000-4000-8000-000000000002', eventId, authorDisplay: '이**', attendedStartsAt: '2026-10-25T09:00:00Z', rating: 5, body: '좌석에서 무대가 잘 보였습니다.', createdAt: '2026-10-25T14:00:00Z', edited: false, mine: false, reportedByMe: false, images: [], status: 'VISIBLE' },
  ];
  return { averageRating: 4.6, count: 128, recent };
}

/** 서식 있는 공연 설명(/__mock/state?detail=rich, HOT-185 화면 확인) */
export const RICH_DESCRIPTION = {
  v: 1,
  blocks: [
    { t: 'h', level: 2, c: [{ t: 'text', v: '공연 소개' }] },
    { t: 'p', c: [{ t: 'text', v: '서식이 있는 ' }, { t: 'text', v: '공연 설명', b: true }, { t: 'text', v: '입니다.' }, { t: 'br' }, { t: 'text', v: '<b>태그</b>는 글자로 보입니다.' }] },
    { t: 'h', level: 3, c: [{ t: 'text', v: '관람 안내' }] },
    { t: 'ul', items: [[{ t: 'text', v: '공연 시간 약 120분' }], [{ t: 'text', v: '인터미션 없음' }]] },
    { t: 'ol', items: [[{ t: 'text', v: '입장' }], [{ t: 'text', v: '착석' }]] },
  ],
};
