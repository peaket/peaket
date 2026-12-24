// 응용 층: 홈 배너 이미지 두 단계 올리기(proto CatalogAdminService.CreateBannerUpload·CompleteBannerUpload,
// SCR-068 [홈 구성], ADR-0062 결정 38·ADR-0148 결정 7, d5 §7.16).
// ① 올리기 주소 만들기: 이미지 ID와 격리 원본 키를 정하고 image_job에 처리할 수 없는 HOME_BANNER 작업으로 미리 적는다(5분).
// ② 격리 버킷 올리기: ops-svc가 주소로 원본을 넣는다(내부 HTTP 경로, BannerUploadController).
// ③ 처리 맡기기: 작업을 활성화하고 image-worker 결과를 30초까지 기다린다. ACCEPTED면 준비 위치 파생본을 공개 위치로 옮기고
//    미리보기 주소를, REJECTED면 거절 사유를 돌려준다. 게시는 image_job의 HOME_BANNER·DONE·ACCEPTED 행만 인정한다.
// 형식·용량·화소 상한은 공연 이미지 기준을 그대로 쓰고(형식 415, 용량 413, 규격 422), 메타데이터 제거는 image-worker가 한다.
import { createHash } from 'node:crypto';
import type { Clock } from '@peaket/platform';
import {
  type ImageObjectStore,
  type ImageProcessing,
  ImageProcessingUnavailable,
} from '../domain/media-ports.js';
import {
  agreedFormat,
  bannerPreviewName,
  bannerPreviewUrl,
  bannerQuarantineKey,
  bannerSpecViolation,
  DERIVATIVE_MAX_BYTES,
  derivativeFormatOk,
  derivativeKeysMatch,
  derivativeNames,
  IMAGE_MAX_BYTES,
  publicKeyOf,
  stagingKeyOf,
} from '../domain/production-image.js';
import type { ImageJobRecord, ImageJobStore } from '../domain/image-job.js';

/** 올리기 주소의 수명 [가정](proto CreateBannerUploadResponse.upload_expires_at) */
export const BANNER_UPLOAD_TTL_MS = 5 * 60_000;
/** CompleteBannerUpload가 image-worker 결과를 기다리는 시한 [가정](proto CompleteBannerUpload) */
export const BANNER_PROCESSING_TIMEOUT_MS = 30_000;
/** 내부 올리기 경로(ops-svc만 내부 토큰으로 부른다). upload_url은 이 경로의 상대 주소다 */
export const BANNER_UPLOAD_PATH = '/internal/v1/banner-uploads';
const ACCEPTED_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DERIVATIVE_CONTENT_TYPES: Record<string, string> = { avif: 'image/avif', webp: 'image/webp' };

/** image-worker ProcessImage의 거절 사유와 같은 값(proto BannerRejectReason) */
export type BannerRejectReason = 'UNSUPPORTED_TYPE' | 'TOO_LARGE' | 'TOO_SMALL' | 'MALWARE';

export type BannerUploadInvalidProblem = 'INVALID_REQUEST' | 'TYPE_UNSUPPORTED' | 'TOO_LARGE' | 'NOT_FOUND' | 'NOT_READY' | 'EXPIRED';

/** 그대로는 처리할 수 없는 요청·상태(응용 밖에서 4xx로 바꾼다) */
export class BannerUploadInvalid extends Error {
  constructor(
    readonly problem: BannerUploadInvalidProblem,
    readonly detail = '',
  ) {
    super(`${problem}${detail ? `: ${detail}` : ''}`);
    this.name = 'BannerUploadInvalid';
  }
}

/** 처리 작업이 답하지 않았거나 준비되지 않았다(ops-svc는 503 '잠시 뒤 다시') */
export class BannerUploadUnavailable extends Error {
  constructor(
    readonly retryAfterSeconds = 30,
    readonly detail = '',
  ) {
    super(detail || 'banner upload unavailable');
    this.name = 'BannerUploadUnavailable';
  }
}

/** 이미지 처리를 끈 환경이다(D25-6). 기다려도 열리지 않는다 */
export class BannerUploadOff extends Error {
  constructor() {
    super('banner upload off');
    this.name = 'BannerUploadOff';
  }
}

export interface BannerUploadCreateInput {
  readonly requestId: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly actedBy: string;
}

export interface BannerUploadCreateView {
  readonly imageId: string;
  readonly objectKey: string;
  readonly uploadUrl: string;
  readonly uploadExpiresAt: Date;
}

export type BannerUploadCompletion =
  | { readonly result: 'ACCEPTED'; readonly previewKey: string; readonly previewUrl: string; readonly width: number; readonly height: number }
  | { readonly result: 'REJECTED'; readonly reason: BannerRejectReason | 'UNKNOWN' };

export interface BannerUploadsDeps {
  readonly jobs: Pick<ImageJobStore, 'find' | 'reserve' | 'activate' | 'reject'>;
  readonly processing: ImageProcessing;
  readonly objects: ImageObjectStore;
  readonly clock: Clock;
  /** 이미지 출처(PEAKET_IMAGE_BASE_URL). 미리보기 주소를 만든다 */
  readonly origin: string;
  readonly log?: (line: Record<string, unknown>) => void;
}

/**
 * 같은 request_id는 같은 이미지 ID가 된다(SHA-256 앞 16바이트, UUID 판 8).
 * ops-svc의 감사 기록 ID가 재시도에도 같아 CreateBannerUpload가 멱등하다.
 */
export function imageIdOfRequest(requestId: string): string {
  const b = createHash('sha256').update(`peaket:banner-upload:${requestId}`).digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const reasonOf = (value: string | null): BannerRejectReason | 'UNKNOWN' =>
  value === 'UNSUPPORTED_TYPE' || value === 'TOO_LARGE' || value === 'TOO_SMALL' || value === 'MALWARE' ? value : 'UNKNOWN';

export class BannerUploads {
  constructor(private readonly d: BannerUploadsDeps) {}

  /** ① 올리기 주소. 같은 request_id로 다시 오면 같은 이미지 ID·객체 키를 돌려준다 */
  async create(input: BannerUploadCreateInput): Promise<BannerUploadCreateView> {
    if (this.d.processing.off) throw new BannerUploadOff();
    const requestId = input.requestId.trim();
    const contentType = input.contentType.split(';')[0]!.trim().toLowerCase();
    if (requestId === '' || input.actedBy.trim() === '') throw new BannerUploadInvalid('INVALID_REQUEST', 'request_id·acted_by');
    if (!ACCEPTED_CONTENT_TYPES.has(contentType)) throw new BannerUploadInvalid('TYPE_UNSUPPORTED', contentType);
    if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > IMAGE_MAX_BYTES) throw new BannerUploadInvalid('TOO_LARGE', String(input.sizeBytes));

    const imageId = imageIdOfRequest(requestId);
    const objectKey = bannerQuarantineKey(imageId);
    const now = new Date(this.d.clock.now());
    const job = await this.d.jobs.reserve({ id: imageId, sourceKey: objectKey, kind: 'HOME_BANNER', now });
    if (!job || job.kind !== 'HOME_BANNER' || job.sourceKey !== objectKey) throw new BannerUploadInvalid('INVALID_REQUEST', '작업 원장과 맞지 않는다');
    return {
      imageId,
      objectKey,
      uploadUrl: `${BANNER_UPLOAD_PATH}/${imageId}`,
      uploadExpiresAt: new Date(job.createdAt.getTime() + BANNER_UPLOAD_TTL_MS),
    };
  }

  /**
   * ② 격리 버킷에 원본을 넣는다(내부 HTTP 경로). 만든 지 5분이 지났거나 이미 처리를 시작한 작업이면 받지 않는다.
   * 형식·용량은 여기서도 다시 본다(ops-svc 검사를 믿지 않는다).
   */
  async receiveUpload(q: { imageId: string; bytes: Uint8Array; contentType: string; fileName: string }): Promise<void> {
    const job = await this.#find(q.imageId);
    if (job.nextAttemptAt !== null || job.status !== 'PENDING' || job.resultStatus !== null) throw new BannerUploadInvalid('NOT_READY', q.imageId);
    if (this.d.clock.now() - job.createdAt.getTime() > BANNER_UPLOAD_TTL_MS) throw new BannerUploadInvalid('EXPIRED', q.imageId);
    if (q.bytes.length < 1 || q.bytes.length > IMAGE_MAX_BYTES) throw new BannerUploadInvalid('TOO_LARGE', String(q.bytes.length));
    if (agreedFormat(q.bytes.subarray(0, 16), q.contentType, q.fileName) === undefined) throw new BannerUploadInvalid('TYPE_UNSUPPORTED', q.contentType);
    await this.d.objects.putQuarantine(bannerQuarantineKey(q.imageId), q.bytes);
  }

  /** ③ 처리를 맡기고 결과를 기다린다. 이미 끝난 작업이면 같은 결과를 다시 돌려준다(멱등) */
  async complete(imageId: string): Promise<BannerUploadCompletion> {
    const job = await this.#find(imageId);
    if (job.resultStatus === 'ACCEPTED') return this.#accepted(job);
    if (job.resultStatus === 'REJECTED') return { result: 'REJECTED', reason: reasonOf(job.rejectReason) };
    if (job.status === 'DEAD') throw new BannerUploadUnavailable(30, 'dead');

    if (job.nextAttemptAt === null) {
      const sourceKey = bannerQuarantineKey(imageId);
      const size = await this.d.objects.quarantineSize(sourceKey);
      if (size === undefined) throw new BannerUploadUnavailable(30, 'upload-missing');
      if (size > IMAGE_MAX_BYTES) {
        await this.d.jobs.reject(sourceKey, 'TOO_LARGE', new Date(this.d.clock.now()));
        await this.#discard(imageId);
        return { result: 'REJECTED', reason: 'TOO_LARGE' };
      }
      await this.d.jobs.activate(sourceKey, new Date(this.d.clock.now()));
    }

    let outcome;
    try {
      outcome = await this.d.processing.process({ sourceKey: bannerQuarantineKey(imageId), kind: 'HOME_BANNER', timeoutMs: BANNER_PROCESSING_TIMEOUT_MS });
    } catch (e) {
      // 작업 원장 어댑터는 작업이 남아 다시 맡기므로 원본을 지우지 않는다(fail-closed, 503)
      const scanPending = e instanceof ImageProcessingUnavailable && e.detail === 'SCAN_PENDING';
      throw new BannerUploadUnavailable(scanPending ? 60 : 30, e instanceof Error ? e.message : 'processing');
    }
    if (outcome.status === 'SCAN_PENDING') throw new BannerUploadUnavailable(60, 'scan-pending');
    if (outcome.status === 'UNKNOWN' || (outcome.status === 'REJECTED' && outcome.reason === 'UNKNOWN')) {
      await this.#rejectAndDiscard(imageId, 'UNKNOWN');
      throw new BannerUploadUnavailable(30, 'unknown-status');
    }
    if (outcome.status === 'REJECTED') {
      // image-worker가 거절한 원본·준비 위치는 남기지 않는다(악성 코드·형식 불일치)
      await this.#discard(imageId);
      return { result: 'REJECTED', reason: reasonOf(outcome.reason) };
    }

    // 돌아온 폭·높이를 다시 본다(가로 1,240×400px 이상). 어긋나면 게시가 집지 못하게 작업을 REJECTED로 바꾼다
    const bad = bannerSpecViolation(outcome.width, outcome.height);
    if (bad) {
      await this.#rejectAndDiscard(imageId, bad);
      return { result: 'REJECTED', reason: bad };
    }
    if (!derivativeKeysMatch(imageId, outcome.derivativeKeys, outcome.width, 'HOME_BANNER')) {
      await this.#rejectAndDiscard(imageId, 'UNKNOWN');
      throw new BannerUploadUnavailable(30, 'untrusted-keys');
    }
    try {
      await this.#publish(imageId, outcome.width, outcome.derivativeKeys);
    } catch (e) {
      await this.d.jobs.reject(bannerQuarantineKey(imageId), 'UNKNOWN', new Date(this.d.clock.now())).catch(() => undefined);
      throw e instanceof BannerUploadUnavailable ? e : new BannerUploadUnavailable(30, e instanceof Error ? e.message : 'publish');
    }
    await this.#cleanupSource(imageId);
    this.d.log?.({ event: 'home_banner_upload_accepted', imageId, width: outcome.width, height: outcome.height });
    return { result: 'ACCEPTED', previewKey: bannerPublicKeyOf(imageId, outcome.width), previewUrl: bannerPreviewUrl(this.d.origin, imageId, outcome.width), width: outcome.width, height: outcome.height };
  }

  async #accepted(job: ImageJobRecord): Promise<BannerUploadCompletion> {
    const width = job.width ?? 0;
    if (bannerSpecViolation(width, job.height ?? 0)) {
      await this.#rejectAndDiscard(job.id, 'UNKNOWN');
      return { result: 'REJECTED', reason: 'UNKNOWN' };
    }
    // 이미 공개한 파생본은 건너뛰고, 아직이면 준비 위치에서 옮긴다(같은 Complete 재시도)
    if (!(await this.#publicExists(bannerPublicKeyOf(job.id, width)))) await this.#publish(job.id, width, job.derivativeKeys);
    return { result: 'ACCEPTED', previewKey: bannerPublicKeyOf(job.id, width), previewUrl: bannerPreviewUrl(this.d.origin, job.id, width), width, height: job.height ?? 0 };
  }

  async #find(imageId: string): Promise<ImageJobRecord> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(imageId)) throw new BannerUploadInvalid('NOT_FOUND', imageId);
    const job = await this.d.jobs.find(bannerQuarantineKey(imageId));
    if (!job || job.kind !== 'HOME_BANNER') throw new BannerUploadInvalid('NOT_FOUND', imageId);
    return job;
  }

  async #publicExists(key: string): Promise<boolean> {
    return (await this.d.objects.publicExists?.(key)) ?? false;
  }

  /** 준비 위치의 파생본을 다시 보고(크기 → 앞부분 형식) 공개 위치로 옮긴다. 일부만 옮겼다 실패하면 이번에 쓴 키를 되돌린다 */
  async #publish(imageId: string, width: number, derivativeKeys: readonly string[]): Promise<void> {
    const names = derivativeNames(width, 'HOME_BANNER');
    const want = names.map((n) => stagingKeyOf('HOME_BANNER', imageId, n));
    if (derivativeKeys.length !== want.length || !want.every((k) => derivativeKeys.includes(k))) throw new BannerUploadUnavailable(30, 'untrusted-keys');
    const published: string[] = [];
    try {
      for (const name of names) {
        const staging = stagingKeyOf('HOME_BANNER', imageId, name);
        const size = await this.d.objects.stagingSize(staging);
        if (size === undefined) throw new BannerUploadUnavailable(30, 'derivative-missing');
        if (size > DERIVATIVE_MAX_BYTES) throw new BannerUploadUnavailable(30, 'derivative-too-large');
        const bytes = await this.d.objects.readStaging(staging);
        if (!bytes || bytes.length > DERIVATIVE_MAX_BYTES || !derivativeFormatOk(name, bytes.subarray(0, 64))) throw new BannerUploadUnavailable(30, 'untrusted-bytes');
        const key = publicKeyOf('HOME_BANNER', imageId, name);
        if (await this.#publicExists(key)) continue;
        await this.d.objects.putPublic(key, bytes, DERIVATIVE_CONTENT_TYPES[name.slice(name.lastIndexOf('.') + 1)]!);
        published.push(key);
      }
    } catch (e) {
      for (const key of published) await this.d.objects.deletePublic(key).catch(() => undefined);
      throw e;
    }
  }

  async #rejectAndDiscard(imageId: string, reason: string): Promise<void> {
    await this.d.jobs.reject(bannerQuarantineKey(imageId), reason, new Date(this.d.clock.now()));
    await this.#discard(imageId);
  }

  async #discard(imageId: string): Promise<void> {
    for (const name of derivativeNames(20_000, 'HOME_BANNER')) {
      await this.d.objects.deleteStaging(stagingKeyOf('HOME_BANNER', imageId, name)).catch(() => undefined);
      await this.d.objects.deletePublic(publicKeyOf('HOME_BANNER', imageId, name)).catch(() => undefined);
    }
    await this.d.objects.deleteQuarantine(bannerQuarantineKey(imageId)).catch(() => undefined);
  }

  async #cleanupSource(imageId: string): Promise<void> {
    for (const name of derivativeNames(20_000, 'HOME_BANNER')) await this.d.objects.deleteStaging(stagingKeyOf('HOME_BANNER', imageId, name)).catch(() => undefined);
    await this.d.objects.deleteQuarantine(bannerQuarantineKey(imageId)).catch(() => undefined);
  }
}

/** 미리보기로 쓸 공개 파생본 키(`banner/{imageId}/{가장 큰 WebP}`) */
function bannerPublicKeyOf(imageId: string, width: number): string {
  return `banner/${imageId}/${bannerPreviewName(width)}`;
}
