// 두 저장의 상태를 다른 말로 알린다(ADR-0607 결정 10). '이 브라우저에'와 '내 계정에'를 늘 붙인다.
import { clockText } from '../lib/saved-at.ts';
import type { AccountSaveState } from './account-save.ts';
import type { SaveState } from './autosave.ts';
import type { AccountLink } from './record.ts';

export function autosaveText(save: SaveState): string {
  if (save.status === 'failed') return '이 브라우저에 자동 저장하지 못했습니다';
  return save.status === 'saved' ? `이 브라우저에 자동 저장됨 ${clockText(save.at)}` : '';
}

export function accountSaveText(state: AccountSaveState, account: AccountLink | undefined): string {
  if (state.status === 'saving') return '내 계정에 임시저장하는 중입니다';
  if (!account || state.status !== 'idle') return '';
  return account.hasChanges ? '계정에 저장하지 않은 변경이 있습니다' : `내 계정에 임시저장됨 ${clockText(account.savedAt)}`;
}
