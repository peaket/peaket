// 이 문서가 함께 쓰는 저장소·잠금·시계. 연결을 화면마다 새로 열지 않는다.
import type { DraftDeps } from '../model/session.ts';
import { openDraftDb } from './draft-db.ts';
import { lockDraft } from './draft-lock.ts';

export const browserDraftDeps: DraftDeps = { db: openDraftDb(), lock: lockDraft, now: () => Date.now() };

const notStored = () => Promise.reject(new Error('초안을 둘 곳이 없다'));
/** 누구의 초안인지 모를 때 쓴다. 아무것도 남기지 않고, 저장은 실패로 알려진다 */
const nowhere: DraftDeps = {
  db: { get: async () => undefined, list: async () => [], put: notStored, remove: async () => {}, removeAccount: async () => {}, removeSavedBefore: async () => {}, files: async () => new Map(), putFile: notStored, removeFile: async () => {} },
  lock: async () => () => {},
  now: () => Date.now(),
};

/** 초안의 주인. unknown은 계정을 읽지 못한 것이다 */
export type DraftOwner = { status: 'loading' } | { status: 'known'; accountKey: string } | { status: 'unknown' };

export const depsFor = (owner: DraftOwner): DraftDeps => (owner.status === 'known' ? browserDraftDeps : nowhere);

/** 탭이 여는 새 공연 초안의 ID. 새로고침해도 같은 초안을 연다 */
const TAB_DRAFT_KEY = 'peaket.partner.draft-session';
/** 계정이 없던 때의 초안. 누구 것인지 알 수 없어 옮기지 않고 지운다(ADR-0607 결정 2) */
const OLD_KEYS = ['peaket.partner.wizard-draft.v1', 'peaket.partner.wizard-request.v1'];

export function readTabDraftId(): string | null {
  try {
    return window.sessionStorage.getItem(TAB_DRAFT_KEY);
  } catch {
    return null;
  }
}

export function writeTabDraftId(draftId: string | null): void {
  try {
    if (draftId === null) window.sessionStorage.removeItem(TAB_DRAFT_KEY);
    else window.sessionStorage.setItem(TAB_DRAFT_KEY, draftId);
  } catch {
    // 저장소를 못 쓰면 새로고침 때 목록에서 고른다
  }
}

export function removeOldDrafts(): void {
  try {
    for (const key of OLD_KEYS) window.localStorage.removeItem(key);
  } catch {
    // 저장소를 못 쓰면 지울 것도 없다
  }
}

/** 로그아웃: 그 계정이 이 브라우저에 둔 초안과 이미지를 모두 지운다. 지우지 못해도 로그아웃은 이어 간다 */
export async function clearAccountDrafts(accountKey: string): Promise<void> {
  writeTabDraftId(null);
  await browserDraftDeps.db.removeAccount(accountKey).catch(() => {});
}
