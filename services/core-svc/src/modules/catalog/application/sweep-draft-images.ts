// 임시저장에서 빠졌거나 초안과 함께 지워진 이미지의 파일을 지운다(ADR-0607 결정 6). 요청이 지우지 못한 것과 90일 정비로 지운 초안의 것을 정비 일이 부른다.
import type { ImageObjectStore } from '../domain/media-ports.js';
import { DRAFT_IMAGE_PENDING_MS, draftImageFiles, type PartnerDraftImageLeftovers } from '../domain/partner-draft.js';

const BATCH = 200;

/** 파일을 다 지운 뒤에만 행을 지운다. 하나라도 지우지 못했으면 던져 정비 실패로 남긴다 */
export async function sweepDraftImages(store: PartnerDraftImageLeftovers, objects: Pick<ImageObjectStore, 'deleteHidden'>, now: number, signal?: AbortSignal): Promise<number> {
  const pendingBefore = new Date(now - DRAFT_IMAGE_PENDING_MS);
  let erased = 0;
  let failed = 0;
  let after: string | undefined;
  while (!signal?.aborted) {
    const ids = await store.leftovers(pendingBefore, after, BATCH);
    for (const id of ids) {
      try {
        for (const key of draftImageFiles(id)) await objects.deleteHidden(key);
        await store.forget(id);
        erased += 1;
      } catch {
        failed += 1;
      }
    }
    after = ids.at(-1);
    if (ids.length < BATCH) break;
  }
  if (failed > 0) throw new Error(`임시저장 이미지 ${failed}개를 지우지 못했다`);
  return erased;
}
