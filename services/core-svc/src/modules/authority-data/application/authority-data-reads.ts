// 수사기관 자료 원천(core 몫)의 유스케이스: 셈·뽑기(계획 docs/review/plans/F-03-8-src-b.md §4.2, 공통 규칙 F-03-8-src-a.md §3).
// 입력은 받는 층이 도메인 검사로 이미 맞춘 값이다. 저장소는 호출마다 한 번(한 읽기 트랜잭션)만 부른다.
import {
  AUTHORITY_PAGE_SIZE,
  type AuthorityPostStore,
  type AuthorityReadOptions,
  encodePostCursor,
  type PostKey,
  type PostRecord,
  type PostScope,
} from '../domain/authority-data.js';

export interface PostPage {
  readonly rows: readonly PostRecord[];
  /** 다음 쪽 커서. 마지막 쪽이면 빈 글 */
  readonly nextCursor: string;
}

export class AuthorityDataReads {
  constructor(private readonly store: AuthorityPostStore) {}

  count(scope: PostScope, o: AuthorityReadOptions): Promise<number> {
    return this.store.countPosts(scope, o);
  }

  /** 한 쪽(최대 1,000행). 한 행 더 읽어 다음 쪽이 있는지 안다 */
  async extract(scope: PostScope, cursor: PostKey | undefined, o: AuthorityReadOptions): Promise<PostPage> {
    const read = await this.store.postsAfter(scope, cursor, AUTHORITY_PAGE_SIZE + 1, o);
    if (read.length <= AUTHORITY_PAGE_SIZE) return { rows: read, nextCursor: '' };
    const rows = read.slice(0, AUTHORITY_PAGE_SIZE);
    const last = rows[rows.length - 1]!;
    return { rows, nextCursor: encodePostCursor({ createdAtUs: last.createdAtUs, id: last.id }) };
  }
}
