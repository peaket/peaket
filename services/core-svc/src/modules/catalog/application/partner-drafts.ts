// 유스케이스: 내 계정에 임시저장(openapi listPartnerDrafts·getPartnerDraft·putPartnerDraft·deletePartnerDraft, ADR-0607 결정 3·4).
// 모양·크기·권한만 보고 미완성 값을 막지 않는다. 기록에는 초안 ID·판·크기만 싣고 파트너가 적은 글은 넣지 않는다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, RequestValidationError, uuidv7 } from '@peaket/platform';
import { IMAGE_OBJECT_STORE, type ImageObjectStore } from '../domain/media-ports.js';
import { DRAFT_RETENTION_MS, draftImageFiles, draftImageKey, type DraftOwner, PARTNER_DRAFT_STORE, TRACE_IMAGE_KEY, type PartnerDraftHead, type PartnerDraftImage, type PartnerDraftStore } from '../domain/partner-draft.js';
import { ProductionImages, type ProductionImageView } from './production-images.js';
import { imageLimitExceeded, notFound, partnerDraftLimit, preconditionFailed, preconditionRequired } from './problems.js';
import { strictFields, type UploadForm } from './upload-form.js';

export interface PartnerDraftSummary {
  draftId: string;
  title: string;
  step: number;
  productionId: string | null;
  hasSeatmap: boolean;
  version: number;
  updatedAt: string;
  expiresAt: string;
}

export type PartnerDraftImageView = Omit<PartnerDraftImage, 'id'>;

export interface PartnerDraftSaved {
  draftId: string;
  version: number;
  updatedAt: string;
  expiresAt: string;
  images: PartnerDraftImageView[];
}

export type PartnerDraftOpened = PartnerDraftSummary & { images: PartnerDraftImageView[]; content: Record<string, unknown> };

export interface PartnerDraftSave {
  owner: DraftOwner;
  draftId: string;
  ifMatch: string | undefined;
  title: string;
  step: number;
  productionId: string | undefined;
  content: Record<string, unknown>;
}

const ETAG = /^"(0|[1-9]\d{0,8})"$/;
/** 이름의 제어 문자. 데이터베이스의 글 칸이 받지 않는 값이 있다 */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

/** 보기로 내주는 파생본. 원본이 좁으면 작은 것만 있다 */
const PREVIEW_NAMES = ['640.webp', '320.webp'];
/** 밑그림은 확대해 따라 그리므로 가장 큰 것을 준다 */
const TRACE_NAMES = ['1280.webp', '960.webp', ...PREVIEW_NAMES];

const viewOf = ({ imageKey, kind, width, height }: PartnerDraftImage): PartnerDraftImageView => ({ imageKey, kind, width, height });

/** 내용에 남아 있는 이미지 줄 키(계약이 모양을 이미 확인했다) */
function imageKeysOf(content: Record<string, unknown>): string[] {
  const wizard = content.wizard as { draft: { images: { key: string }[] } } | undefined;
  return [...(wizard?.draft.images.map((x) => x.key) ?? []), ...(content.trace ? [TRACE_IMAGE_KEY] : [])];
}

const summaryOf = (h: PartnerDraftHead): PartnerDraftSummary => ({
  draftId: h.draftId,
  title: h.title,
  step: h.step,
  productionId: h.productionId,
  hasSeatmap: h.hasSeatmap,
  version: h.version,
  updatedAt: h.updatedAt.toISOString(),
  expiresAt: new Date(h.updatedAt.getTime() + DRAFT_RETENTION_MS).toISOString(),
});

@Injectable()
export class PartnerDrafts {
  constructor(
    @Inject(PARTNER_DRAFT_STORE) private readonly store: PartnerDraftStore,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly images: ProductionImages,
    @Inject(IMAGE_OBJECT_STORE) private readonly objects: ImageObjectStore,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async list(owner: DraftOwner): Promise<PartnerDraftSummary[]> {
    return (await this.store.list(owner)).map(summaryOf);
  }

  async open(owner: DraftOwner, draftId: string): Promise<PartnerDraftOpened> {
    const found = await this.store.read(owner, draftId);
    if (!found) throw notFound();
    return { ...summaryOf(found.head), images: found.images.map(viewOf), content: found.content };
  }

  async save(q: PartnerDraftSave): Promise<PartnerDraftSaved> {
    const at = { draftId: q.draftId, accountId: q.owner.accountId };
    if (q.ifMatch === undefined) throw preconditionRequired();
    const base = ETAG.exec(q.ifMatch)?.[1];
    if (base === undefined) throw preconditionFailed();
    const out = await this.store.write(
      q.owner,
      q.draftId,
      Number(base),
      { title: q.title.replace(CONTROL_CHARACTERS, ' ').trim(), step: q.step, productionId: q.productionId ?? null, hasSeatmap: q.content.seatmap !== undefined, content: q.content, imageKeys: imageKeysOf(q.content) },
      new Date(this.clock.now()),
    );
    if (out.kind !== 'saved') {
      this.#info({ event: 'partner_draft_save_rejected', ...at, reason: out.kind }, '임시저장을 하지 않았다');
      if (out.kind === 'limit') throw partnerDraftLimit();
      throw out.kind === 'stale' ? preconditionFailed() : notFound();
    }
    this.#info({ event: 'partner_draft_saved', ...at, version: out.head.version, hasSeatmap: out.head.hasSeatmap, imageCount: out.images.length, isRegistered: q.content.registered !== undefined }, '임시저장했다');
    void this.#sweep(q.owner, q.draftId);
    const { draftId, version, updatedAt, expiresAt } = summaryOf(out.head);
    return { draftId, version, updatedAt, expiresAt, images: out.images.map(viewOf) };
  }

  async remove(owner: DraftOwner, draftId: string): Promise<void> {
    if (!(await this.store.remove(owner, draftId))) throw notFound();
    this.#info({ event: 'partner_draft_deleted', draftId, accountId: owner.accountId }, '임시저장을 지웠다');
    void this.#sweep(owner, draftId);
  }

  /** 이미지 한 장을 담는다. 초안 행이 먼저 있어야 한다 */
  async putImage(q: { owner: DraftOwner; draftId: string; imageKey: string; form: UploadForm }): Promise<PartnerDraftImageView> {
    const { file, values } = strictFields(q.form, ['kind'], []);
    const kind = values.get('kind');
    if (kind !== 'POSTER' && kind !== 'DETAIL' && kind !== 'TRACE') throw new RequestValidationError('kind', [{ pointer: '#/kind', code: 'choice' }]);
    if ((kind === 'TRACE') !== (q.imageKey === TRACE_IMAGE_KEY)) throw new RequestValidationError('imageKey');
    const id = uuidv7(this.clock);
    const imageOf = (size: { width: number; height: number }): PartnerDraftImage => ({ id, imageKey: q.imageKey, kind, ...size });
    const size = await this.images.acceptForDraft({
      imageId: id,
      who: { tenantId: q.owner.promoterId, accountId: q.owner.accountId },
      // 밑그림은 상세 이미지와 같은 크기 기준으로 본다
      kind: kind === 'TRACE' ? 'DETAIL' : kind,
      file,
      reserve: async (measured) => {
        const reserved = await this.store.reserveImage(q.owner, q.draftId, imageOf(measured), new Date(this.clock.now()));
        if (reserved !== 'ok') throw reserved === 'limit' ? imageLimitExceeded() : notFound();
      },
    });
    const isStored = await this.store.storeImage(q.owner, q.draftId, id, new Date(this.clock.now()));
    if (!isStored) {
      await this.#erase(q.owner, id);
      throw notFound();
    }
    void this.#sweep(q.owner, q.draftId);
    this.#info({ event: 'partner_draft_image_stored', draftId: q.draftId, accountId: q.owner.accountId, imageId: id, imageKind: kind }, '임시저장에 이미지를 담았다');
    return viewOf(imageOf(size));
  }

  async previewImage(owner: DraftOwner, draftId: string, imageKey: string): Promise<Uint8Array> {
    const image = await this.store.image(owner, draftId, imageKey);
    if (!image) throw notFound();
    for (const name of image.kind === 'TRACE' ? TRACE_NAMES : PREVIEW_NAMES) {
      const bytes = await this.objects.readHidden(draftImageKey(image.id, name));
      if (bytes) return bytes;
    }
    throw notFound();
  }

  /** 등록한 공연에 초안의 이미지를 단다. 공연이 부른 사람의 것인지는 받는 층이 먼저 본다 */
  async attachImage(q: { owner: DraftOwner; draftId: string; imageKey: string; productionId: string; alt: string; order: number | undefined }): Promise<ProductionImageView> {
    const image = await this.store.image(q.owner, q.draftId, q.imageKey);
    if (!image || image.kind === 'TRACE') throw notFound();
    const { kind } = image;
    return this.images.attachDraftImage({ productionId: q.productionId, who: { tenantId: q.owner.promoterId, accountId: q.owner.accountId }, image: { ...image, kind }, alt: q.alt, order: q.order });
  }

  /** 초안에서 빠진 이미지의 파일을 지운다. 응답을 기다리게 하지 않고, 실패한 것은 정비 일이 다시 지운다 */
  async #sweep(owner: DraftOwner, draftId: string): Promise<void> {
    try {
      for (const imageId of await this.store.discardedImages(owner, draftId)) await this.#erase(owner, imageId);
    } catch (e) {
      this.logger?.warn({ event: 'partner_draft_image_leftover', draftId, err: e instanceof Error ? e.name : 'unknown' }, '임시저장에서 뺀 이미지를 지우지 못했다(정비 일이 다시 지운다)');
    }
  }

  async #erase(owner: DraftOwner, imageId: string): Promise<void> {
    for (const key of draftImageFiles(imageId)) await this.objects.deleteHidden(key);
    await this.store.forgetImage(owner, imageId);
  }

  #info(line: Record<string, unknown>, msg: string): void {
    try {
      this.logger?.info(line, msg);
    } catch {
      // 기록 실패는 응답을 바꾸지 않는다
    }
  }
}
