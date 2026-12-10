import { setTimeout as sleep } from "node:timers/promises";

type Entry = { value: string; expiresAt: number };

class TtlCache {
  private readonly maxEntries: number;
  private readonly store = new Map<string, Entry>();
  private readonly loads = new Map<string, Promise<string>>();
  hits = 0;
  misses = 0;

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  get(key: string): string | undefined {
    const entry = this.store.get(key);
    if (entry !== undefined && entry.expiresAt > Date.now()) {
      this.hits += 1;
      return entry.value;
    }
    if (entry !== undefined) this.store.delete(key);
    this.misses += 1;
    return undefined;
  }

  set(key: string, value: string, ttlMs: number): void {
    if (!this.store.has(key) && this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async getOrLoad(key: string, ttlMs: number, load: () => Promise<string>): Promise<string> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const running = this.loads.get(key);
    if (running !== undefined) return running;

    const promise = load()
      .then((value) => {
        this.set(key, value, ttlMs);
        return value;
      })
      .finally(() => {
        this.loads.delete(key);
      });

    this.loads.set(key, promise);
    return promise;
  }

  keys(): string[] {
    return [...this.store.keys()];
  }
}

let dbCalls = 0;

async function loadFromDb(key: string): Promise<string> {
  dbCalls += 1;
  await sleep(20);
  return `DB:${key}`;
}

const cache = new TtlCache(3);

console.log("① 첫 조회:", await cache.getOrLoad("event:1", 100, () => loadFromDb("event:1")));
console.log("② 두 번째 조회:", await cache.getOrLoad("event:1", 100, () => loadFromDb("event:1")));

const [left, right] = await Promise.all([
  cache.getOrLoad("event:2", 100, () => loadFromDb("event:2")),
  cache.getOrLoad("event:2", 100, () => loadFromDb("event:2")),
]);
console.log("③ 동시 조회:", left, right, "| DB 호출", dbCalls);

await sleep(120);
console.log("④ 만료 뒤 조회:", await cache.getOrLoad("event:1", 100, () => loadFromDb("event:1")));

cache.set("event:3", "미리 넣음", 1000);
cache.set("event:4", "미리 넣음", 1000);
console.log("⑤ 히트/미스:", cache.hits, cache.misses, "| DB 호출", dbCalls);
console.log("⑥ 남은 키:", cache.keys().join(", "));
