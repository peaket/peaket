// 시연 목록의 관람 후기(로컬 전용, openapi reviews). 문장은 demo-reviews.mjs에 있고, 이 파일은 공연마다 6~14개를 늘 같은 방식으로 골라 날짜·작성자를 붙인다.
// 쓴 후기·지운 후기·신고·올린 사진은 메모리에만 남는다(가짜 API를 다시 띄우면 처음으로 돌아간다).
import { createHash, randomUUID } from 'node:crypto';
import { AUTHOR_INITIALS, BY_KIND, COMMON, NO_SEAT_KINDS, OWN, REVIEW_KINDS, SEATED } from './demo-reviews.mjs';
import { DAY, HOUR, iso, uuidOf } from './demo-model.mjs';
import { readBody, sniff } from './partner.mjs';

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

export function createReviewStore({ model, now, startedAt }) {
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

  function createReview({ req, params, problem, send, readJson, nickname }) {
    const { p, round } = model.find(params[0]);
    void readJson(req).then((b) => {
      const key = String(req.headers['idempotency-key'] ?? '');
      if (createdKeys.has(key)) return send(201, view(reviews.get(createdKeys.get(key))));
      const { eligible, reason } = eligibility(p);
      if (reason === 'ALREADY_WRITTEN') return problem(409, 'review-already-exists', '이 회차의 후기를 이미 썼습니다');
      if (!eligible) return problem(403, 'review-not-eligible', '공연이 끝난 뒤 이 회차를 예매하신 분만 후기를 쓸 수 있습니다');
      const content = contentOf(b);
      if (!content) return problem(422, 'review-invalid', '별점과 10~1,000자의 내용을 확인해 주세요');
      const attended = p.sale === 'ended' ? round.startsAt : model.at(-2, p.hour);
      const r = { reviewId: randomUUID(), key: p.key, eventId: round.eventId, authorDisplay: `${[...nickname][0]}**`, attendedStartsAt: iso(attended), createdAt: iso(now()), edited: false, mine: true, ...content };
      reviews.set(r.reviewId, r);
      if (key) createdKeys.set(key, r.reviewId);
      return send(201, view(r));
    });
  }

  function updateReview({ req, params, problem, send, readJson }) {
    const r = reviews.get(params[0]);
    if (!r) return problem(404, 'not-found', '찾을 수 없습니다');
    if (!r.mine) return problem(403, 'forbidden', '내 후기만 고칠 수 있습니다');
    void readJson(req).then((b) => {
      const content = contentOf(b, r.images);
      if (!content) return problem(422, 'review-invalid', '별점과 10~1,000자의 내용을 확인해 주세요');
      Object.assign(r, content, { edited: true });
      return send(200, view(r));
    });
  }

  function deleteReview({ params, problem, send }) {
    const r = reviews.get(params[0]);
    if (!r) return problem(404, 'not-found', '찾을 수 없습니다');
    if (!r.mine) return problem(403, 'forbidden', '내 후기만 지울 수 있습니다');
    reviews.delete(r.reviewId);
    return send(204);
  }

  function reportReview({ req, params, problem, send, readJson, badRequest }) {
    const r = reviews.get(params[0]);
    if (!r) return problem(404, 'not-found', '찾을 수 없습니다');
    if (r.mine) return problem(403, 'forbidden', '내 후기는 신고하지 않습니다');
    if (reported.has(r.reviewId)) return problem(409, 'already-reported', '이미 신고한 후기입니다');
    void readJson(req).then((b) => {
      if (!REPORT_CATEGORIES.has(b?.category)) return badRequest();
      reported.add(r.reviewId);
      return send(201, { reportId: randomUUID() });
    });
  }

  /** 후기 사진 올리기(multipart, 칸 이름 file). 앞부분으로 종류를 확인하고 바이트를 그대로 둔다 */
  function uploadImage({ req, problem, send, badRequest }) {
    const rejected = (reason) => problem(422, 'review-image-rejected', '사진을 올릴 수 없습니다', {}, { reason });
    void readBody(req, IMAGE_MAX_BYTES + 65_536).then(async (body) => {
      if (body === null) return rejected('TOO_LARGE');
      const form = await new Response(body, { headers: { 'content-type': String(req.headers['content-type']) } }).formData().catch(() => null);
      const file = form?.get('file');
      if (!file || typeof file === 'string') return badRequest();
      if (file.size > IMAGE_MAX_BYTES) return rejected('TOO_LARGE');
      const bytes = Buffer.from(await file.arrayBuffer());
      const kind = sniff(bytes);
      if (!kind) return rejected('UNSUPPORTED_TYPE');
      const imageId = `review-${randomUUID().slice(0, 13)}`;
      uploads.set(imageId, { kind, bytes });
      return send(201, { imageId, status: 'READY', thumbnailUrl: `{MOCK}/img/${imageId}/320.webp` });
    });
  }

  const onlyKnown = (handler) => (ctx) => {
    const hit = model.find(ctx.params[0]);
    return hit ? handler(ctx, hit.p) : ctx.problem(404, 'not-found', '찾을 수 없습니다');
  };

  return {
    /** 올린 사진(이름 → { kind, bytes }) */
    upload: (name) => uploads.get(name),
    routes: [
      ['GET', /^\/v1\/events\/([^/]+)\/reviews$/, onlyKnown(({ url, send, paged }, p) => {
        const sort = SORT[url.searchParams.get('sort') ?? 'LATEST'] ?? SORT.LATEST;
        send(200, paged(ofProduction(p.key).sort(sort), 10, (r) => view(r)));
      })],
      ['POST', /^\/v1\/events\/([^/]+)\/reviews$/, onlyKnown(createReview), 'fan'],
      ['GET', /^\/v1\/events\/([^/]+)\/review-summary$/, onlyKnown(({ send }, p) => send(200, summary(p)))],
      ['GET', /^\/v1\/events\/([^/]+)\/review-eligibility$/, onlyKnown(({ send }, p) => send(200, eligibility(p))), 'fan'],
      ['POST', /^\/v1\/review-images$/, uploadImage, 'fan'],
      ['POST', /^\/v1\/reviews\/([^/]+)\/reports$/, reportReview, 'fan'],
      ['GET', /^\/v1\/reviews$/, ({ send }) => send(200, { items: [], nextCursor: null }), 'fan'],
      ['GET', /^\/v1\/reviews\/([^/]+)$/, ({ params, send, problem }) => {
        const r = reviews.get(params[0]);
        return r ? send(200, view(r)) : problem(404, 'not-found', '찾을 수 없습니다');
      }],
      ['PATCH', /^\/v1\/reviews\/([^/]+)$/, updateReview, 'fan'],
      ['DELETE', /^\/v1\/reviews\/([^/]+)$/, deleteReview, 'fan'],
    ],
  };
}
