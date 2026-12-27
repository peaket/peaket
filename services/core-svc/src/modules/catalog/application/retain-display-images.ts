// 정비 일: 팬에게 보인 뒤 지운 그림을 맞춘다(ADR-0581 결정 5). 이미지 정리가 옮기지 못한 것은 비공개 자리로 옮기고, 가리키는 판본이 모두 지워진 것은 파일과 함께 지운다.
import type { Clock } from '@peaket/platform';
import { type DisplayImageHoldStore, displayImageKeys, hiddenImageKey, hideDisplayImage } from '../domain/display-image-hold.js';
import type { ImageObjectStore } from '../domain/media-ports.js';

/** 한 번에 읽는 그림 수 [가정] */
const BATCH = 200;

interface RetainDisplayImagesDeps {
  store: DisplayImageHoldStore;
  objects: Pick<ImageObjectStore, 'readPublic' | 'putHidden' | 'readHidden' | 'deletePublic' | 'deleteHidden'>;
  invalidatePaths: (paths: string[]) => Promise<unknown>;
  clock: Clock;
  logger?: { warn(o: object, msg?: string): void };
  signal?: AbortSignal;
}

/** 파일을 다 지운 뒤에 줄을 지운다. 중간에 실패하면 다음 날 처음부터 다시 한다 */
async function removeExpired(d: Pick<RetainDisplayImagesDeps, 'store' | 'objects'>, imageId: string): Promise<void> {
  for (const key of displayImageKeys(imageId)) {
    await d.objects.deletePublic(key);
    await d.objects.deleteHidden(hiddenImageKey(key));
  }
  await d.store.remove(imageId);
}

async function moveToHidden(d: RetainDisplayImagesDeps, imageId: string): Promise<void> {
  if (!(await hideDisplayImage(d.objects, d.invalidatePaths, imageId))) d.logger?.warn({ event: 'display_image_missing', imageId }, '표시 기록이 가리키는 그림의 파일이 없다');
  await d.store.markHidden(imageId, new Date(d.clock.now()));
}

export async function retainDisplayImages(d: RetainDisplayImagesDeps): Promise<{ hidden: number; removed: number; failed: number }> {
  const out = { hidden: 0, removed: 0, failed: 0 };
  let after: string | undefined;
  while (!d.signal?.aborted) {
    const rows = await d.store.due(after, BATCH);
    for (const row of rows) {
      if (d.signal?.aborted) return out;
      try {
        if (row.expired) {
          await removeExpired(d, row.imageId);
          out.removed += 1;
        } else {
          await moveToHidden(d, row.imageId);
          out.hidden += 1;
        }
      } catch (e) {
        out.failed += 1;
        d.logger?.warn({ event: 'display_image_retain_failed', imageId: row.imageId, error: e instanceof Error ? e.name : 'unknown' }, '지운 그림을 옮기거나 지우지 못했다(다음 차례에 다시 한다)');
      }
    }
    if (rows.length < BATCH) break;
    after = rows.at(-1)!.imageId;
  }
  return out;
}
