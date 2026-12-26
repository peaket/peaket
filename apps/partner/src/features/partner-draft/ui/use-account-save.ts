'use client';
import { useMemo, useSyncExternalStore } from 'react';
import { deleteAccountDraft, listAccountDrafts, putAccountDraft, putAccountDraftImage } from '../lib/account-api.ts';
import { AccountSave, type AccountSaveState } from '../model/account-save.ts';
import type { DraftAutosave } from '../model/autosave.ts';

const IDLE: AccountSaveState = { status: 'idle' };

/** 초안 하나의 [임시저장]. draftId는 서버가 아는 초안 ID다(공연의 좌석맵 초안은 공연 ID) */
export function useAccountSave(draftId: string, autosave: DraftAutosave): { save: AccountSave; state: AccountSaveState } {
  const save = useMemo(() => new AccountSave(draftId, autosave, { put: putAccountDraft, putImage: putAccountDraftImage, list: listAccountDrafts, remove: deleteAccountDraft }), [draftId, autosave]);
  return { save, state: useSyncExternalStore(save.subscribe, save.getState, () => IDLE) };
}
