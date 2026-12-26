// 계정 임시저장의 서버 경로(openapi listPartnerDrafts·getPartnerDraft·putPartnerDraft·deletePartnerDraft·…DraftImage, ADR-0607 결정 3·6).
// 실행부(@/shared/api)는 부를 때 가져온다(첫 화면 JS를 늘리지 않는다).
import type { AccountContent } from '../model/account-content.ts';

export interface AccountDraftHead {
  draftId: string;
  title: string;
  step: number;
  productionId: string | null;
  hasSeatmap: boolean;
  version: number;
  updatedAt: string;
  expiresAt: string;
}

export interface AccountDraftImage {
  imageKey: string;
  kind: 'POSTER' | 'DETAIL' | 'TRACE';
  width: number;
  height: number;
}

export type AccountDraft = AccountDraftHead & { images: AccountDraftImage[]; content: AccountContent };

export interface AccountDraftBody {
  title: string;
  step: number;
  productionId?: string;
  content: AccountContent;
}

export interface AccountDraftSaved {
  version: number;
  updatedAt: string;
  images: AccountDraftImage[];
}

/** 서버의 큰 본문 한도(60초)보다 길게 기다린다. 먼저 끊으면 저장됐는지 모르게 된다 */
const SAVE_TIMEOUT_MS = 65_000;

const load = async () => {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  return { api: partnerApi(), ops: OPERATIONS };
};

const nullIfMissing = (e: unknown): null => {
  if ((e as { status?: unknown } | null)?.status === 404) return null;
  throw e;
};

export async function listAccountDrafts(signal?: AbortSignal): Promise<AccountDraftHead[]> {
  const { api, ops } = await load();
  return (await api.request<{ items: AccountDraftHead[] }>(ops.listPartnerDrafts, { signal })).items;
}

/** 없으면 null */
export async function getAccountDraft(draftId: string): Promise<AccountDraft | null> {
  const { api, ops } = await load();
  return api.request<AccountDraft>(ops.getPartnerDraft, { params: { draftId } }).catch(nullIfMissing);
}

export async function putAccountDraft(draftId: string, version: number, body: AccountDraftBody): Promise<AccountDraftSaved> {
  const { api, ops } = await load();
  return api.request<AccountDraftSaved>(ops.putPartnerDraft, { params: { draftId }, body, ifMatch: `"${version}"`, timeoutMs: SAVE_TIMEOUT_MS });
}

/** 이미 없으면 지운 것과 같다 */
export async function deleteAccountDraft(draftId: string): Promise<void> {
  const { api, ops } = await load();
  await api.request(ops.deletePartnerDraft, { params: { draftId } }).catch(nullIfMissing);
}

export async function putAccountDraftImage(draftId: string, imageKey: string, kind: AccountDraftImage['kind'], file: File): Promise<void> {
  const { api, ops } = await load();
  const body = new FormData();
  body.append('file', file, file.name);
  body.append('kind', kind);
  await api.request(ops.putPartnerDraftImage, { params: { draftId, imageKey }, body, headers: { 'X-Requested-With': 'peaket-partner' } });
}

export async function getAccountDraftImage(draftId: string, imageKey: string, signal?: AbortSignal): Promise<Blob> {
  const { api, ops } = await load();
  return api.request<Blob>(ops.getPartnerDraftImage, { params: { draftId, imageKey }, signal });
}
