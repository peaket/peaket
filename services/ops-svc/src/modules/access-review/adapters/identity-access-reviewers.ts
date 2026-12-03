// 점검자 목록 어댑터: identity ListAdminAccounts(관제·활성)에서 살아 있는 ACCESS_REVIEWER 지정이 있는 commander(ADR-0405 결정 4).
// 잠긴 계정은 그달 점검을 할 수 없어 뺀다. 쪽마다 100명씩 끝까지 읽는다(관제 계정 수는 수십 명 [추정]).
import type { AdminIdentity } from '../../admin-accounts/index.js';
import type { AccessReviewerDirectory } from '../domain/ports.js';

const PAGE = 100;
/** 쪽 수 상한(무한 커서를 막는다) */
const MAX_PAGES = 50;

export class IdentityAccessReviewers implements AccessReviewerDirectory {
  constructor(private readonly identity: Pick<AdminIdentity, 'list'>) {}

  async activeReviewers(): Promise<readonly string[]> {
    const out: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { items, nextCursor } = await this.identity.list({ group: 'OPS', status: 'ACTIVE', limit: PAGE, ...(cursor ? { cursor } : {}) });
      for (const a of items) {
        if (a.role === 'commander' && a.status === 'ACTIVE' && a.lockKind === 'NONE' && a.designations.includes('ACCESS_REVIEWER')) out.push(a.adminAccountId);
      }
      if (!nextCursor) return out;
      cursor = nextCursor;
    }
    throw new Error('관리 계정 목록 쪽이 너무 많다');
  }
}
