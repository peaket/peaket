// 유스케이스: 공연 이미지 올리기·고치기·지우기(openapi createPartnerProductionImage·updatePartnerProductionImage·deletePartnerProductionImage,
// ADR-0257 결정 1~3, docs/data.md production_image·§5 마지막 줄, BUILD_ORDER HOT-190).
// 파드마다 동시 처리는 받는 층의 칸막이(429, 본문을 읽기 전)가 묶는다. 올리기 차례(먼저 걸린 것으로 답한다): 소속(404) → X-Requested-With(400, 받는 층) → 파일 10MB(413) → multipart 칸(400)·대체 텍스트(422 ALT_INVALID)
// → 파일 앞부분과 Content-Type·확장자(415) → 상세 10장(409) → 격리 원본 쓰기 → 남은 시간(504) → 처리(image-worker, min(30초, 남은 시간 − 2초)) → 결과 다시 검사
// → 파생본 게시 → 공연 행 잠금 안에서 장수·순서 다시 보고 행 넣기(포스터는 옛 행을 지운다) → 커밋 뒤 원본·준비 위치·옛 포스터 파생본 지우기와 무효화.
// 어떤 거절이든 원본을 지우고 행을 남기지 않는다(catalog-review 5.1.1). 원본·파생본 키는 서버가 만든 이미지 ID로만 만든다(5.3.2).
import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, deadlineExceeded, idempotentResultSuperseded, PLATFORM_LOGGER, type PlatformLogger, requestContext, RequestValidationError, uuidv7 } from '@peaket/platform';
import { DISPLAY_IMAGE_HOLDS, type DisplayImageHolds, hiddenImageKey, hideDisplayImage } from '../domain/display-image-hold.js';
import {
  CDN_INVALIDATION,
  type CdnInvalidation,
  IMAGE_OBJECT_STORE,
  IMAGE_ORIGIN,
  IMAGE_PROCESSING,
  type ImageObjectStore,
  type ImageProcessing,
  ImageProcessingUnavailable,
  PARTNER_PRODUCTION_MEDIA,
  type PartnerProductionMedia,
  type ProcessOutcome,
  type ProductionImageTx,
} from '../domain/media-ports.js';
import {
  agreedFormat,
  altValid,
  DETAIL_MAX,
  DERIVATIVE_MAX_BYTES,
  derivativeFormatOk,
  derivativeKeysMatch,
  derivativeNames,
  derivativeUrls,
  IMAGE_MAX_BYTES,
  detachedImageIdOf,
  imageBaseUrl,
  type ImageKind,
  type ProductionImageRow,
  publicKey,
  quarantineKey,
  reorderDetails,
  type SpecReason,
  specViolation,
  processingBudget,
  PROCESSING_DEADLINE_MS,
  stagingKey,
} from '../domain/production-image.js';
import { draftImageFiles, draftImageKey, type PartnerDraftImage } from '../domain/partner-draft.js';
import type { RequestOnce } from '../domain/ports.js';
import type { Caller } from './import-seatmap.js';
import {
  featureOff,
  imageLimitExceeded,
  imageProcessingUnavailable,
  imageSpecInvalid,
  imageTooLarge,
  imageTypeUnsupported,
  notFound,
  posterNotDeletable,
  preconditionFailed,
  preconditionRequired,
} from './problems.js';
import { strictFields, type UploadedFile, type UploadForm } from './upload-form.js';

interface ImageSize {
  width: number;
  height: number;
}

/** 계약 ProductionImage */
export interface ProductionImageView {
  imageId: string;
  kind: ImageKind;
  alt: string;
  order: number;
  width: number;
  height: number;
  version: number;
  url: string;
  /** 비공개 자리에 있으면 비어 있다 */
  derivatives: Record<string, string>;
  /** 관제가 내린 때(ADR-0582 결정 6) */
  takenDownAt: string | null;
}

/** 처리 작업이 답하지 않았을 때·결과가 바뀌었을 때의 Retry-After(초) [가정] */
const RETRY_UNAVAILABLE_S = 30;
/** 악성 코드 검사 결과가 아직 없을 때의 Retry-After(초) [가정] */
const RETRY_SCAN_PENDING_S = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTENT_TYPES: Record<string, string> = { avif: 'image/avif', webp: 'image/webp' };

/** 강한 ETag "N"의 판. 다른 꼴이면 undefined(412) */
const versionOf = (etag: string): number | undefined => {
  const m = /^"([1-9]\d{0,8})"$/.exec(etag.trim());
  return m ? Number(m[1]) : undefined;
};
export const etagOf = (version: number) => `"${version}"`;

const REJECT_REASON: Record<string, (kind: ImageKind) => SpecReason | 'TYPE'> = {
  UNSUPPORTED_TYPE: () => 'TYPE',
  TOO_LARGE: () => 'PIXEL_LIMIT',
  TOO_SMALL: (kind) => (kind === 'POSTER' ? 'POSTER_SPEC' : 'DETAIL_SPEC'),
  MALWARE: () => 'MALWARE',
};

/** 올리기의 지문. multipart는 보낼 때마다 구분 글자가 달라 본문 바이트로는 같은 요청을 알아보지 못한다(ADR-0616 결정 2) */
const uploadFingerprint = (productionId: string, kind: ImageKind, alt: string, bytes: Uint8Array): Uint8Array =>
  new Uint8Array(createHash('sha256').update(`${JSON.stringify([productionId, kind, alt])}\n`).update(bytes).digest());

/** 잠금 안에서 상세 이미지가 이미 10장이다. 던져서 멱등 기록까지 되돌린다 */
class DetailLimit extends Error {}

@Injectable()
export class ProductionImages {
  constructor(
    @Inject(PARTNER_PRODUCTION_MEDIA) private readonly media: PartnerProductionMedia,
    @Inject(IMAGE_PROCESSING) private readonly processing: ImageProcessing,
    @Inject(IMAGE_OBJECT_STORE) private readonly store: ImageObjectStore,
    @Inject(CDN_INVALIDATION) private readonly cdn: CdnInvalidation,
    @Inject(IMAGE_ORIGIN) private readonly origin: string,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DISPLAY_IMAGE_HOLDS) private readonly holds: DisplayImageHolds,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  view(r: ProductionImageRow): ProductionImageView {
    return { imageId: r.id, kind: r.kind, alt: r.alt, order: r.order, width: r.width, height: r.height, version: r.version, url: imageBaseUrl(this.origin, r.id), derivatives: r.isPrivate ? {} : derivativeUrls(this.origin, r.id, r.width), takenDownAt: r.takenDownAt?.toISOString() ?? null };
  }

  /** 그 테넌트의 공연이 아니면 없는 공연과 같은 404이고 실패한 인가 시도로 남긴다(catalog-review 16.3.2). 받는 층이 다른 검사보다 먼저 부른다 */
  async authorize(productionId: string, who: Caller, action: 'upload' | 'update' | 'delete'): Promise<void> {
    if (await this.media.owns(productionId, who.tenantId)) return;
    this.#denied(productionId, who, action);
    throw notFound();
  }

  /**
   * 한 장을 올린다. 같은 요청(once의 키와 같은 종류·대체 텍스트·파일)을 다시 받으면 처리하지 않고 처음 올린 이미지를 준다.
   * order는 지문에 넣지 않는다: 화면이 둘레의 장수로 다시 세는 값이라 다시 보낼 때 달라질 수 있다(ADR-0616 결정 2)
   */
  async upload(q: { productionId: string; who: Caller; form: UploadForm; once: RequestOnce }): Promise<ProductionImageView> {
    const base = { productionId: q.productionId, accountId: q.who.accountId };
    if (this.processing.off) {
      this.#rejected({ ...base, status: 409, reason: 'off' });
      throw featureOff();
    }
    if (q.form.files.some((f) => f.size > IMAGE_MAX_BYTES)) {
      this.#rejected({ ...base, status: 413 });
      throw imageTooLarge();
    }
    // alt 칸이 아예 없으면 칸 구조 오류(400), 길이·글자만 422 ALT_INVALID다(ADR-0257 결정 2)
    const { file, values } = strictFields(q.form, ['kind', 'alt'], ['order']);
    const kind = values.get('kind');
    if (kind !== 'POSTER' && kind !== 'DETAIL') throw new RequestValidationError('kind', [{ pointer: '#/kind', code: 'choice' }]);
    const rawOrder = values.get('order');
    if (rawOrder !== undefined && !/^[0-9]$/.test(rawOrder)) throw new RequestValidationError('order', [{ pointer: '#/order', code: 'format' }]);
    const alt = values.get('alt')!;
    if (!altValid(alt)) {
      this.#rejected({ ...base, imageKind: kind, status: 422, reason: 'ALT_INVALID' });
      throw imageSpecInvalid('ALT_INVALID');
    }
    const bytes = await this.#checkedBytes(file, kind, base);
    const once = { ...q.once, requestHash: uploadFingerprint(q.productionId, kind, alt, bytes) };
    const before = await this.media.findOnce(once, q.who.tenantId);
    if (before !== undefined) return this.view(await this.#firstUploaded(q.productionId, q.who.tenantId, before));
    if (kind === 'DETAIL' && (await this.media.detailCount(q.productionId, q.who.tenantId)) >= DETAIL_MAX) {
      this.#rejected({ ...base, imageKind: kind, status: 409 });
      throw imageLimitExceeded();
    }
    // 동시 처리 수는 받는 층의 칸막이(파트너 multipart, 파드마다 4)가 본문을 읽기 전에 묶는다
    return this.#process({ ...q, once, kind, alt, order: rawOrder === undefined ? undefined : Number(rawOrder), bytes });
  }

  /** 앞에서 끝난 같은 올리기의 이미지(지금 값). 그 뒤에 지웠거나 다른 포스터로 바꿨으면 올라가 있는 것처럼 답하지 않는다 */
  async #firstUploaded(productionId: string, tenantId: string, imageId: string): Promise<ProductionImageRow> {
    const found = await this.media.withLockedProduction(productionId, tenantId, async (tx) => (await tx.images()).find((i) => i.id === imageId));
    if (found === undefined || found === 'not-found') throw idempotentResultSuperseded();
    return found;
  }

  async #process(q: { productionId: string; who: Caller; once: RequestOnce; kind: ImageKind; alt: string; order: number | undefined; bytes: Uint8Array }): Promise<ProductionImageView> {
    const imageId = uuidv7(this.clock);
    const at = { productionId: q.productionId, accountId: q.who.accountId, imageKind: q.kind, imageId };
    const target = this.#publicTarget(imageId, at);
    const accepted = await this.#accept(imageId, q, at, target);
    return this.#attach({ ...q, imageId, width: accepted.width, height: accepted.height }, at, target, accepted.discard);
  }

  /** 공개 위치에 두고, 물릴 때 둔 것만 지운다 */
  #publicTarget(imageId: string, at: Record<string, unknown>) {
    const published: string[] = [];
    return {
      published,
      place: async (name: string, data: Uint8Array) => {
        const key = publicKey(imageId, name);
        await this.store.putPublic(key, data, CONTENT_TYPES[name.split('.')[1]!]!);
        published.push(key);
      },
      undo: () => this.#cleanup(at, { quarantine: [], staging: [], public: published }),
    };
  }

  /** 게시한 이미지를 공연에 단다. 실패하면 게시한 것을 지운다. 끝나면 원본·준비 위치를 치운다(discard) */
  async #attach(
    q: { productionId: string; who: Caller; once?: RequestOnce; imageId: string; kind: ImageKind; alt: string; order: number | undefined; width: number; height: number },
    at: Record<string, unknown>,
    { published, undo }: { published: readonly string[]; undo: () => Promise<void> },
    discard: () => Promise<void>,
  ): Promise<ProductionImageView> {
    const { imageId } = q;
    const now = new Date(this.clock.now());
    const row: ProductionImageRow = { id: imageId, productionId: q.productionId, promoterId: q.who.tenantId, kind: q.kind, alt: q.alt, order: 0, width: q.width, height: q.height, version: 1, createdAt: now, updatedAt: now };
    let saved: { row: ProductionImageRow; replaced?: string } | { first: string } | 'not-found';
    try {
      const attach = async (tx: ProductionImageTx) => {
        const images = await tx.images();
        if (q.kind === 'POSTER') {
          const old = images.find((i) => i.kind === 'POSTER');
          if (old) await tx.remove(old.id);
          await tx.insert(row);
          return old ? { row, replaced: old.id } : { row };
        }
        const details = images.filter((i) => i.kind === 'DETAIL');
        if (details.length >= DETAIL_MAX) throw new DetailLimit();
        const next = reorderDetails([...details, { id: imageId, order: Number.MAX_SAFE_INTEGER }], imageId, q.order ?? details.length);
        await this.#applyOrders(tx, details, next, now);
        const placed = { ...row, order: next.find((d) => d.id === imageId)!.order };
        await tx.insert(placed);
        return { row: placed };
      };
      saved = await this.media.withLockedProduction(q.productionId, q.who.tenantId, (tx) =>
        q.once
          ? tx.once<{ row: ProductionImageRow; replaced?: string } | { first: string }>(q.once, {
              execute: async () => ({ resultRef: imageId, value: await attach(tx) }),
              replay: async (first) => ({ first }),
            })
          : attach(tx),
      );
    } catch (e) {
      if (e instanceof DetailLimit) {
        await discard();
        await undo();
        this.#rejected({ ...at, status: 409 });
        throw imageLimitExceeded();
      }
      // 커밋 답만 잃었을 수 있다. 행이 있는지 다시 보고, 있으면 저장된 것으로 잇는다. 없을 때만 게시본을 지운다
      const kept = await this.#findSaved(q.productionId, q.who.tenantId, imageId);
      if (kept === 'unknown') {
        await discard();
        this.#warn({ event: 'production_image_leftover', ...at, where: 'public', count: published.length }, '저장됐는지 알 수 없어 게시한 이미지 객체를 남겼다');
        throw e;
      }
      if (kept === undefined) {
        await discard();
        await undo();
        throw e;
      }
      saved = { row: kept };
    }
    if (saved === 'not-found') {
      await discard();
      await undo();
      this.#rejected({ ...at, status: 404 });
      throw notFound();
    }
    if ('first' in saved) {
      // 함께 처리하던 같은 요청이 먼저 끝났다. 이번에 만든 것은 쓰이지 않으니 치운다
      await discard();
      await undo();
      return this.view(await this.#firstUploaded(q.productionId, q.who.tenantId, saved.first));
    }
    // 커밋 뒤: 원본·준비 위치·옛 포스터 파생본 지우기와 무효화는 뒤에서 한다(응답을 기다리게 하지 않는다. 실패는 기록으로 남긴다)
    const replaced = saved.replaced;
    this.#background(async () => {
      await discard();
      if (replaced) await this.#enqueueCleanup(at, replaced);
      await this.#invalidate(q.productionId);
    });
    this.#info({ event: 'production_image_uploaded', ...at, order: saved.row.order, width: saved.row.width, height: saved.row.height, ...(saved.replaced ? { replaced: saved.replaced } : {}) }, '공연 이미지를 올렸다');
    return this.view(saved.row);
  }

  /**
   * 원본을 격리 자리에 두고 처리를 맡긴 뒤 결과를 확인해 파생본을 하나씩 place로 넘긴다. 실패하면 원본·준비 위치를 지우고 undo를 부른 뒤 던진다.
   * 성공하면 부른 쪽이 끝에 discard로 원본과 준비 위치를 지운다. sized는 파생본을 두기 전에 크기를 알려 준다
   */
  async #accept(
    imageId: string,
    q: { kind: ImageKind; bytes: Uint8Array },
    at: Record<string, unknown>,
    to: { sized?: (size: ImageSize) => Promise<void>; place: (name: string, data: Uint8Array) => Promise<void>; undo: () => Promise<void> },
  ): Promise<ImageSize & { discard: () => Promise<void> }> {
    const source = quarantineKey(imageId);
    const staged = derivativeNames(20_000).map((n) => stagingKey(imageId, n));
    const discard = () => this.#cleanup(at, { quarantine: [source], staging: staged, public: [] });
    const outcome = await this.#processSource(source, q, at, discard);
    const size = await this.#verifiedSize(imageId, q.kind, outcome, at, discard);
    try {
      await to.sized?.(size);
    } catch (e) {
      await discard();
      throw e;
    }
    const why = await this.#placeDerivatives(imageId, size.width, to.place);
    if (why) {
      await discard();
      await to.undo();
      if (why !== 'publish_failed') this.#warn({ kind: 'security', event: 'image_worker_result_untrusted', ...at, why }, '준비 위치의 파생본을 믿을 수 없어 게시하지 않았다');
      else this.#rejected({ ...at, status: 503, reason: why });
      throw imageProcessingUnavailable(RETRY_UNAVAILABLE_S);
    }
    return { ...size, discard };
  }

  /** 원본을 격리 자리에 두고 처리를 맡긴다. 남은 시간이 모자라면 504, 답을 받지 못하면 503이다 */
  async #processSource(source: string, q: { kind: ImageKind; bytes: Uint8Array }, at: Record<string, unknown>, discard: () => Promise<void>): Promise<ProcessOutcome> {
    try {
      await this.store.putQuarantine(source, q.bytes);
      // 맡기기 직전에 남은 시간을 본다: 처리 데드라인 = min(30초, 남은 시간 − 2초), 10초보다 작으면 맡기지 않는다(504)
      const budget = processingBudget(requestContext()?.deadline.remainingMs() ?? PROCESSING_DEADLINE_MS * 2);
      if (budget === undefined) {
        await discard();
        this.#rejected({ ...at, status: 504 });
        throw deadlineExceeded();
      }
      return await this.processing.process({ sourceKey: source, kind: q.kind, timeoutMs: budget });
    } catch (e) {
      if (e instanceof Error && e.name === 'ProblemError') throw e;
      // 작업 원장 어댑터의 실패는 작업이 남아 다시 맡기므로 원본을 지우지 않는다.
      if (!(e instanceof ImageProcessingUnavailable && e.keepSource)) await discard();
      // 격리 원본 쓰기 실패도 처리 작업을 쓸 수 없는 것과 같은 503이다(fail-closed)
      this.#rejected({ ...at, status: 503, reason: e instanceof ImageProcessingUnavailable ? 'unavailable' : 'store' });
      throw imageProcessingUnavailable(RETRY_UNAVAILABLE_S);
    }
  }

  /** 처리 결과를 다시 보고 크기를 준다. 받지 않는 결과면 원본·준비 위치를 지우고 던진다 */
  async #verifiedSize(imageId: string, kind: ImageKind, outcome: ProcessOutcome, at: Record<string, unknown>, discard: () => Promise<void>): Promise<ImageSize> {
    if (outcome.status === 'SCAN_PENDING') {
      if (!outcome.keepSource) await discard();
      this.#rejected({ ...at, status: 503, reason: 'scan_pending' });
      throw imageProcessingUnavailable(RETRY_SCAN_PENDING_S);
    }
    if (outcome.status === 'UNKNOWN' || (outcome.status === 'REJECTED' && outcome.reason === 'UNKNOWN')) {
      await discard();
      this.#warn({ kind: 'security', event: 'image_worker_result_untrusted', ...at, why: 'unknown_status' }, 'image-worker가 정하지 않은 결과를 돌려줬다');
      throw imageProcessingUnavailable(RETRY_UNAVAILABLE_S);
    }
    if (outcome.status === 'REJECTED') {
      await discard();
      const reason = REJECT_REASON[outcome.reason]!(kind);
      if (reason === 'MALWARE') this.#warn({ kind: 'security', event: 'image_malware', ...at }, '악성 코드 검사에 걸린 이미지를 거절했다');
      this.#rejected({ ...at, status: reason === 'TYPE' ? 415 : 422, reason });
      throw reason === 'TYPE' ? imageTypeUnsupported() : imageSpecInvalid(reason);
    }
    const spec = specViolation(kind, outcome.width, outcome.height);
    if (spec) {
      await discard();
      this.#rejected({ ...at, status: 422, reason: spec });
      throw imageSpecInvalid(spec);
    }
    if (!derivativeKeysMatch(imageId, outcome.derivativeKeys, outcome.width)) {
      // 키가 모자라거나 남거나 접두사 밖이다: 작업 결과가 바뀐 것으로 보고 게시하지 않는다(접두사 밖 객체는 건드리지 않는다)
      await discard();
      this.#warn({ kind: 'security', event: 'image_worker_result_untrusted', ...at, why: 'derivative_keys', keyCount: outcome.derivativeKeys.length }, 'image-worker의 파생본 키가 정한 여덟 개가 아니다');
      throw imageProcessingUnavailable(RETRY_UNAVAILABLE_S);
    }
    return { width: outcome.width, height: outcome.height };
  }

  /** 준비 위치의 파생본을 하나씩 다시 보고 place로 넘긴다. 멈춘 까닭을 주고, 다 두었으면 undefined다 */
  async #placeDerivatives(imageId: string, width: number, place: (name: string, data: Uint8Array) => Promise<void>): Promise<string | undefined> {
    try {
      for (const name of derivativeNames(width)) {
        const key = stagingKey(imageId, name);
        // 크기를 먼저 보고(5MiB를 넘으면 읽지 않는다) 읽은 뒤 파일 앞부분이 이름의 형식과 맞는지 본다
        const bytes = await this.store.stagingSize(key);
        if (bytes === undefined) return 'derivative_missing';
        if (bytes > DERIVATIVE_MAX_BYTES) return 'derivative_too_large';
        const data = await this.store.readStaging(key);
        if (data === undefined || data.length > DERIVATIVE_MAX_BYTES) return 'derivative_missing';
        if (!derivativeFormatOk(name, data.subarray(0, 64))) return 'derivative_type';
        await place(name, data);
      }
      return undefined;
    } catch {
      return 'publish_failed';
    }
  }

  /** 임시저장에 담을 이미지: 공연 이미지와 같은 검사와 다시 인코딩을 지나 비공개 자리에 둔다(ADR-0607 결정 6). reserve는 파일을 두기 전에 부른다 */
  async acceptForDraft(q: { imageId: string; who: Caller; kind: ImageKind; file: UploadedFile; reserve: (size: ImageSize) => Promise<void> }): Promise<ImageSize> {
    const at = { accountId: q.who.accountId, imageKind: q.kind, imageId: q.imageId, where: 'draft' };
    const bytes = await this.#checkedBytes(q.file, q.kind, at);
    const { discard, ...size } = await this.#accept(q.imageId, { kind: q.kind, bytes }, at, {
      sized: q.reserve,
      place: (name, data) => this.store.putHidden(draftImageKey(q.imageId, name), data),
      undo: async () => {
        for (const key of draftImageFiles(q.imageId)) await this.#quietly(() => this.store.deleteHidden(key));
      },
    });
    this.#background(discard);
    return size;
  }

  /**
   * 공연에 딸리지 않는 그림(상품 사진, ADR-0674 결정 9)을 공연 상세 이미지와 같은 검사와 다시 인코딩을 거쳐 공개한다. url은 파생본 묶음의 기준 주소다.
   * 부른 쪽이 주소를 저장하지 못하면 undo로 지운다
   */
  async uploadDetached(q: { who: Caller; file: UploadedFile }): Promise<{ imageId: string; url: string; undo: () => Promise<void> }> {
    const imageId = uuidv7(this.clock);
    const at = { accountId: q.who.accountId, imageKind: 'DETAIL', imageId, where: 'product' };
    const bytes = await this.#checkedBytes(q.file, 'DETAIL', at);
    const target = this.#publicTarget(imageId, at);
    const { discard } = await this.#accept(imageId, { kind: 'DETAIL', bytes }, at, target);
    this.#background(discard);
    return { imageId, url: imageBaseUrl(this.origin, imageId), undo: target.undo };
  }

  /** uploadDetached로 올린 그림을 치운다. 팬에게 보인 그림이면 비공개 자리로 옮겨 표시 기록과 같은 기간 남긴다(ADR-0581 결정 5) */
  removeDetached(q: { who: Caller; imageUrl: string }): void {
    const imageId = detachedImageIdOf(this.origin, q.imageUrl);
    if (imageId === undefined) return;
    const at = { accountId: q.who.accountId, imageId, where: 'product' };
    this.#background(async () => {
      try {
        // 올리기가 생기기 전의 상품은 공연 이미지의 주소를 적어 두었을 수 있다. 물어보지 못했으면 지우지 않는다
        if (await this.holds.belongsToProduction(imageId)) return;
      } catch (err) {
        this.#warn({ event: 'production_image_leftover', ...at, err: err instanceof Error ? err.name : 'unknown' }, '옛 상품 사진을 누가 쓰는지 읽지 못해 남긴다');
        return;
      }
      await this.#enqueueCleanup(at, imageId);
    });
  }

  /** 임시저장의 이미지를 공연 이미지로 단다(ADR-0607 결정 8). 같은 이미지를 다시 보내면 앞서 단 것을 돌려준다 */
  async attachDraftImage(q: { productionId: string; who: Caller; image: PartnerDraftImage & { kind: ImageKind }; alt: string; order: number | undefined }): Promise<ProductionImageView> {
    const { id: imageId, kind, width, height } = q.image;
    const at = { productionId: q.productionId, accountId: q.who.accountId, imageKind: kind, imageId, where: 'draft' };
    if (!altValid(q.alt)) {
      this.#rejected({ ...at, status: 422, reason: 'ALT_INVALID' });
      throw imageSpecInvalid('ALT_INVALID');
    }
    const known = await this.#findSaved(q.productionId, q.who.tenantId, imageId);
    if (known === 'unknown') throw imageProcessingUnavailable(RETRY_UNAVAILABLE_S);
    if (known) return this.view(known);
    const target = this.#publicTarget(imageId, at);
    try {
      for (const name of derivativeNames(width)) {
        const data = await this.store.readHidden(draftImageKey(imageId, name));
        if (!data) throw new Error('draft-image-missing');
        await target.place(name, data);
      }
    } catch (e) {
      await target.undo();
      this.#rejected({ ...at, status: 503, reason: e instanceof Error ? e.message.slice(0, 80) : 'unknown' });
      throw imageProcessingUnavailable(RETRY_UNAVAILABLE_S);
    }
    return this.#attach({ productionId: q.productionId, who: q.who, imageId, kind, alt: q.alt, order: q.order, width, height }, at, target, async () => {});
  }

  /** 크기와 형식을 본 파일 내용. 형식 위장(확장자·Content-Type·파일 앞부분 불일치)은 보안 사건이다(catalog-review 16.3.3). 파일 이름은 싣지 않는다 */
  async #checkedBytes(file: UploadedFile, kind: ImageKind, at: Record<string, unknown>): Promise<Uint8Array> {
    if (this.processing.off) {
      this.#rejected({ ...at, status: 409, reason: 'off' });
      throw featureOff();
    }
    if (file.size > IMAGE_MAX_BYTES) {
      this.#rejected({ ...at, status: 413 });
      throw imageTooLarge();
    }
    const bytes = await file.bytes();
    if (agreedFormat(bytes.subarray(0, 16), file.type, file.name)) return bytes;
    this.#warn({ kind: 'security', event: 'image_type_mismatch', ...at, imageKind: kind }, '형식이 맞지 않는 이미지를 거절했다');
    this.#rejected({ ...at, imageKind: kind, status: 415 });
    throw imageTypeUnsupported();
  }

  async update(q: { productionId: string; imageId: string; who: Caller; ifMatch: string | undefined; alt?: string; order?: number }): Promise<ProductionImageView> {
    if (q.ifMatch === undefined) throw preconditionRequired();
    const version = versionOf(q.ifMatch);
    if (q.alt !== undefined && !altValid(q.alt)) throw new RequestValidationError('alt', [{ pointer: '#/alt', code: 'format' }]);
    if (!UUID.test(q.imageId)) {
      this.#imageDenied(q, 'update');
      throw notFound();
    }
    const now = new Date(this.clock.now());
    const r = await this.media.withLockedProduction(q.productionId, q.who.tenantId, async (tx) => {
      const images = await tx.images();
      const target = images.find((i) => i.id === q.imageId);
      if (!target) return 'gone' as const;
      if (version === undefined || target.version !== version) return 'stale' as const;
      if (target.kind === 'POSTER' && q.order !== undefined && q.order !== 0) return 'poster-order' as const;
      const nextAlt = q.alt ?? target.alt;
      let nextOrder = target.order;
      if (target.kind === 'DETAIL' && q.order !== undefined && q.order !== target.order) {
        const details = images.filter((i) => i.kind === 'DETAIL');
        const next = reorderDetails(details, target.id, q.order);
        await this.#applyOrders(
          tx,
          details.filter((d) => d.id !== target.id),
          next.filter((d) => d.id !== target.id),
          now,
        );
        nextOrder = next.find((d) => d.id === target.id)!.order;
      }
      if (nextAlt === target.alt && nextOrder === target.order) return target;
      const updated = { ...target, alt: nextAlt, order: nextOrder, version: target.version + 1, updatedAt: now };
      await tx.update(target.id, { alt: nextAlt, order: nextOrder, version: updated.version, updatedAt: now });
      return updated;
    });
    if (r === 'not-found') {
      this.#denied(q.productionId, q.who, 'update');
      throw notFound();
    }
    if (r === 'gone') {
      this.#imageDenied(q, 'update');
      throw notFound();
    }
    if (r === 'stale') throw preconditionFailed();
    if (r === 'poster-order') throw new RequestValidationError('포스터의 순서는 0이다', [{ pointer: '#/order', code: 'range' }]);
    this.#background(() => this.#invalidate(q.productionId));
    this.#info({ event: 'production_image_updated', productionId: q.productionId, accountId: q.who.accountId, imageId: r.id, order: r.order, version: r.version }, '공연 이미지를 고쳤다');
    return this.view(r);
  }

  async remove(q: { productionId: string; imageId: string; who: Caller }): Promise<void> {
    if (!UUID.test(q.imageId)) {
      this.#imageDenied(q, 'delete');
      throw notFound();
    }
    const now = new Date(this.clock.now());
    const r = await this.media.withLockedProduction(q.productionId, q.who.tenantId, async (tx) => {
      const images = await tx.images();
      const target = images.find((i) => i.id === q.imageId);
      if (!target) return 'gone' as const;
      if (target.kind === 'POSTER') return 'poster' as const;
      await tx.remove(target.id);
      const rest = images.filter((i) => i.kind === 'DETAIL' && i.id !== target.id);
      await this.#applyOrders(tx, rest, reorderDetails(rest), now);
      return 'removed' as const;
    });
    if (r === 'not-found') {
      this.#denied(q.productionId, q.who, 'delete');
      throw notFound();
    }
    if (r === 'gone') {
      this.#imageDenied(q, 'delete');
      throw notFound();
    }
    if (r === 'poster') throw posterNotDeletable();
    // 커밋 뒤: 공개 파생본 여덟 개를 지우거나(팬에게 보인 적이 없는 그림) 비공개 자리로 옮기고 공연 태그를 무효화한다(뒤에서 한다)
    const at = { productionId: q.productionId, accountId: q.who.accountId, imageId: q.imageId };
    this.#background(async () => {
      await this.#enqueueCleanup(at, q.imageId);
      await this.#invalidate(q.productionId);
    });
    this.#info({ event: 'production_image_deleted', productionId: q.productionId, accountId: q.who.accountId, imageId: q.imageId }, '공연 이미지를 지웠다');
  }

  /** 행이 이미 지워진 그림들의 파일을 뒤에서 치운다(공연 지우기, ADR-0696) */
  discardFiles(q: { productionId: string; accountId: string; imageIds: readonly string[] }): void {
    if (q.imageIds.length === 0) return;
    this.#background(async () => {
      for (const imageId of q.imageIds) await this.#enqueueCleanup({ productionId: q.productionId, accountId: q.accountId }, imageId);
    });
  }

  /** 그 이미지 행이 저장돼 있는가. 읽지 못하면 'unknown' */
  async #findSaved(productionId: string, tenantId: string, imageId: string): Promise<ProductionImageRow | undefined | 'unknown'> {
    try {
      const found = await this.media.withLockedProduction(productionId, tenantId, async (tx) => (await tx.images()).find((i) => i.id === imageId) ?? null);
      return found === 'not-found' || found === null ? undefined : found;
    } catch {
      return 'unknown';
    }
  }

  /** 순서가 바뀐 상세 이미지만 고친다(판을 올린다: 순서도 표현의 일부다) */
  async #applyOrders(tx: { update: (id: string, p: { order: number; version: number; updatedAt: Date }) => Promise<void> }, before: readonly ProductionImageRow[], after: readonly { id: string; order: number }[], now: Date): Promise<void> {
    for (const a of after) {
      const b = before.find((x) => x.id === a.id);
      if (b && b.order !== a.order) await tx.update(b.id, { order: a.order, version: b.version + 1, updatedAt: now });
    }
  }

  /** 커밋 뒤 옛 공개 파생본 정리를 작업 원장에 맡긴다. 작업 원장이 없으면(개발 대역) 바로 지운다. */
  async #enqueueCleanup(at: Record<string, unknown>, imageId: string): Promise<void> {
    const keys = derivativeNames(20_000).map((n) => publicKey(imageId, n));
    if (this.processing.enqueueCleanup) {
      try {
        await this.processing.enqueueCleanup({ sourceKey: `cleanup/production/${imageId}`, kind: 'PRODUCTION', derivativeKeys: keys });
        return;
      } catch {
        this.#warn({ event: 'production_image_cleanup_enqueue_failed', ...at, imageId }, '옛 파생본 정리 작업을 맡기지 못해 바로 지운다');
      }
    }
    try {
      // 팬에게 보인 그림은 표시 기록과 같은 기간 남긴다(ADR-0581 결정 5). 물어보지 못했으면 지우지 않는다. 보관 표에 있는 것은 정비 일이 다시 옮긴다
      if (await this.holds.held(imageId)) {
        await hideDisplayImage(this.store, (paths) => this.cdn.invalidatePaths(paths), imageId);
        return;
      }
    } catch (err) {
      this.#warn({ event: 'production_image_leftover', ...at, imageId, where: 'public', count: keys.length, err: err instanceof Error ? err.name : 'unknown' }, '지운 그림을 비공개 자리로 옮기지 못했다');
      return;
    }
    await this.#cleanup(at, { quarantine: [], staging: [], public: keys });
    // 관제가 내렸거나 되돌린 그림은 비공개 자리에도 사본이 있다
    for (const k of keys) await this.#quietly(() => this.store.deleteHidden(hiddenImageKey(k)));
  }

  /**
   * 격리 원본·준비 위치·공개 위치 객체를 지운다. 지우지 못한 것은 위치마다 production_image_leftover 한 줄로 남긴다
   * (공개 객체라 개인정보가 없다. 정리는 HOT-200의 작업 원장, ADR-0257 결정 2·3)
   */
  async #cleanup(at: Record<string, unknown>, keys: { quarantine: string[]; staging: string[]; public: string[] }): Promise<void> {
    const del = { quarantine: (k: string) => this.store.deleteQuarantine(k), staging: (k: string) => this.store.deleteStaging(k), public: (k: string) => this.store.deletePublic(k) };
    for (const where of ['quarantine', 'staging', 'public'] as const) {
      let left = 0;
      for (const k of keys[where]) if (!(await this.#quietly(() => del[where](k)))) left++;
      if (left > 0) this.#warn({ event: 'production_image_leftover', ...at, where, count: left }, '지우지 못한 이미지 객체가 남았다');
    }
  }

  /** 응답을 기다리게 하지 않는 일(커밋 뒤 정리·무효화). 실패는 안에서 기록한다 */
  #background(fn: () => Promise<void>): void {
    void fn().catch((err: unknown) => this.#warn({ event: 'production_image_background_failed', err: err instanceof Error ? err.name : 'unknown' }, '커밋 뒤 정리가 실패했다'));
  }

  async #invalidate(productionId: string): Promise<void> {
    if (!(await this.#quietly(() => this.cdn.invalidate([`production:${productionId}`])))) this.#warn({ event: 'cdn_invalidation_failed', productionId }, '공연 태그 무효화에 실패했다');
  }

  /** 실패를 삼키고 성공 여부만 돌려준다(정리 일은 응답을 바꾸지 않는다) */
  async #quietly(fn: () => Promise<void>): Promise<boolean> {
    try {
      await fn();
      return true;
    } catch {
      return false;
    }
  }

  /** 남의 공연·이 공연에 없는 이미지 ID로 고치기·지우기를 불렀다(404, 보안 사건, catalog-review 16.3.2) */
  #imageDenied(q: { productionId: string; imageId: string; who: Caller }, action: 'update' | 'delete'): void {
    this.#warn({ kind: 'security', event: 'production_image_denied', action, productionId: q.productionId, imageId: q.imageId.slice(0, 64), tenantId: q.who.tenantId, accountId: q.who.accountId }, '이 공연에 없는 이미지를 고치거나 지우려 했다');
  }

  #denied(productionId: string, who: Caller, action: string): void {
    this.#warn({ kind: 'security', event: 'partner_production_denied', route: 'production_image', action, productionId, tenantId: who.tenantId, accountId: who.accountId }, '소속이 아닌 공연의 이미지 요청을 막았다');
  }

  #rejected(line: Record<string, unknown>): void {
    this.#info({ event: 'production_image_rejected', ...line }, '공연 이미지를 받지 않았다');
  }

  #info(line: Record<string, unknown>, msg: string): void {
    try {
      this.logger?.info(line, msg);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }

  #warn(line: Record<string, unknown>, msg: string): void {
    try {
      this.logger?.warn(line, msg);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }
}
