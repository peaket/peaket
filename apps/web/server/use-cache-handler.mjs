// 'use cache'용 Next.js 16 cacheHandlers.default 처리기(docs/frontend.md §5.18 '공유 캐시 처리기 세부', BUILD_ORDER HOT-390).
// 기본 내보내기는 PEAKET_WEB_CACHE_REDIS_URL로 붙는 처리기 객체(get·set·refreshTags·getExpiration·updateTags)다.
// createUseCacheHandler는 저장소와 시계를 받아 같은 처리기를 만든다(단위 시험이 가짜 Redis·가짜 시계로 부른다).
// - 값은 `web:data:<캐시 키>`에 JSON(메타 + base64 본문)으로, TTL은 항목의 만료와 30일 [가정] 가운데 짧은 쪽이다.
// - 태그를 무효화하면(updateTags) 그 시각을 `web:{tag}:<태그>`에 쓴다. 읽을 때(get) 항목의 태그 시각을 한 번에 읽어 그보다 먼저 만든
//   값은 없는 것으로 본다. 다른 파드도 같은 키를 읽으므로 refreshTags는 할 일이 없고 getExpiration은 Redis의 시각을 그대로 준다.
// - Redis가 늦거나 끊기면 읽기는 없음, 쓰기는 버림이다(저장소가 정한다). 개인 값을 읽는 함수에는 'use cache'를 쓰지 않는다(ASVS 14.2.2).
// 저장소는 불러올 때 고른다(BAT-170 리뷰 R170-1): 주소가 있으면 Redis(빌드 칸이 맞지 않으면 던진다), 없으면 메모리. 미리 그린 화면 처리기와 같은 규칙이다.
// 'use cache' 값 키(web:data:)에는 빌드 칸을 붙이지 않는다(Next.js가 캐시 키에 빌드 ID를 넣는다, R170-2)
import { createMemoryStore, POD_MEMORY_MAX_ENTRIES, POD_MEMORY_TTL_SECONDS, selectRuntime, TRANSIENT_TAG } from './cache-store.mjs';

/** 받은 흐름을 끝까지 읽어 한 덩어리로 */
async function streamToBuffer(stream) {
  const chunks = [];
  for await (const c of stream) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

/** 바이트로 새 흐름을 만든다(get마다 새 흐름) */
function streamFrom(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
}

/**
 * 공유하지 않을 항목(태그 web-transient: 없는·중지 회차 등)은 공유 캐시에 쓰지 않고 파드 메모리 저장소(1,000개·60초 [가정])에만 둔다
 * (docs/frontend.md §5.18 '키 수 막기' ②, BAT-170 웨이브 끝 리뷰 W7L2-S1). 읽을 때는 파드 메모리를 먼저 본다.
 * @param {{ store: ReturnType<typeof import('./cache-store.mjs').createCacheStore>, now?: () => number, local?: ReturnType<typeof createMemoryStore> }} o
 * @returns {import('next/dist/server/lib/cache-handlers/types').CacheHandler}
 */
export function createUseCacheHandler({ store, now = () => Date.now(), local = createMemoryStore({ now, maxEntries: POD_MEMORY_MAX_ENTRIES, maxTtlSeconds: POD_MEMORY_TTL_SECONDS }) }) {
  /** 같은 키를 쓰는 중이면 get이 그 쓰기를 기다린다(Next.js 처리기 규칙). 요청이 끝나면 지운다 */
  const pending = new Map();
  return {
    async get(cacheKey) {
      const writing = pending.get(cacheKey);
      if (writing) await writing;
      const raw = (await local.getEntry('data', cacheKey)) ?? (await store.getEntry('data', cacheKey));
      if (raw == null) return undefined;
      let meta;
      try {
        meta = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
      } catch {
        return undefined;
      }
      const tags = Array.isArray(meta.tags) ? meta.tags : [];
      if (tags.length > 0) {
        const times = await store.tagTimes(tags);
        // 태그 시각을 읽지 못하면 값을 믿을 수 없어 없는 것으로 본다
        if (times === null) return undefined;
        for (const t of tags) if ((times.get(t) ?? 0) > meta.timestamp) return undefined;
      }
      return {
        value: streamFrom(Buffer.from(meta.value, 'base64')),
        tags,
        stale: meta.stale,
        timestamp: meta.timestamp,
        expire: meta.expire,
        revalidate: meta.revalidate,
      };
    },

    async set(cacheKey, pendingEntry) {
      let done = () => {};
      pending.set(
        cacheKey,
        new Promise((r) => {
          done = r;
        }),
      );
      try {
        const entry = await pendingEntry;
        // 운영에서 expire 0은 읽을 때마다 새로 만드는 값이라 저장하지 않는다(Next.js 기본 처리기와 같다)
        if (!process.env.__NEXT_DEV_SERVER && entry.expire === 0) return;
        const body = await streamToBuffer(entry.value);
        const meta = { tags: entry.tags, stale: entry.stale, timestamp: entry.timestamp, expire: entry.expire, revalidate: entry.revalidate, value: body.toString('base64') };
        const target = Array.isArray(entry.tags) && entry.tags.includes(TRANSIENT_TAG) ? local : store;
        // 값 TTL은 만료·간격의 12배·상한 가운데 가장 짧은 쪽이라 간격도 넘긴다(만료를 주지 않으면 Next.js는 무한을 넘긴다)
        await target.setEntry('data', cacheKey, JSON.stringify(meta), entry.expire, entry.revalidate);
      } catch {
        // 흐름이 깨지면 그 항목은 버린다
      } finally {
        done();
        pending.delete(cacheKey);
      }
    },

    async refreshTags() {
      // 태그 시각은 get·getExpiration이 Redis에서 바로 읽는다(파드마다 들고 있는 목록이 없다)
    },

    async getExpiration(tags) {
      if (tags.length === 0) return 0;
      const times = await store.tagTimes(tags);
      // 무효화 시각을 읽지 못했으면 '무효화한 적 없음'(0)이 아니라 지금 무효화된 것으로 본다. get이 값을 없는 것으로 보는 것과 같은 쪽이다
      if (times === null) return now();
      return Math.max(0, ...tags.map((t) => times.get(t) ?? 0));
    },

    async updateTags(tags) {
      // durations(stale-while-revalidate)는 쓰지 않고 바로 만료로 본다(공유 캐시에서 옛 값을 다시 내지 않는 쪽)
      if (tags.length === 0) return;
      await store.markTags(tags, now());
    },
  };
}

const runtime = selectRuntime();
// 처음 연결은 불러올 때 연결 시간 한도(1초)까지 기다린다. 붙지 못해도 던지지 않고, 그동안의 요청은 없음·버림이다
await runtime.store.ready?.();

/** @type {import('next/dist/server/lib/cache-handlers/types').CacheHandler} */
const handler = createUseCacheHandler({ store: runtime.store });
export default handler;
