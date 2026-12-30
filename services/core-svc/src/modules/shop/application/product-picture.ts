// 상품 사진 한 장 올리기와 지우기(openapi putPartnerProductImage·deletePartnerProductImage, FR-024, ADR-0674 결정 9).
// 그림 검사·다시 인코딩·공개는 catalog의 이미지 처리에 맡기고, 여기는 상품 속성의 주소와 대체 글을 바꾼다. 상품의 판(If-Match)이 겹침을 막는다.
import { type Clock, ProblemError } from '@peaket/platform';
import type { ProductRecord, ProductView } from '../domain/product.js';
import type { ProductStore } from '../domain/ports.js';
import { type Products, preconditionFailed, productNotFound, parseIfMatch } from './products.js';

/** catalog의 ProductionImages 가운데 쓰는 것 */
export interface PictureFiles<File> {
  uploadDetached(q: { who: PictureOwner; file: File }): Promise<{ url: string; undo: () => Promise<void> }>;
  removeDetached(q: { who: PictureOwner; imageUrl: string }): void;
}
export interface PictureOwner {
  tenantId: string;
  accountId: string;
}

export interface ProductPictureDeps<File> {
  store: Pick<ProductStore, 'find' | 'save'>;
  products: Pick<Products, 'get'>;
  files: PictureFiles<File>;
  clock: Clock;
}

const urlOf = (p: ProductRecord): string | undefined => (typeof p.attributes.imageUrl === 'string' ? p.attributes.imageUrl : undefined);

export class ProductPicture<File> {
  constructor(private readonly d: ProductPictureDeps<File>) {}

  /** @throws ProblemError 404 · 409·413·415·422·503(그림 처리) · 412·428(판) */
  async replace(q: { who: PictureOwner; productId: string; ifMatch: string | undefined; file: File; alt: string }): Promise<ProductView> {
    const current = await this.#current(q);
    const picture = await this.d.files.uploadDetached({ who: q.who, file: q.file });
    try {
      await this.#save(q.who.tenantId, current, { ...current.attributes, imageUrl: picture.url, imageAlt: q.alt });
    } catch (e) {
      // 판이 어긋났으면 쓰이지 않은 그림이다. 그 밖의 실패는 저장됐는지 몰라 파일을 남긴다
      if (e instanceof ProblemError) await picture.undo();
      throw e;
    }
    this.#discard(q.who, current);
    return this.d.products.get(q.who.tenantId, q.productId);
  }

  /** 사진이 없으면 그대로 둔다 */
  async remove(q: { who: PictureOwner; productId: string; ifMatch: string | undefined }): Promise<ProductView> {
    const current = await this.#current(q);
    if (urlOf(current) !== undefined) {
      const { imageUrl: _url, imageAlt: _alt, ...attributes } = current.attributes;
      await this.#save(q.who.tenantId, current, attributes);
      this.#discard(q.who, current);
    }
    return this.d.products.get(q.who.tenantId, q.productId);
  }

  async #current({ who, productId, ifMatch }: { who: PictureOwner; productId: string; ifMatch: string | undefined }): Promise<ProductRecord> {
    const expected = parseIfMatch(ifMatch);
    const current = await this.d.store.find(who.tenantId, productId);
    if (!current) throw productNotFound();
    if (current.version !== expected) throw preconditionFailed();
    return current;
  }

  async #save(promoterId: string, current: ProductRecord, attributes: Record<string, unknown>): Promise<void> {
    const saved = await this.d.store.save(promoterId, { ...current, attributes, updatedAt: new Date(this.d.clock.now()) }, current.version);
    if (typeof saved === 'string') throw preconditionFailed();
  }

  #discard(who: PictureOwner, before: ProductRecord): void {
    const imageUrl = urlOf(before);
    if (imageUrl !== undefined) this.d.files.removeDetached({ who, imageUrl });
  }
}
