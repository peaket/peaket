// 수사기관 자료 원천(core 몫) 저장소 포트의 메모리 구현. 시험과 ops-svc 짝 시험(-ops)이 쓴다.
// DB 구현(adapters/db/drizzle-authority-posts.ts)과 같은 답을 내야 한다(짝 시험 test/authority-store-contract.ts).
import { type AuthorityPostStore, comparePostKeys, inPostScope, type PostKey, type PostRecord, type PostScope } from '../domain/authority-data.js';

export interface MemoryAuthorityPost {
  readonly id: string;
  readonly accountId: string;
  readonly eventId: string;
  readonly body: string;
  readonly status: string;
  readonly createdAt: Date;
}

export class MemoryAuthorityPosts implements AuthorityPostStore {
  readonly #posts: readonly PostRecord[];

  constructor(seed: readonly MemoryAuthorityPost[]) {
    this.#posts = seed.map((p) => ({
      id: p.id,
      accountId: p.accountId,
      eventId: p.eventId,
      body: p.body,
      status: p.status,
      createdAtUs: p.createdAt.getTime() * 1000,
    }));
  }

  async countPosts(scope: PostScope): Promise<number> {
    return this.#posts.filter((p) => inPostScope(p, scope)).length;
  }

  async postsAfter(scope: PostScope, after: PostKey | undefined, limit: number): Promise<PostRecord[]> {
    return this.#posts
      .filter((p) => inPostScope(p, scope) && (after === undefined || comparePostKeys(p, after) > 0))
      .sort(comparePostKeys)
      .slice(0, limit);
  }
}
