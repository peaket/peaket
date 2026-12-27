// 후기 사진 올리기·정리(F-07-10, POL-042 ⑥, ADR-0066). core는 원본을 디코딩하지 않고 image-worker에 맡긴다.
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import type { ImageObjectStore, ImageProcessing, ProcessOutcome } from '../../catalog/index.js';
import { agreedFormat, featureOff } from '../../catalog/index.js';
import {
  REVIEW_IMAGE_CLEANUP_BATCH,
  REVIEW_IMAGE_CLEANUP_MAX_BATCHES,
  REVIEW_IMAGE_DERIVATIVE_MAX_BYTES,
  REVIEW_IMAGE_ENVELOPE_BYTES,
  REVIEW_IMAGE_MAX_BYTES,
  REVIEW_IMAGE_UPLOAD_LIMIT_PER_HOUR,
  normalizeReviewImageAlt,
  reviewImageDerivativeKeysMatch,
  reviewImageDerivativeNames,
  reviewImageDerivativeNamesFor,
  reviewImageHiddenKey,
  reviewImagePublicKey,
  reviewImageQuarantineKey,
  reviewImageSpecViolation,
  reviewImageStagingKey,
  reviewImageThumbKey,
  reviewImageThumbnailUrl,
  reviewImageViewKey,
  type ReviewImageRecord,
  type ReviewImageRejectReason,
} from '../domain/review-image.js';
import type { ReviewStore } from '../domain/ports.js';

export interface ReviewUploadFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  bytes(): Promise<Uint8Array>;
}

export interface ReviewImageUploadResult {
  readonly imageId: string;
  readonly status: 'READY';
  readonly thumbnailUrl: string;
}

const HOUR_MS = 60 * 60 * 1000;

export class ReviewImages {
  constructor(
    private readonly d: {
      readonly store: ReviewStore;
      readonly processing: ImageProcessing;
      readonly objects: ImageObjectStore;
      readonly origin: string;
      readonly clock: Clock;
      readonly logger?: { warn(o: object, msg?: string): void };
    },
  ) {}

  async upload(q: { accountId: string; file: ReviewUploadFile }): Promise<ReviewImageUploadResult> {
    if (this.d.processing.off) throw featureOff();
    const now = this.d.clock.now();
    if (q.file.size > REVIEW_IMAGE_MAX_BYTES) throw rejected('TOO_LARGE');
    const bytes = await q.file.bytes();
    const head = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
    if (agreedFormat(head, q.file.type, q.file.name) === undefined) throw rejected('UNSUPPORTED_TYPE');
    // 값싼 형식 검사를 통과해 image-worker를 부르는 시도부터 센다(거절·실패 포함). 세고 넣는 일은 저장소가 한 트랜잭션으로 한다
    if (!(await this.d.store.beginImageUpload(q.accountId, now, now - HOUR_MS, REVIEW_IMAGE_UPLOAD_LIMIT_PER_HOUR))) {
      throw new ProblemError({ type: 'review-image-limited', status: 429, title: '후기 사진을 너무 많이 올렸습니다', retryAfterSeconds: 60 });
    }

    const imageId = uuidv7(this.d.clock);
    const sourceKey = reviewImageQuarantineKey(imageId);
    const verdict = judgeOutcome(imageId, await this.#processOriginal(imageId, sourceKey, bytes));
    if (!verdict.accepted) {
      await this.#cleanup(imageId);
      if (verdict.untrusted) this.d.logger?.warn({ event: 'review_image_worker_untrusted', imageId, why: verdict.untrusted.why }, verdict.untrusted.message);
      throw verdict.problem;
    }
    const names = reviewImageDerivativeNamesFor(verdict.width, verdict.height);
    await this.#publish(imageId, names);

    const row: ReviewImageRecord = {
      imageId,
      reviewId: null,
      accountId: q.accountId,
      status: 'READY',
      altText: '',
      width: verdict.width,
      height: verdict.height,
      sort: 0,
      thumbKey: reviewImageThumbKey(imageId),
      // 원본 긴 변이 1,280px보다 작으면 1280 파생본이 없다. 보기 주소도 있는 키(240)를 쓴다
      viewKey: names.includes('1280.webp') ? reviewImageViewKey(imageId) : reviewImageThumbKey(imageId),
      createdAtMs: now,
    };
    try {
      await this.d.store.insertReviewImage(row);
    } catch (e) {
      // 행을 남기지 못하면 공개 파생본·원본도 남기지 않는다
      await this.#cleanup(imageId);
      throw e;
    }
    await this.#discardSource(imageId, sourceKey, names);
    return { imageId, status: 'READY', thumbnailUrl: reviewImageThumbnailUrl(this.d.origin, imageId) };
  }

  /** 원본을 격리 자리에 두고 image-worker에 맡긴다. 답을 받지 못하면 남긴 것을 치우고 503이다 */
  async #processOriginal(imageId: string, sourceKey: string, bytes: Uint8Array): Promise<ProcessOutcome> {
    try {
      await this.d.objects.putQuarantine(sourceKey, bytes);
      return await this.d.processing.process({ sourceKey, kind: 'REVIEW_PHOTO', timeoutMs: 30_000 });
    } catch {
      await this.#cleanup(imageId);
      throw unavailable();
    }
  }

  /** 공개 위치로 하나씩 옮긴다. 둘째 쓰기가 실패하면 이번에 쓴 첫 키를 되돌리고 503으로 닫는다(IR-14). */
  async #publish(imageId: string, names: readonly string[]): Promise<void> {
    const published: string[] = [];
    try {
      for (const name of names) {
        const staging = reviewImageStagingKey(imageId, name);
        const size = await this.d.objects.stagingSize(staging);
        if (size === undefined || size > REVIEW_IMAGE_DERIVATIVE_MAX_BYTES) throw new Error('derivative-size');
        const derivative = await this.d.objects.readStaging(staging);
        if (!derivative || !webp(derivative)) throw new Error('derivative-format');
        const key = reviewImagePublicKey(imageId, name);
        await this.d.objects.putPublic(key, derivative, 'image/webp');
        published.push(key);
      }
    } catch (e) {
      for (const key of published) {
        try {
          await this.d.objects.deletePublic(key);
        } catch {}
      }
      await this.#cleanup(imageId);
      this.d.logger?.warn({ event: 'review_image_publish_failed', imageId, error: e instanceof Error ? e.name : 'unknown' }, '후기 사진 공개 파생본을 게시하지 못했다');
      throw unavailable();
    }
  }

  /** 행을 남긴 뒤의 원본·준비 위치 정리는 실패해도 요청을 되돌리지 않는다(공개 파생본은 이미 검사를 통과했다) */
  async #discardSource(imageId: string, sourceKey: string, names: readonly string[]): Promise<void> {
    try {
      await this.d.objects.deleteQuarantine(sourceKey);
      for (const name of names) await this.d.objects.deleteStaging(reviewImageStagingKey(imageId, name));
    } catch (e) {
      this.d.logger?.warn({ event: 'review_image_source_delete_failed', imageId, error: e instanceof Error ? e.name : 'unknown' }, '후기 사진 원본·준비 위치를 지우지 못했다');
    }
  }

  async #cleanup(imageId: string): Promise<void> {
    try {
      await this.d.objects.deleteQuarantine(reviewImageQuarantineKey(imageId));
    } catch {}
    for (const n of reviewImageDerivativeNames()) {
      try {
        await this.d.objects.deleteStaging(reviewImageStagingKey(imageId, n));
      } catch {}
      try {
        await this.d.objects.deletePublic(reviewImagePublicKey(imageId, n));
      } catch {}
    }
  }
}

type OutcomeVerdict =
  | { readonly accepted: true; readonly width: number; readonly height: number }
  | { readonly accepted: false; readonly problem: ProblemError; readonly untrusted?: { readonly why: string; readonly message: string } };

/** image-worker의 결과를 다시 본다. 받지 않는 결과면 돌려줄 오류를 정한다(남긴 파일은 부르는 쪽이 치운다) */
function judgeOutcome(imageId: string, outcome: ProcessOutcome): OutcomeVerdict {
  // 악성 코드 검사가 아직 끝나지 않았다. 계약은 READY만 201로 주므로 503으로 닫고, 검사 전 원본·파생본을 남기지 않는다.
  // 60초 뒤 다시 올리면 그때는 검사 태그가 붙어 있을 수 있다.
  if (outcome.status === 'SCAN_PENDING') return { accepted: false, problem: scanPending() };
  if (outcome.status === 'REJECTED') {
    // 작업자가 사유를 모르는 거절(REJECTED UNKNOWN)은 사용자 잘못이 아니라 작업자 장애다. 422로 닫으면 같은 파일을 계속 다시 올린다.
    return { accepted: false, problem: outcome.reason === 'UNKNOWN' ? unavailable() : rejected(outcome.reason) };
  }
  if (outcome.status !== 'ACCEPTED') return { accepted: false, problem: unavailable() };
  const { width, height } = outcome;
  // 작업자가 돌려준 폭·높이가 정수가 아니면 작업자 잘못이다(IR-10). 사용자 잘못(422)이 아니라 503으로 닫는다.
  if (!isPixelCount(width) || !isPixelCount(height)) {
    return { accepted: false, problem: unavailable(), untrusted: { why: 'dimensions', message: 'image-worker가 정한 폭·높이가 아니다' } };
  }
  const spec = reviewImageSpecViolation(width, height);
  if (spec !== undefined) return { accepted: false, problem: rejected(spec) };
  if (!reviewImageDerivativeKeysMatch(imageId, outcome.derivativeKeys, width, height)) {
    return { accepted: false, problem: unavailable(), untrusted: { why: 'derivative_keys', message: 'image-worker가 정한 키가 아니다' } };
  }
  return { accepted: true, width, height };
}

/** 한 번에 옮기는 사진 수. 통보 하나가 가리는 후기 100개에 사진 셋씩이다 */
export const REVIEW_IMAGE_MOVE_BATCH = 300;

/**
 * 후기 상태와 어긋난 자리에 있는 사진을 옮긴다(ADR-0582): 가린 후기의 사진은 비공개 자리로, 다시 보이는 후기의 사진은 공개 자리로.
 * 가릴 때는 비공개 사본 → 공개 객체 지우기 → CDN 사본 지우기 차례이고, 모두 끝나야 자리를 적는다. 중간에 실패하면 다음 부름이 처음부터 다시 한다.
 * 되돌릴 때 비공개 사본은 남긴다(다시 가리는 부름과 겹쳐도 파일을 잃지 않게). 사진 행을 지울 때 함께 지운다
 */
export async function placeReviewImages(
  store: Pick<ReviewStore, 'misplacedImages' | 'moveImage'>,
  objects: Pick<ImageObjectStore, 'readPublic' | 'putPublic' | 'deletePublic' | 'putHidden' | 'readHidden'>,
  o: { invalidatePaths?: (paths: string[]) => Promise<unknown>; limit?: number; signal?: AbortSignal; logger?: { warn(o: object, msg?: string): void } } = {},
): Promise<{ moved: number; failed: number }> {
  const out = { moved: 0, failed: 0 };
  for (const imageId of await store.misplacedImages(o.limit ?? REVIEW_IMAGE_MOVE_BATCH)) {
    if (o.signal?.aborted) break;
    try {
      const moved = await store.moveImage(imageId, async (row, to) => {
        const keys = [...new Set([row.thumbKey, row.viewKey])];
        for (const key of keys) {
          const hiddenKey = reviewImageHiddenKey(key);
          if (to === 'PRIVATE') {
            const bytes = await objects.readPublic(key);
            if (bytes) await objects.putHidden(hiddenKey, bytes);
            // 앞선 부름이 공개 객체를 지운 뒤 끊겼으면 비공개 사본이 이미 있다
            else if (!(await objects.readHidden(hiddenKey))) throw new Error('review-image-missing');
          } else if (!(await objects.readPublic(key))) {
            const bytes = await objects.readHidden(hiddenKey);
            if (!bytes) throw new Error('review-image-missing');
            await objects.putPublic(key, bytes, 'image/webp');
          }
        }
        if (to !== 'PRIVATE') return;
        for (const key of keys) await objects.deletePublic(key);
        // 공개 사진은 1년 동안 저장해 둔다. CDN에 남은 사본을 지우지 않으면 주소를 아는 사람은 계속 본다
        await o.invalidatePaths?.([`/review/${row.imageId}/*`]);
      });
      if (moved) out.moved += 1;
    } catch (e) {
      out.failed += 1;
      o.logger?.warn({ event: 'review_image_move_failed', imageId, error: e instanceof Error ? e.message.slice(0, 80) : 'unknown' }, '가린 후기의 사진을 옮기지 못했다(다음 차례에 다시 한다)');
    }
  }
  return out;
}

/**
 * 정리 때가 된 사진 행의 공개 파생본을 지우고, 그 행의 공개 키를 모두 지운 행만 행에서 지운다.
 * 한 객체라도 실패한 행은 남겨 다음 정기 실행에서 다시 지운다(구현 리뷰 IR-03). 묶음이 가득 차면 빈 묶음까지 이어서
 * 하루 상한(기본 10,000행) 안에서 따라잡는다(구현 리뷰 IR-08). 다시 돌려도 결과가 같다.
 */
export async function cleanupDueReviewImages(
  store: Pick<ReviewStore, 'imageRowsDueForCleanup' | 'deleteImageRows'>,
  objects: Pick<ImageObjectStore, 'deletePublic' | 'deleteHidden'>,
  nowMs: number,
  o: { batch?: number; maxBatches?: number; signal?: AbortSignal } = {},
): Promise<{ removed: number; failed: number }> {
  const batch = o.batch ?? REVIEW_IMAGE_CLEANUP_BATCH;
  const maxBatches = o.maxBatches ?? REVIEW_IMAGE_CLEANUP_MAX_BATCHES;
  let removed = 0;
  let failed = 0;
  for (let round = 0; round < maxBatches; round += 1) {
    if (o.signal?.aborted) break;
    const rows = await store.imageRowsDueForCleanup(nowMs, batch);
    if (rows.length === 0) break;
    const clean: string[] = [];
    for (const row of rows) {
      if (await deleteRowObjects(objects, row)) clean.push(row.imageId);
    }
    if (clean.length > 0) await store.deleteImageRows(clean);
    removed += clean.length;
    failed += rows.length - clean.length;
    // 실패한 행이 있으면 같은 행을 다시 잡아 무한히 돌지 않고 다음 정기 실행에 맡긴다
    if (clean.length < rows.length) break;
    if (rows.length < batch) break;
  }
  return { removed, failed };
}

/** 한 행의 객체를 모두 지웠는가. 하나가 실패해도 나머지 키는 이어서 지운다 */
async function deleteRowObjects(objects: Pick<ImageObjectStore, 'deletePublic' | 'deleteHidden'>, row: Pick<ReviewImageRecord, 'thumbKey' | 'viewKey'>): Promise<boolean> {
  let ok = true;
  // 작은 원본은 240 하나만 있다. 행이 들고 있는 키만 지운다
  for (const key of new Set([row.thumbKey, row.viewKey])) {
    try {
      await objects.deletePublic(key);
      await objects.deleteHidden(reviewImageHiddenKey(key));
    } catch {
      ok = false;
    }
  }
  return ok;
}

const isPixelCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 1;

const webp = (b: Uint8Array): boolean => b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP';

const rejected = (reason: ReviewImageRejectReason): ProblemError =>
  new ProblemError({ type: 'review-image-rejected', status: 422, title: '후기 사진을 받을 수 없습니다', extensions: { reason } });

const unavailable = (): ProblemError =>
  new ProblemError({ type: 'review-image-unavailable', status: 503, title: '후기 사진을 잠시 확인할 수 없습니다', retryAfterSeconds: 30 });

/** 악성 코드 검사가 아직 끝나지 않았다. 같은 사진을 60초 뒤 다시 올리면 검사 태그가 붙어 있을 수 있다 */
const scanPending = (): ProblemError =>
  new ProblemError({ type: 'review-image-unavailable', status: 503, title: '후기 사진을 잠시 확인할 수 없습니다', retryAfterSeconds: 60 });

export const REVIEW_IMAGE_ROUTE_DEADLINE_MS = 90_000;
export const REVIEW_IMAGE_MAX_BODY_BYTES = REVIEW_IMAGE_MAX_BYTES + REVIEW_IMAGE_ENVELOPE_BYTES;
export const normalizeAlt = normalizeReviewImageAlt;
