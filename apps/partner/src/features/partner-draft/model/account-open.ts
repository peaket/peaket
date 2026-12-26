// 계정에 임시저장한 초안을 열 때 무엇을 보일지 정한다(ADR-0607 결정 5). 이 브라우저에만 있는 변경을 말없이 버리지 않고, 기기 시계로 최신을 가리지 않는다.
import type { AccountDraft } from '../lib/account-api.ts';
import { fromAccountContent } from './account-content.ts';
import type { AccountLink, DraftContent, DraftRecord } from './record.ts';

/** ask는 이 브라우저의 변경과 계정의 내용이 달라 사람이 골라야 하는 것이다 */
export type AccountOpening = 'local' | 'account' | 'ask' | 'missing';

export function accountOpeningOf(local: Pick<DraftRecord, 'account'> | undefined, server: { version: number } | null): AccountOpening {
  if (!server) return local ? 'local' : 'missing';
  if (!local) return 'account';
  if (!local.account || local.account.hasChanges) return 'ask';
  // 계정의 것과 같은 내용이면 고른 이미지 원본까지 있는 이 브라우저의 것을 연다
  return local.account.version === server.version ? 'local' : 'account';
}

export const linkOf = (d: Pick<AccountDraft, 'version' | 'updatedAt' | 'images'>, hasChanges = false): AccountLink => ({ version: d.version, savedAt: d.updatedAt, hasChanges, imageKeys: d.images.map((x) => x.imageKey) });

export const contentFromAccount = (d: AccountDraft): DraftContent => ({ ...fromAccountContent(d.content), step: d.step, account: linkOf(d) });
