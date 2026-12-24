// 홈 배너 이미지 올리기 유스케이스(SCR-068 [홈 구성], openapi createOpsHomeLayoutBannerImage, ADR-0062 결정 38·ADR-0148 결정 7).
// ① ops-svc가 형식·용량을 먼저 본다(형식 415, 용량 413). ② core-svc CreateBannerUpload → 내부 올리기 주소 → CompleteBannerUpload.
// ③ core가 받으면 imageId와 미리보기 주소를, 거절하면 사유(형식 415·규격 422)를 돌려준다. 처리 실패·시간 초과는 503이다.
import { randomUUID } from 'node:crypto';
import { HOME_BANNER_IMAGE_MAX_BYTES, agreedImageFormat, type BannerImageRejectReason } from '../domain/banner-image.js';
import { HomeBannerImageOff, HomeBannerImageRejected, HomeBannerImageUnavailable, type HomeBannerImageUploader, type HomeBannerImageUploadResult } from '../domain/ports.js';

export interface HomeBannerImageActor {
  readonly accountId: string;
}

export interface HomeBannerImageBytes {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly fileName: string;
}

const REASONS: ReadonlySet<string> = new Set(['TYPE', 'TOO_LARGE', 'PIXEL_LIMIT', 'TOO_SMALL', 'MALWARE', 'UNKNOWN']);

export class HomeBannerImages {
  constructor(
    private readonly d: {
      readonly uploader?: HomeBannerImageUploader;
      readonly warn?: (o: Record<string, unknown>, msg: string) => void;
    },
  ) {}

  async upload(file: HomeBannerImageBytes, actor: HomeBannerImageActor): Promise<HomeBannerImageUploadResult> {
    if (file.bytes.length > HOME_BANNER_IMAGE_MAX_BYTES) throw new HomeBannerImageRejected('TOO_LARGE');
    if (agreedImageFormat(file.bytes.subarray(0, 16), file.contentType, file.fileName) === undefined) throw new HomeBannerImageRejected('TYPE');
    if (!this.d.uploader) {
      this.#warn({ event: 'home_banner_upload_unwired' }, 'core-svc 배너 올리기 주소가 없어 이미지를 받지 않았다');
      throw new HomeBannerImageUnavailable(30);
    }
    try {
      return await this.d.uploader.upload({ requestId: randomUUID(), bytes: file.bytes, contentType: file.contentType, fileName: file.fileName, actedBy: actor.accountId });
    } catch (e) {
      if (e instanceof HomeBannerImageRejected || e instanceof HomeBannerImageUnavailable || e instanceof HomeBannerImageOff) throw e;
      // core가 돌려준 거절 사유를 계약의 415·422로 옮긴다. 그 밖은 호출 실패(503)다
      const reason = (e as { reason?: unknown } | undefined)?.reason;
      if (typeof reason === 'string' && REASONS.has(reason)) throw new HomeBannerImageRejected(reason as BannerImageRejectReason);
      this.#warn({ event: 'home_banner_upload_failed', err: e instanceof Error ? e.name : 'unknown' }, 'core-svc 배너 이미지 올리기에 실패했다');
      throw new HomeBannerImageUnavailable(30);
    }
  }

  #warn(o: Record<string, unknown>, msg: string): void {
    try {
      this.d.warn?.(o, msg);
    } catch {
      // 로그 실패는 처리를 바꾸지 않는다
    }
  }
}
