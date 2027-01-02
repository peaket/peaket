// 시연 목록의 관람 후기(로컬 전용, openapi reviews). 문장은 demo-reviews.mjs에 있고, 이 파일은 공연마다 6~14개를 늘 같은 방식으로 골라 날짜·작성자를 붙인다.
// 쓴 후기·지운 후기·신고·올린 사진은 메모리에만 남는다(가짜 API를 다시 띄우면 처음으로 돌아간다).
import { createHash, randomUUID } from 'node:crypto';
import { http } from 'msw';
import { AUTHOR_INITIALS, BY_KIND, COMMON, NO_SEAT_KINDS, OWN, REVIEW_KINDS, SEATED } from './demo-reviews.mjs';
import { DAY, HOUR, iso, uuidOf } from './demo-model.mjs';
import { pageOf, respond } from './demo-http.mjs';
import { imageKindOf } from './shared/image.ts';
import { badRequest } from './shared/problem.ts';
import { reject } from './shared/rejection.ts';
import { readJson } from './shared/request.ts';

/** 소유자가 후기를 써 볼 수 있는 공연: 끝난 공연 하나와, 시사회를 본 것으로 치는 판매 중 공연 하나 */
const WRITABLE = new Set(['ferris', 'star-garden']);
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const INITIALS = [...new Set(AUTHOR_INITIALS)];
const REPORT_CATEGORIES = new Set(['SCALPING', 'MACRO', 'ABUSE', 'RIGHTS', 'ILLEGAL_FILMING', 'SPAM', 'OFF_TOPIC', 'OTHER']);

/** 글 → 0 이상의 정수(늘 같은 값). 난수 대신 쓴다 */
const hashOf = (text) => createHash('sha256').update(text).digest().readUInt32BE(0);
const rotate = (list, n) => [...list.slice(n % list.length), ...list.slice(0, n % list.length)];
const graphemes = (v) => [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(v.normalize('NFC'))].length;

/** 공연 하나의 후기 문장(겹치지 않게, 앞의 것이 최근). turn은 같은 성격 안에서의 차례라 이웃 공연이 다른 문장부터 고른다 */
export function reviewLinesOf(key, turn) {
  const kinds = REVIEW_KINDS[key];
  const own = OWN[key];
  const kindLines = kinds.flatMap((k) => rotate(BY_KIND[k], turn * 3));
  const common = rotate(kinds.some((k) => NO_SEAT_KINDS.has(k)) ? COMMON : [...COMMON, ...SEATED], hashOf(key));
  const count = Math.max(6, Math.min(14, own.length + 3 + (hashOf(`${key}:count`) % 9)));
  const fromKind = kindLines.slice(0, Math.ceil((count - own.length) * 0.65));
  const picked = [...own, ...fromKind, ...common].slice(0, count);
  const weight = (line) => (hashOf(`${key}:${line[1]}`) % 100) - (own.includes(line) ? 45 : 0);
  return picked.sort((a, b) => weight(a) - weight(b));
}

export function createReviewStore({ model, now, startedAt, signedIn, nicknameOf }) {
  const turns = new Map();
  const turnOf = (key) => {
    const kind = REVIEW_KINDS[key][0];
    const turn = turns.get(kind) ?? 0;
    turns.set(kind, turn + 1);
    return turn;
  };

  /** 관람한 때. 끝난 공연은 실제 회차, 그 밖은 지난 시즌으로 본다. 앞의 것일수록 최근이다 */
  function attendedAt(p, i) {
    if (p.sale === 'ended') return p.rounds[i % p.rounds.length].startsAt;
    const gap = 5 + (hashOf(`${p.key}:gap`) % 7);
    return model.at(-(21 + i * gap), p.hour);
  }
  function createdAt(p, i, count, attended) {
    const ended = attended + p.run * 60_000;
    if (p.sale !== 'ended') return ended + HOUR + (hashOf(`${p.key}:${i}`) % (3 * DAY));
    const last = p.rounds.at(-1).startsAt + p.run * 60_000 + HOUR;
    return last + ((startedAt - HOUR - last) * (count - 1 - i)) / count + (hashOf(`${p.key}:${i}`) % (40 * 60_000));
  }

  function seedOf(p) {
    const lines = reviewLinesOf(p.key, turnOf(p.key));
    const initials = rotate(INITIALS, hashOf(`${p.key}:author`));
    // 별점 5점 가운데 가장 최근 후기 하나에 공연장 사진을 붙인다(사진이 있는 후기를 보려고)
    const withPhoto = lines.findIndex(([rating]) => rating === 5);
    return lines.map(([rating, body], i) => {
      const attended = attendedAt(p, i);
      return {
        reviewId: uuidOf(`review:${p.key}:${i}`),
        key: p.key,
        eventId: p.sale === 'ended' ? p.rounds[i % p.rounds.length].eventId : p.rounds[0].eventId,
        authorDisplay: `${initials[i]}**`,
        attendedStartsAt: iso(attended),
        rating,
        body,
        createdAt: iso(createdAt(p, i, lines.length, attended)),
        edited: hashOf(`${p.key}:${i}:edited`) % 6 === 0,
        mine: false,
        images: i === withPhoto ? [{ imageId: `venue-${p.venue}`, name: p.place.photo, alt: `${p.place.name} 전경` }] : [],
      };
    });
  }

  const reviews = new Map(model.productions.flatMap(seedOf).map((r) => [r.reviewId, r]));
  const reported = new Set();
  /** 멱등 키 → 만든 후기 ID */
  const createdKeys = new Map();
  /** 올린 사진 ID(주소 이름) → { kind, bytes } */
  const uploads = new Map();

  const imageView = (img) => ({ imageId: img.imageId, thumbnailUrl: `{MOCK}/img/${img.name}/320.webp`, url: `{MOCK}/img/${img.name}/1280.webp`, ...(img.alt ? { alt: img.alt } : {}) });
  /** 계약 Review. 요약(CDN 캐시)에는 개인 칸을 채우지 않는다 */
  const view = (r, personal = true) => ({
    reviewId: r.reviewId,
    eventId: r.eventId,
    authorDisplay: r.authorDisplay,
    attendedStartsAt: r.attendedStartsAt,
    rating: r.rating,
    body: r.body,
    createdAt: r.createdAt,
    edited: r.edited,
    mine: personal && r.mine,
    reportedByMe: personal && reported.has(r.reviewId),
    images: r.images.map(imageView),
    status: 'VISIBLE',
  });

  const latest = (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.reviewId.localeCompare(b.reviewId);
  const SORT = { LATEST: latest, RATING_DESC: (a, b) => b.rating - a.rating || latest(a, b), RATING_ASC: (a, b) => a.rating - b.rating || latest(a, b) };
  const ofProduction = (key) => [...reviews.values()].filter((r) => r.key === key);

  function summary(p) {
    const list = ofProduction(p.key).sort(latest);
    const total = list.reduce((n, r) => n + r.rating, 0);
    return { averageRating: list.length === 0 ? null : Math.round((total / list.length) * 10) / 10, count: list.length, recent: list.slice(0, 2).map((r) => view(r, false)) };
  }

  function eligibility(p) {
    const mine = ofProduction(p.key).find((r) => r.mine);
    if (mine) return { eligible: false, reason: 'ALREADY_WRITTEN', myReviewId: mine.reviewId };
    if (WRITABLE.has(p.key)) return { eligible: true };
    return { eligible: false, reason: p.sale === 'ended' ? 'NOT_PURCHASER' : 'NOT_ENDED' };
  }

  /** 본문 → 저장할 값. 계약에 맞지 않으면 null */
  function contentOf(b, keep = []) {
    const ratingOk = Number.isInteger(b?.rating) && b.rating >= 1 && b.rating <= 5;
    const length = typeof b?.body === 'string' ? graphemes(b.body.trim()) : 0;
    const images = b?.images === undefined ? undefined : b.images;
    const known = (id) => uploads.has(id) || keep.some((img) => img.imageId === id);
    if (!ratingOk || length < 10 || length > 1000) return null;
    if (images !== undefined && (!Array.isArray(images) || images.length > 3 || images.some((img) => !known(img?.imageId)))) return null;
    const attach = ({ imageId, alt }) => ({ imageId, name: keep.find((img) => img.imageId === imageId)?.name ?? imageId, alt });
    return { rating: b.rating, body: b.body.normalize('NFC').trim(), images: images === undefined ? keep : images.map(attach) };
  }

  const reviewOf = (reviewId) => reviews.get(reviewId) ?? reject('not-found');
  const myReviewOf = (reviewId) => {
    const review = reviewOf(reviewId);
    return review.mine ? review : reject('forbidden');
  };
  const eventOf = (eventId) => model.find(eventId) ?? reject('not-found');

  function createReview({ eventId, idempotencyKey, nickname, body }) {
    const { p, round } = eventOf(eventId);
    if (createdKeys.has(idempotencyKey)) return view(reviews.get(createdKeys.get(idempotencyKey)));
    const { eligible, reason } = eligibility(p);
    if (reason === 'ALREADY_WRITTEN') reject('review-already-written');
    if (!eligible) reject('review-not-purchaser');
    const content = contentOf(body) ?? reject('review-invalid');
    const attended = p.sale === 'ended' ? round.startsAt : model.at(-2, p.hour);
    const r = { reviewId: randomUUID(), key: p.key, eventId: round.eventId, authorDisplay: `${[...nickname][0]}**`, attendedStartsAt: iso(attended), createdAt: iso(now()), edited: false, mine: true, ...content };
    reviews.set(r.reviewId, r);
    if (idempotencyKey) createdKeys.set(idempotencyKey, r.reviewId);
    return view(r);
  }

  function updateReview(reviewId, body) {
    const r = myReviewOf(reviewId);
    Object.assign(r, contentOf(body, r.images) ?? reject('review-invalid'), { edited: true });
    return view(r);
  }

  /** 신고할 수 있는 후기인지 본다. 내 후기와 이미 신고한 후기는 거절한다 */
  function reportableReviewOf(reviewId) {
    const r = reviewOf(reviewId);
    if (r.mine) reject('forbidden');
    if (reported.has(reviewId)) reject('already-reported');
    return r;
  }

  /** 앞부분으로 종류를 확인하고 바이트를 그대로 둔다 */
  async function storeImage(file) {
    if (file.size > IMAGE_MAX_BYTES) reject('review-image-rejected', { reason: 'TOO_LARGE' });
    const bytes = Buffer.from(await file.arrayBuffer());
    const kind = imageKindOf(bytes) ?? reject('review-image-rejected', { reason: 'UNSUPPORTED_TYPE' });
    const imageId = `review-${randomUUID().slice(0, 13)}`;
    uploads.set(imageId, { kind, bytes });
    return { imageId, status: 'READY', thumbnailUrl: `{MOCK}/img/${imageId}/320.webp` };
  }

  const handlers = [
    http.get('/v1/events/:eventId/reviews', respond(({ request, params }) => {
      const sort = SORT[new URL(request.url).searchParams.get('sort') ?? 'LATEST'] ?? SORT.LATEST;
      return pageOf(request, ofProduction(eventOf(params.eventId).p.key).sort(sort), 10, (r) => view(r));
    })),
    http.post('/v1/events/:eventId/reviews', signedIn(respond(async ({ request, params }) =>
      createReview({ eventId: params.eventId, idempotencyKey: request.headers.get('idempotency-key') ?? '', nickname: nicknameOf(request), body: await readJson(request) }), 201))),
    http.get('/v1/events/:eventId/review-summary', respond(({ params }) => summary(eventOf(params.eventId).p))),
    http.get('/v1/events/:eventId/review-eligibility', signedIn(respond(({ params }) => eligibility(eventOf(params.eventId).p)))),
    http.post('/v1/review-images', signedIn(respond(async ({ request }) => {
      const file = (await request.formData().catch(() => null))?.get('file');
      return file instanceof File ? storeImage(file) : badRequest();
    }, 201))),
    http.get('/v1/reviews', signedIn(respond(() => ({ items: [], nextCursor: null })))),
    http.get('/v1/reviews/:reviewId', respond(({ params }) => view(reviewOf(params.reviewId)))),
    http.patch('/v1/reviews/:reviewId', signedIn(respond(async ({ request, params }) => updateReview(params.reviewId, await readJson(request))))),
    http.delete('/v1/reviews/:reviewId', signedIn(respond(({ params }) => void reviews.delete(myReviewOf(params.reviewId).reviewId)))),
    http.post('/v1/reviews/:reviewId/reports', signedIn(respond(async ({ request, params }) => {
      const review = reportableReviewOf(params.reviewId);
      if (!REPORT_CATEGORIES.has((await readJson(request))?.category)) return badRequest();
      reported.add(review.reviewId);
      return { reportId: randomUUID() };
    }, 201))),
  ];

  /** picture: 올린 사진(이름 → { kind, bytes }) */
  return { handlers, picture: (name) => uploads.get(name) };
}
